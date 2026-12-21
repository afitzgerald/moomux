"""Verify sticky modifiers and Shift+Left with the software keyboard on iPhone.

    python3 tests/iphone_sticky_keyboard.py --udid <simulator-udid>

Requires AXe and an installed build on a disposable simulator using xterm.js.
"""
import argparse
import json
from pathlib import Path
import time

from iphone_computers import Phone, SESSION, fixture, launch_fixture
from iphone_pairing import simctl


def wait_for_keyboard(phone, shown):
    def has_keyboard(nodes):
        return any(node.get("AXLabel") == "space" or has_keyboard(node.get("children", []))
                   for node in nodes)

    deadline = time.monotonic() + 10
    while True:
        nodes = json.loads(phone.axe("describe-ui", "--minimal-keys"))
        if has_keyboard(nodes) == shown:
            return
        if time.monotonic() >= deadline:
            raise AssertionError(f"Expected the software keyboard to be {'visible' if shown else 'hidden'}")
        time.sleep(0.2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    parser.add_argument("--display", default="primary", help="Simulator display to capture")
    args = parser.parse_args()
    phone = Phone(args.udid)
    scratch = Path(".build/iphone-sticky-keyboard")
    scratch.mkdir(parents=True, exist_ok=True)
    with fixture("127.0.0.1", "core", scratch) as core:
        launch_fixture(phone, core, "127.0.0.1")
        phone.tap(SESSION)
        core.expect("session attached", lambda lines: "attach:0" in lines)
        _, toggle = phone.wait_for("Hide Keyboard", "Show Keyboard")
        if toggle == "Show Keyboard":
            phone.tap(toggle)
        wait_for_keyboard(phone, True)
        phone.tap("Hide Keyboard")
        wait_for_keyboard(phone, False)
        phone.tap("Ctrl")
        wait_for_keyboard(phone, True)
        simctl("io", phone.udid, "screenshot", f"--display={args.display}", str(scratch / "sticky-keyboard.png"))
        phone.axe("tap", "--label", "c", "--element-type", "Button")
        core.input("\x03")
        phone.tap("Shift")
        phone.tap("Arrow Pad")
        phone.wait_for("Left Arrow")
        simctl("io", phone.udid, "screenshot", f"--display={args.display}", str(scratch / "shift-arrow.png"))
        phone.tap("Left Arrow")
        core.input("\x03\x1b[1;2D")
    print("PASS: sticky Ctrl reopened the software keyboard; Ctrl+C and Shift+Left reached the core")


if __name__ == "__main__":
    main()
