"""Verify one-tap live selection on capable and legacy cores on a rebuilt iPhone app.

    python3 tests/iphone_tap.py --udid <simulator-udid>

Requires AXe, Xcode, and a fresh simulator or a selected loopback computer.
"""
import argparse
import json
from pathlib import Path
import re

from iphone_computers import A, Phone, SESSION, fixture, launch_fixture
from iphone_files import PARKED
from iphone_pairing import BUNDLE, remembered, simctl


SCRATCH = Path(".build/phone-tap/tests")


def expect_attaches(core, expected):
    requests = (json.loads(line[4:]) for line in core.log.read_text().splitlines()
                if line.startswith("rpc:"))
    actual = [(req["method"], req["args"]["id"]) for req in requests if req["method"] in ("Attach", "AttachExisting")]
    if actual != expected:
        raise AssertionError(f"Expected {expected}, got {actual}")


def exercise(phone, core, address, legacy, scratch):
    launch_fixture(phone, core, address)
    try:
        snapshot, _ = phone.wait_for(SESSION)
        simctl("io", phone.udid, "screenshot", str(scratch / "rows.png"))
        capture = snapshot["data"]["capture"]
        phone.axe("swipe", "--agent", "--snapshot-id", capture.get("snapshotID") or snapshot["data"]["snapshotID"],
                  "--ref", phone.controls(snapshot)[SESSION], "--direction", "left", "--distance", "0.3")
        phone.tap("Details")
        phone.wait_for("Attach terminal")
        phone.tap("‹ Sessions")
        expect_attaches(core, [])

        for row, should_resume in ((PARKED, True), ("Preserve scrollback on switch: unknown", False)):
            phone.tap(row)
            snapshot, _ = phone.wait_for("Actions…")
            controls = phone.controls(snapshot)
            if "Attach terminal" in controls or "Detach from tmux" in controls:
                raise AssertionError(f"Unexpected terminal controls for {row}: {list(controls)}")
            if should_resume != ("Resume session" in controls):
                raise AssertionError(f"Unexpected Resume availability for {row}: {list(controls)}")
            phone.tap("‹ Sessions")
            expect_attaches(core, [])

        phone.tap(SESSION)
        expected = [("Attach", "0")]
        core.expect("live stream", lambda lines: "attach:0" in lines)
        phone.wait_for("View Changes")
        # Neither core should require a further tap to attach or focus.
        phone.axe("type", "hello")
        core.input("hello")
        expect_attaches(core, expected)
        simctl("io", phone.udid, "screenshot", str(scratch / ("legacy-live.png" if legacy else "live.png")))
        phone.tap("‹ Sessions")
        phone.wait_for(SESSION)
        core.expect("Back closed session 0's stream", lambda lines: "attach-eof:0" in lines)
        core.watch(1)
        if not legacy:
            phone.tap("Review the mobile file list: done")
            core.expect("second session attached", lambda lines: "attach:3" in lines)
            phone.wait_for("View Changes")
            phone.axe("type", "second")
            core.input("hellosecond")
            expected.append(("Attach", "3"))
            phone.tap("‹ Sessions")
            phone.wait_for(SESSION)
            core.expect("Back closed session 3's stream", lambda lines: "attach-eof:3" in lines)
    finally:
        simctl("terminate", phone.udid, BUNDLE)
        core.watch(0)
    expect_attaches(core, expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    parser.add_argument("--scratch", type=Path, default=SCRATCH)
    parser.add_argument("--port", type=int, help="loopback port for a fresh simulator")
    args = parser.parse_args()
    current, _ = remembered(args.udid)
    address = current or (f"{A}:{args.port}" if args.port else A)
    if current and args.port and address != f"{A}:{args.port}":
        raise SystemExit(f"Simulator already remembers a different endpoint: {current}")
    match = re.fullmatch(r"(127\.0\.0\.1|::1|\[::1\])(?::([0-9]+))?", address)
    if not match:
        raise SystemExit("Remembered host is not a loopback fixture: use a disposable simulator")
    args.scratch.mkdir(parents=True, exist_ok=True)
    for mode in ("capable", "legacy"):
        legacy = mode == "legacy"
        with fixture(match[1].strip("[]"), mode, args.scratch, port=int(match[2] or 45876),
                     legacy_attach=legacy, omit_watch_view="1") as core:
            exercise(Phone(args.udid), core, address, legacy, args.scratch)
    print("PASS: Details, parked and missing-view rows sent neither method; a live row tap sent exactly one Attach "
          "on each core; Back closed each stream and switched input reached session 3.")


if __name__ == "__main__":
    main()
