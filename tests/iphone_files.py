"""Inspect a referenced file in a parked session using the installed simulator app.

    python3 tests/iphone_files.py --udid <booted-fixture-simulator>

Requires Xcode, AXe and Tesseract, and a free loopback listener (127.0.0.1, port 45876).
The script saves that computer itself on a fresh simulator (tests/iphone_fresh.sh).
"""
import argparse
import json
from pathlib import Path
import re
import subprocess

from demo_core import RECONNECT_PATH, RECONNECT_TEXT
from iphone_computers import A, Phone, fixture, launch_fixture
from iphone_pairing import BUNDLE, simctl


SCRATCH = Path(".build/iphone-files")
PARKED = "Restore connection after sleep: parked"


def exercise(phone, core):
    try:
        launch_fixture(phone, core, A)
        # A parked session's details have View Changes themselves. The header's Actions… button sits
        # under the iPhone Duo's status capsule, where AXe cannot reach it.
        phone.tap(PARKED)
        phone.tap("View Changes")
        phone.tap("Show diff for reconnect.txt")
        phone.tap("reconnect.txt")
        phone.wait_for("Back to diff")
        screenshot = SCRATCH / "file.png"
        simctl("io", phone.udid, "screenshot", "--display=primary", str(screenshot))
        visible = subprocess.check_output(["tesseract", screenshot, "stdout"],
                                          stderr=subprocess.DEVNULL, text=True)
        # Blank lines may be inserted by OCR between UI regions. Preserve
        # casing, punctuation and line order in the actual document.
        lines = [line.strip() for line in visible.splitlines() if line.strip()]
        assert RECONNECT_TEXT in "\n".join(lines), visible
        phone.tap("Back to diff")
        phone.wait_for("reconnect.txt")
        phone.tap("Back to changed files")
        phone.tap("Back from changes")
        phone.tap("‹ Sessions")
        phone.wait_for(PARKED)
    finally:
        simctl("terminate", phone.udid, BUNDLE)
        core.watch(0)

    requests = [json.loads(line[4:]) for line in core.log.read_text().splitlines()
                if line.startswith("rpc:")]
    methods = [request["method"] for request in requests]
    assert set(methods) <= {
        "Watch", "Sessions", "Capture", "Config", "Themes", "WorktreeStatus", "ChangeSummary",
        "Changes", "Diff", "ReadFile",
    }, methods
    reads = [request for request in requests if request["method"] in {"Changes", "Diff", "ReadFile"}]
    assert [(r["method"], r["args"]) for r in reads] == [
        ("Changes", {"id": "2", "request": {"kind": "working"}}),
        ("Diff", {"id": "2"}), ("ReadFile", {"id": "2", "path": RECONNECT_PATH})
    ], reads
    print(f"PASS: parked file contents, back to Changes and Sessions. All RPCs: {methods}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with fixture(A, "core", SCRATCH) as core:
        exercise(Phone(args.udid), core)


if __name__ == "__main__":
    main()
