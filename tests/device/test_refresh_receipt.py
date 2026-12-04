"""Offline checks for false passes; these exercise the verifier, not Apple's scheduler."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

from refresh import CASE, CASE_URL, DEVICE, TASK, extract, validate


def receipt():
    stages = {}
    run_id = str(uuid.uuid4())
    for index, stage in enumerate(("baseline", "paired", "forgotten")):
        paired = stage == "paired"
        stages[stage] = {
            "stage": stage, "nonce": str(uuid.uuid4()), "ok": True, "pid": 42, "runID": run_id,
            "sampledAt": 1000 + 10 * index, "hostCount": int(paired), "fixtureOnly": paired,
            "pending": [{"identifier": TASK, "kind": "app-refresh", "earliest": 1905}] if paired else [],
        }
    return {"stages": stages, "fixtureWatchCount": 1, "attachCount": 0, "inputByteCount": 0,
            "identifier": TASK, "pid": 42, "runID": run_id, "host": "127.0.0.1:51370",
            "homeAt": 1004, "resumedAt": 1007}


class ReceiptTests(unittest.TestCase):
    def test_complete_sequence(self):
        validate(receipt())

    def test_missing_pending_or_failed_read_is_not_acceptance(self):
        for stage, key, value in [("baseline", "hostCount", 1), ("paired", "pending", []),
                                  ("paired", "fixtureOnly", False), ("paired", "pid", 111),
                                  ("forgotten", "runID", "old-run"), ("forgotten", "ok", False)]:
            with self.subTest(stage=stage, field=key), self.assertRaises(ValueError):
                r = receipt()
                r["stages"][stage][key] = value
                validate(r)

    def test_pending_request_must_be_the_expected_refresh(self):
        for key, value in [("identifier", "different.task"), ("kind", "processing"), ("earliest", 1006),
                           ("earliest", 1015), ("earliest", None)]:
            with self.subTest(field=key, value=value), self.assertRaises(ValueError):
                r = receipt()
                r["stages"]["paired"]["pending"][0][key] = value
                validate(r)

    def test_forgotten_needs_fresh_negative_snapshot(self):
        for key, source in [("pending", "paired"), ("nonce", "baseline"), ("sampledAt", "baseline")]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                r = receipt()
                r["stages"]["forgotten"][key] = r["stages"][source][key]
                validate(r)

    def test_private_wire_must_match(self):
        for key, value in [("fixtureWatchCount", 0), ("attachCount", 1), ("inputByteCount", 1)]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                r = receipt()
                r[key] = value
                validate(r)

    def test_stub_error_or_wrong_endpoint_is_not_an_observation(self):
        for key, value in [("dryRun", "STUB ONLY; no scheduler observation"),
                           ("error", "debugger unavailable"), ("host", "127.0.0.1:51371")]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                r = receipt()
                r["stages"]["forgotten"][key] = value
                validate(r)

    def test_interval_must_bracket_background_submission(self):
        for key, value in [("homeAt", 999), ("homeAt", 1008), ("resumedAt", 1011),
                           ("homeAt", float("nan")), ("host", "192.0.2.1:22")]:
            with self.subTest(field=key, value=value), self.assertRaises(ValueError):
                r = receipt()
                r[key] = value
                validate(r)
        for earliest in [1896, 1914]:
            with self.subTest(earliest=earliest), self.assertRaises(ValueError):
                r = receipt()
                r["stages"]["paired"]["pending"][0]["earliest"] = earliest
                validate(r)

    def test_empty_nonarrays_and_boolean_counts_are_not_evidence(self):
        for key, value in [("pending", {}), ("pending", ""), ("sampledAt", float("inf")),
                           ("hostCount", False), ("fixtureOnly", 0)]:
            with self.subTest(field=key, value=value), self.assertRaises(ValueError):
                r = receipt()
                r["stages"]["forgotten"][key] = value
                validate(r)


class ExtractionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.run_dir = Path(tmp.name)
        self.receipt = receipt()
        self.case = {"nodeType": "Test Case", "nodeIdentifier": CASE, "nodeIdentifierURL": CASE_URL, "result": "Passed"}
        self.report = {"devices": [{"deviceId": DEVICE, "platform": "iOS"}],
                       "testNodes": [{"nodeType": "Test Plan", "children": [self.case]}]}
        self.summary = {"totalTestCount": 1, "passedTests": 1, "skippedTests": 0}
        self.attachment = {"deviceId": DEVICE, "exportedFileName": "sample.json", "isAssociatedWithFailure": False,
                           "suggestedHumanReadableName": f"physical-refresh-receipt_0_{uuid.uuid4()}.json"}
        self.manifest = [{"testIdentifier": CASE, "testIdentifierURL": CASE_URL, "attachments": [self.attachment]}]
        (self.run_dir / "attachments").mkdir()
        (self.run_dir / "scheduler-observer").mkdir()
        self.records = {}
        for stage, snapshot in self.receipt["stages"].items():
            record = self.run_dir / "scheduler-observer" / (snapshot["nonce"].lower() + ".json")
            record.write_text(json.dumps(snapshot))
            self.records[stage] = record

    def extract(self):
        exported = self.run_dir / "attachments"
        (exported / "manifest.json").write_text(json.dumps(self.manifest))
        (exported / "sample.json").write_text(json.dumps(self.receipt))
        with patch("refresh.subprocess.check_output", side_effect=[json.dumps(self.summary), json.dumps(self.report)]), \
             patch("refresh.subprocess.run"):
            extract(self.run_dir, self.run_dir / "result.xcresult", self.receipt["runID"])

    def test_passed_case_with_matching_observer_records(self):
        self.extract()
        self.assertEqual(json.loads((self.run_dir / "verified.json").read_text()), self.receipt)

    def test_case_device_and_attachment_must_agree(self):
        for obj, key, wrong in [(self.case, "result", "Skipped"), (self.case, "nodeIdentifierURL", CASE_URL + "Stub"),
                                (self.report["devices"][0], "platform", "iOS Simulator"),
                                (self.manifest[0], "testIdentifier", CASE + "Stub"),
                                (self.manifest[0], "testIdentifierURL", CASE_URL + "Stub"),
                                (self.attachment, "deviceId", "another-device"),
                                (self.attachment, "isAssociatedWithFailure", True),
                                (self.attachment, "suggestedHumanReadableName", "stub-physical-refresh-receipt.json")]:
            with self.subTest(field=key), patch.dict(obj, {key: wrong}), self.assertRaises(ValueError):
                self.extract()
        self.assertFalse((self.run_dir / "verified.json").exists())

    def test_missing_or_swapped_observer_record(self):
        self.records["paired"].unlink()
        with self.assertRaisesRegex(ValueError, "Missing independent observer"):
            self.extract()
        self.records["paired"].write_bytes(self.records["baseline"].read_bytes())
        with self.assertRaisesRegex(ValueError, "differs from observer"):
            self.extract()
        self.assertFalse((self.run_dir / "verified.json").exists())
