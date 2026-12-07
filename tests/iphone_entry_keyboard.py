"""Verify opening a session raises the iPhone keyboard only when the session needs input.

    python3 tests/iphone_entry_keyboard.py --udid <simulator-udid>

Requires AXe and an installed build on a disposable simulator. Runs with the
renderer chosen in Settings (xterm.js by default; repeat with Ghostty on).
"""
import argparse
from pathlib import Path
import time

from iphone_computers import Phone, SESSION, fixture, launch_fixture
from iphone_pairing import simctl
from iphone_sticky_keyboard import wait_for_keyboard

WORKING = "Preserve scrollback on switch: working"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    parser.add_argument("--display", default="internal", help="Simulator display to capture")
    parser.add_argument("--port", type=int, default=45876, help="Fixture port, when 45876 is taken")
    args = parser.parse_args()
    phone = Phone(args.udid)
    scratch = Path(".build/iphone-entry-keyboard")
    scratch.mkdir(parents=True, exist_ok=True)
    address = "127.0.0.1" if args.port == 45876 else f"127.0.0.1:{args.port}"
    with fixture("127.0.0.1", "core", scratch, port=args.port) as core:
        launch_fixture(phone, core, address)
        phone.tap(SESSION)
        core.expect("session 0 attached", lambda lines: "attach:0" in lines)
        wait_for_keyboard(phone, True)
        simctl("io", phone.udid, "screenshot", f"--display={args.display}", str(scratch / "needs-input.png"))
        phone.tap("‹ Sessions")
        wait_for_keyboard(phone, False)
        phone.tap(WORKING)
        core.expect("session 1 attached", lambda lines: "attach:1" in lines)
        time.sleep(2)  # Give a late keyboard time to rise.
        wait_for_keyboard(phone, False)
        simctl("io", phone.udid, "screenshot", f"--display={args.display}", str(scratch / "working.png"))
    print("PASS: the keyboard opened only for the session that needs input")


if __name__ == "__main__":
    main()
