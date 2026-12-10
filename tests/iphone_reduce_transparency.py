"""Check that the iPhone follows the system's Reduce Transparency setting.

    python3 tests/iphone_reduce_transparency.py --udid <simulator-udid>

Requires AXe, Xcode, tesseract, a rebuilt app on a booted simulator (tests/iphone_fresh.sh), and a free
loopback listener (127.0.0.1, port 45876). It turns Reduce Transparency on and off in the
simulator's accessibility settings and leaves it off. While it is on, Settings says the chrome is
solid (src-tauri/src/reduce_transparency.m sets <html data-transparency="reduce">), both after a
launch and when the setting changes while the app runs.
"""
import argparse
import subprocess
import time
from pathlib import Path

from iphone_computers import A, Phone, fixture, launch_fixture


SCRATCH = Path(".build/reduce-transparency")
NOTE = "Solid while the system reduces transparency."


def set_reduce_transparency(udid, on):
    subprocess.run(["xcrun", "simctl", "spawn", udid, "defaults", "write", "com.apple.Accessibility",
                    "EnhancedBackgroundContrastEnabled", "-bool", "true" if on else "false"], check=True)
    # Accessibility settings announce a change with a Darwin notification.
    subprocess.run(["xcrun", "simctl", "spawn", udid, "notifyutil", "-p",
                    "com.apple.accessibility.reduce.transparency.status"], check=True)


def note_shown(phone):
    # AXe's tree leaves out plain paragraph text, so read the screen.
    shot = SCRATCH / "screen.png"
    subprocess.run(["xcrun", "simctl", "io", phone.udid, "screenshot", "--display=primary", shot],
                   check=True, capture_output=True)
    text = subprocess.check_output(["tesseract", shot, "stdout"], text=True, stderr=subprocess.DEVNULL)
    return NOTE in " ".join(text.split())


def expect_note(phone, shown, step):
    deadline = time.monotonic() + 10
    while note_shown(phone) != shown:
        if time.monotonic() >= deadline:
            shot = SCRATCH / f"{step.replace(' ', '-')}.png"
            subprocess.run(["xcrun", "simctl", "io", phone.udid, "screenshot", "--display=primary", shot],
                           capture_output=True)
            raise AssertionError(f"{step}: the note should be {'shown' if shown else 'hidden'} (screen: {shot})")
        time.sleep(0.3)


def open_settings(phone):
    phone.tap("List options")
    phone.tap("Settings…")
    # Transparency sits below the first screen of Settings, followed by the note.
    for _ in range(6):
        snapshot, _ = phone.wait_for("Done")
        if "Usage Settings" in phone.controls(snapshot):
            return
        _, width, height, _ = snapshot["data"]["capture"]["screen"]
        phone.axe("swipe", "--start-x", str(width // 2), "--start-y", str(round(height * 0.8)),
                  "--end-x", str(width // 2), "--end-y", str(round(height * 0.3)), "--duration", "0.4")
        time.sleep(0.5)
    raise AssertionError("Settings never showed Usage Settings, below the Transparency note")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--udid", required=True)
    udid = parser.parse_args().udid
    SCRATCH.mkdir(parents=True, exist_ok=True)
    phone = Phone(udid)
    set_reduce_transparency(udid, False)
    try:
        with fixture(A, "core", SCRATCH) as core:
            launch_fixture(phone, core, A)
            open_settings(phone)
            expect_note(phone, False, "off at launch")
            set_reduce_transparency(udid, True)
            expect_note(phone, True, "turned on while running")
            subprocess.run(["xcrun", "simctl", "io", udid, "screenshot", "--display=primary",
                            SCRATCH / "on.png"], check=True, capture_output=True)
            set_reduce_transparency(udid, False)
            expect_note(phone, False, "turned off while running")
            set_reduce_transparency(udid, True)
            launch_fixture(phone, core, A)
            open_settings(phone)
            expect_note(phone, True, "on at launch")
    finally:
        set_reduce_transparency(udid, False)
    print("reduce transparency: passed")


if __name__ == "__main__":
    main()
