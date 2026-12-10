"""Needs-input notifications on the iPhone Simulator, through the shared Rust rules
(refresh_ledger.rs, phone_refresh.rs).

    python3 tests/iphone_refresh.py --udid <fresh-disposable-simulator>

A session that starts needing input while the app is open posts one banner, and later
snapshots of the same state post none. Requires Xcode, AXe and the debug app installed.

The Simulator refuses BGTaskScheduler requests (BGTaskSchedulerErrorDomain code 1), so the
background poll itself needs a device: attach Xcode's debugger, send the app to the background,
then run `e -l objc -- (void)[[BGTaskScheduler sharedScheduler]
_simulateLaunchForTaskWithIdentifier:@"app.moomux.Moomux.refresh"]`.
"""
import argparse
import os
from pathlib import Path
import signal
import subprocess
import time

from iphone_computers import Phone, SESSION, fixture, settle_first_launch
from iphone_pairing import BUNDLE, simctl


SCRATCH = Path(".build/iphone-refresh")


def notices(udid, since):
    log = subprocess.check_output(
        ["xcrun", "simctl", "spawn", udid, "log", "show", "--style", "compact", "--start", since,
         "--predicate", 'subsystem == "app.moomux.Moomux" AND category == "background-refresh"'],
        text=True, timeout=60)
    return [line for line in log.splitlines() if "Notifications:" in line]


def allow_notifications(phone):
    # The app asks on its first activation; a simulator that already answered shows nothing.
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            if '"Allow"' in phone.axe("describe-ui"):
                phone.axe("tap", "--label", "Allow")
                return
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass  # A freshly booted simulator can be slow to answer.
        time.sleep(0.5)


def exercise(udid, core, address):
    phone = Phone(udid)
    simctl("launch", "--terminate-running-process", udid, BUNDLE)
    allow_notifications(phone)
    settle_first_launch(udid)  # Close What's New if it is up; it opens after an update, not a fresh install.
    snapshot, startup = phone.wait_for("Tailnet hostname", SESSION)
    if startup == "Tailnet hostname":
        phone.tap("Tailnet hostname")
        phone.axe("type", address)
        phone.tap("Save computer")
    phone.wait_for(SESSION)
    core.watch(1)
    time.sleep(3)  # A few snapshots of the starting state.
    since = time.strftime("%Y-%m-%d %H:%M:%S")
    core.process.send_signal(signal.SIGUSR1)
    core.expect("session 1 needs input", lambda lines: "state:1:needs-input" in lines)
    time.sleep(1.5)
    shot = ["xcrun", "simctl", "io", udid, "screenshot", str(SCRATCH / "banner.png")]
    # A device with several displays needs one named; display 1 is the phone's screen.
    if subprocess.run(shot, capture_output=True).returncode:
        subprocess.run(shot[:5] + ["--display=1", shot[5]], check=True, capture_output=True)
    time.sleep(4)  # Several more snapshots of the same state.
    lines = notices(udid, since)
    (SCRATCH / "notices.log").write_text("\n".join(lines))
    posted = [line for line in lines if "posted" in line and "Notifications: 0 posted" not in line]
    if len(posted) != 1 or "Notifications: 1 posted" not in posted[0]:
        raise AssertionError(f"Expected one notification and no repeat: {lines}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with fixture("127.0.0.1", "core", SCRATCH, port=0) as core:
        port = next(line[5:] for line in core.log.read_text().splitlines() if line.startswith("port:"))
        try:
            exercise(args.udid, core, f"127.0.0.1:{port}")
        finally:
            subprocess.run(["xcrun", "simctl", "terminate", args.udid, BUNDLE], capture_output=True)
    print("PASS: one notification for a session that started needing input; none for repeat snapshots")


if __name__ == "__main__":
    os.chdir(Path(__file__).resolve().parent.parent)
    main()
