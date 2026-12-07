"""Verify a status-bar tap scrolls the session details back to the top.

    python3 tests/iphone_status_bar_tap.py --udid <simulator-udid>

Requires AXe, Xcode, a rebuilt app on a booted simulator, and a free loopback
listener (127.0.0.1, port 45876). Taps the very top edge of the screen, which
also works on devices whose status bar is a capsule that opens Control Center.
"""
import argparse
import time
from pathlib import Path

from iphone_computers import A, Phone, fixture, launch_fixture
from iphone_files import PARKED


SCRATCH = Path(".build/status-bar-tap")


def visible(phone, label):
    return label in phone.controls(phone.tree())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--udid", required=True)
    udid = parser.parse_args().udid
    SCRATCH.mkdir(parents=True, exist_ok=True)
    phone = Phone(udid)
    with fixture(A, "core", SCRATCH) as core:
        launch_fixture(phone, core, A)
        phone.tap(PARKED)
        phone.wait_for("Resume session")
        # The first swipe after launch is sometimes ignored.
        for _ in range(3):
            if not visible(phone, "Resume session"):
                break
            phone.axe("swipe", "--start-x", "230", "--start-y", "560", "--end-x", "230",
                      "--end-y", "200", "--duration", "0.4")
            time.sleep(1)
        if visible(phone, "Resume session"):
            raise AssertionError("Session details did not scroll")
        phone.axe("tap", "-x", "200", "-y", "2")
        phone.wait_for("Resume session")
        # Normal taps still reach the page.
        phone.tap("‹ Sessions")
        phone.wait_for(PARKED)
    print("status-bar tap: passed")


if __name__ == "__main__":
    main()
