"""Build the signed physical UI runner; optionally run only the refresh check on device."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import uuid

SOURCE = Path(__file__).resolve().parent
OUTPUT = SOURCE.parents[1] / ".build/apple-parallel/device-rotation-test"
DEVICE = os.environ.get("DEVICE_UDID", "")  # the phone's hardware UDID; main() requires it
RUNNER = "app.moomux.rotation-fixture.xctrunner"
TEST = "ReaderTree/Refresh/testInstalledRefreshRequest"
CASE = TEST.split("/", 1)[1] + "()"
CASE_URL = "test://com.apple.xcode/ReaderTree/" + TEST
TASK = "app.moomux.Moomux.refresh"


def check(condition, message):
    if not condition:
        raise ValueError(message)


def build(run, run_id):
    # Build outside the source tree, and leave the original rotation runner intact.
    project = run / "project"
    shutil.copytree(SOURCE / "Probe", project / "Probe")
    shutil.copy2(SOURCE / "project.yml", project)
    subprocess.run(["xcodegen", "generate", "--spec", project / "project.yml"], check=True)
    with (run / "build.log").open("w") as log:
        subprocess.run(["xcodebuild", "build-for-testing", "-project",
                        project / "ReaderTree.xcodeproj", "-scheme", "ReaderTree",
                        "-destination", "generic/platform=iOS", "-derivedDataPath", run / "build",
                        "DEVELOPMENT_TEAM=" + subprocess.check_output(
                            [SOURCE.parents[1] / "tools/apple-team.sh"], text=True).strip()],
                       stdout=log, stderr=subprocess.STDOUT, check=True)
    products = run / "build/Build/Products"
    app = products / "Debug-iphoneos/ReaderTree-Runner.app"
    subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    profile = plistlib.loads(subprocess.check_output(["security", "cms", "-D", "-i", app / "embedded.mobileprovision"]))
    info = plistlib.loads((app / "Info.plist").read_bytes())
    check(info["CFBundleIdentifier"] == RUNNER and info["CFBundleSupportedPlatforms"] == ["iPhoneOS"],
          "Expected the physical XCTest runner")
    check(DEVICE in profile["ProvisionedDevices"], "device is not covered by the runner profile")
    binary = app / "PlugIns/ReaderTree.xctest/ReaderTree"
    subprocess.run(["lipo", binary, "-verify_arch", "arm64"], check=True)
    symbols = subprocess.check_output(["strings", binary]).splitlines()
    for selector in (b"testInstalledRefreshRequest", b"testInstalledRotation"):
        check(selector + b"AndReturnError:" in symbols, f"Missing XCTest selector: {selector!r}")
    template, = products.glob("*.xctestrun")
    config = plistlib.loads(template.read_bytes())
    target = config["ReaderTree"]
    check(target["TestHostBundleIdentifier"] == RUNNER, "Unexpected test host")
    # Xcode forwards EnvironmentVariables to the UI test runner, not Preview.
    target["EnvironmentVariables"].update(DEVICE_REFRESH_PROBE="1", DEVICE_REFRESH_RUN=run_id)
    target["OnlyTestIdentifiers"] = [TEST.split("/", 1)[1]]
    target["UserAttachmentLifetime"] = "keepAlways"
    config_file = products / "refresh-only.xctestrun"
    config_file.write_bytes(plistlib.dumps(config))
    build_receipt = {
        "bundle": info["CFBundleIdentifier"], "platform": info["CFBundleSupportedPlatforms"],
        "architecture": "arm64", "profileUUID": profile["UUID"], "provisionedTarget": DEVICE,
        "testBundleSHA256": hashlib.sha256(binary.read_bytes()).hexdigest(),
        "testSelectors": ["Refresh/testInstalledRefreshRequest", "Rotation/testInstalledRotation"],
        "selectedTest": TEST, "xctestrun": str(config_file.relative_to(run)),
    }
    (run / "build-verification.json").write_text(json.dumps(build_receipt, indent=2) + "\n")
    return config_file


def extract(run, result, run_id):
    summary = json.loads(subprocess.check_output(["xcrun", "xcresulttool", "get", "test-results",
                                                  "summary", "--path", result]))
    check(summary["totalTestCount"] == summary["passedTests"] == 1 and summary["skippedTests"] == 0,
          "Expected one executed, passed refresh test")
    report = json.loads(subprocess.check_output(["xcrun", "xcresulttool", "get", "test-results",
                                                 "tests", "--path", result]))
    devices = report["devices"]
    check(len(devices) == 1 and devices[0]["deviceId"].lower() == DEVICE.lower()
          and devices[0]["platform"].lower() in ("ios", "iphoneos"), "Not a physical device result")
    nodes = list(report["testNodes"])
    cases = []
    while nodes:
        node = nodes.pop()
        if node["nodeType"] == "Test Case":
            cases.append((node["nodeIdentifier"], node["nodeIdentifierURL"], node["result"]))
        nodes.extend(node.get("children", []))
    check(cases == [(CASE, CASE_URL, "Passed")], "Expected the passed ReaderTree refresh case")
    exported = run / "attachments"
    subprocess.run(["xcrun", "xcresulttool", "export", "attachments", "--path", result,
                    "--output-path", exported], check=True)
    manifest = json.loads((exported / "manifest.json").read_text())
    matching = [a for test in manifest if test["testIdentifier"] == CASE and test["testIdentifierURL"] == CASE_URL
                for a in test["attachments"] if a["deviceId"].lower() == DEVICE.lower()
                and a["isAssociatedWithFailure"] is False
                and re.fullmatch(r"physical-refresh-receipt_\d+_[0-9a-fA-F-]{36}\.json",
                                 a["suggestedHumanReadableName"])]
    check(len(matching) == 1, "Missing unique physical-device receipt")
    receipt = json.loads((exported / matching[0]["exportedFileName"]).read_text())
    check(receipt["runID"] == run_id, "Receipt belongs to another invocation")
    validate(receipt)
    for snapshot in receipt["stages"].values():
        record = run / "scheduler-observer" / (str(uuid.UUID(snapshot["nonce"])) + ".json")
        check(record.is_file(), "Missing independent observer record for " + snapshot["stage"])
        observed = json.loads(record.read_text())
        check(observed == snapshot, "Attachment differs from observer record for " + snapshot["stage"])
    (run / "verified.json").write_text(json.dumps(receipt, indent=2) + "\n")


def validate(receipt):
    def timestamp(value):
        return type(value) in (float, int) and math.isfinite(value) and value > 0

    check(receipt["identifier"] == TASK and type(receipt["pid"]) is int and receipt["pid"] > 1,
          "Unexpected task or process")
    host = receipt.get("host", "")
    endpoint = re.fullmatch(r"127\.0\.0\.1:([1-9][0-9]{0,4})", host)
    check(host == "127.0.0.1" or (endpoint and int(endpoint[1]) <= 65535 and int(endpoint[1]) != 45876),
          "Unexpected fixture endpoint")
    home, resumed = receipt.get("homeAt"), receipt.get("resumedAt")
    check(timestamp(home) and timestamp(resumed) and home < resumed, "Invalid background/resume interval")
    stages = ("baseline", "paired", "forgotten")
    check(set(receipt["stages"]) == set(stages), "Unexpected scheduler stages")
    previous_time = 0
    nonces = set()
    for stage in stages:
        snapshot = receipt["stages"][stage]
        check("dryRun" not in snapshot and "error" not in snapshot and snapshot.get("host", host) == host,
              "Stub, failed or wrong-host scheduler response")
        check(snapshot["runID"] == receipt["runID"] and type(snapshot["pid"]) is int and snapshot["pid"] == receipt["pid"],
              "Observer switched process or run")
        check(snapshot["stage"] == stage and snapshot["ok"] is True, "Invalid scheduler response")
        nonce = uuid.UUID(snapshot["nonce"])
        check(nonce not in nonces, "Snapshot reused")
        nonces.add(nonce)
        now = snapshot["sampledAt"]
        check(timestamp(now) and now > previous_time, "Out-of-order snapshots")
        previous_time = now
        paired = stage == "paired"
        check(type(snapshot["hostCount"]) is int and snapshot["hostCount"] == int(paired)
              and snapshot["fixtureOnly"] is paired, "Unexpected host scope")
        if stage == "baseline":
            check(now <= home, "Baseline after background transition")
        requests = snapshot["pending"]
        check(isinstance(requests, list) and len(requests) == int(paired), f"Unexpected pending request count at {stage}")
        if paired:
            check(now >= resumed, "Paired snapshot before resume")
            earliest = requests[0].get("earliest")
            check(requests[0]["identifier"] == TASK and requests[0]["kind"] == "app-refresh" and timestamp(earliest)
                  and earliest > now and home + 895 <= earliest <= resumed + 905,
                  "Missing or invalid scheduled app-refresh request")
    check(all(type(receipt[k]) is int for k in ("fixtureWatchCount", "attachCount", "inputByteCount"))
          and receipt["fixtureWatchCount"] > 0 and receipt["attachCount"] == receipt["inputByteCount"] == 0,
          "Private core wire verification failed")


def require_device(run):
    with tempfile.TemporaryDirectory(dir=run) as tmp:
        listing = Path(tmp) / "devices.json"
        subprocess.run(["xcrun", "devicectl", "list", "devices", "--timeout", "10",
                        "--json-output", listing], check=True, stdout=subprocess.DEVNULL)
        devices = json.loads(listing.read_text())["result"]["devices"]
    target = next((d for d in devices if d["hardwareProperties"].get("udid") == DEVICE), {})
    # Discovery can report a disconnected tunnel until a targeted request opens it.
    if target and not target.get("deviceProperties", {}).get("ddiServicesAvailable"):
        probe = subprocess.run(["xcrun", "devicectl", "device", "info", "details",
                                "--device", DEVICE, "--timeout", "12", "--json-output", "-"],
                               capture_output=True)
        if probe.returncode == 0:
            details = json.loads(probe.stdout)["result"]
            check(details["hardwareProperties"].get("udid") == DEVICE, "Unexpected device identity")
            target = details
    state = {"udid": DEVICE, "pairedDeviceFound": bool(target),
             "ddiServicesAvailable": target.get("deviceProperties", {}).get("ddiServicesAvailable", False),
             "tunnelState": target.get("connectionProperties", {}).get("tunnelState")}
    (run / "device.json").write_text(json.dumps(state, indent=2) + "\n")
    # A paired, reachable device can have an inactive tunnel until Xcode opens it.
    check(bool(target) and (state["ddiServicesAvailable"] or state["tunnelState"] not in
                            (None, "unavailable", "disconnected")),
          "device is unavailable; no XCTest or observer started (see device.json)")


def main():
    if not DEVICE:
        sys.exit("Set DEVICE_UDID to the test iPhone's UDID (xcrun devicectl list devices).")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true", help="execute on the unlocked, connected iPhone 18 Pro")
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="refresh-", dir=OUTPUT))
    run_id = str(uuid.uuid4())
    print("Evidence:", run.relative_to(SOURCE.parents[1]), flush=True)
    config = build(run, run_id)
    print("Build verified: signed arm64 iPhoneOS runner, both tests present, device provisioned.", flush=True)
    if not args.run:
        return
    require_device(run)
    result = run / "result.xcresult"
    env = dict(os.environ, DEVICE_REFRESH_RUN=run_id)
    with (run / "observer.log").open("w") as log:
        observer = subprocess.Popen([sys.executable, SOURCE / "observer/observe.py", "--run-dir", run],
                                    env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            with (run / "test.log").open("w") as testlog:
                subprocess.run(["xcodebuild", "test-without-building", "-xctestrun", config,
                                "-destination", f"id={DEVICE}", "-destination-timeout", "30",
                                "-only-testing:" + TEST, "-parallel-testing-enabled", "NO",
                                "-collect-test-diagnostics", "never", "-resultBundlePath", result],
                               stdout=testlog, stderr=subprocess.STDOUT, check=True, timeout=600)
        finally:
            observer.terminate()
            observer.wait(timeout=60)
    extract(run, result, run_id)
    print("PASS: real pending refresh after pairing/background, absent after last-host Forget.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        sys.exit(str(error))
