"""Exercise the installed iPhone Simulator app with actual AXe touch and typing."""
import argparse
import errno
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time


def exercise(args, log):
    def received():
        return b"".join(bytes.fromhex(line[6:]) for line in log.read_text().splitlines()
                        if line.startswith("input:"))

    def expect(expected, description):
        deadline = time.monotonic() + 3
        while True:
            actual = received()
            if actual == expected:
                return
            if not expected.startswith(actual) or time.monotonic() >= deadline:
                raise SystemExit(f"{description}: expected {expected.hex(' ')}, got {actual.hex(' ')}")
            time.sleep(0.025)

    # Esc, Tab, Left, Down, Up, Right, Backspace, Snippets, Attach.
    centers = [round(args.width * (i + 0.5) / 9) for i in range(9)]
    def taps_on(indices):
        cmd = ["axe", "batch", "--udid", args.udid]
        for key in indices:
            cmd.extend(["--step", f"tap -x {centers[key]} -y {args.y}"])
        subprocess.run(cmd, check=True)
    taps_on([0, 2, 3, 4, 5, 1])
    # Tab asks the fixture to switch modes over TCP. Wait for its on-screen
    # acknowledgment so the next Up/Down isn't racing the DECCKM response.
    screenshot = log.parent / "terminal.png"
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        subprocess.run(["xcrun", "simctl", "io", args.udid, "screenshot", screenshot], check=True, capture_output=True)
        text = subprocess.check_output(["tesseract", screenshot, "stdout"], text=True, stderr=subprocess.DEVNULL)
        if "application cursor mode" in text.lower():
            break
    else:
        raise SystemExit("No visible application cursor mode acknowledgment")
    taps_on([2, 3, 4, 5, 6])
    taps = b"\x1b\x1b[D\x1b[B\x1b[A\x1b[C\t\x1bOD\x1bOB\x1bOA\x1bOC\x7f"
    expect(taps, "Esc, normal arrows, Tab, application arrows, Backspace")
    subprocess.run(["axe", "tap", "-x", str(centers[6]), "-y", str(args.y),
                    "--hold", "0.665", "--udid", args.udid], check=True)
    time.sleep(0.15)  # Let in-flight input drain before counting the hold.
    held = received()
    # A busy simulator can delay a timer tick. Four or five DELs match the
    # requested hold; a second tap on release must not start another repeat.
    if held not in (taps + b"\x7f" * 4, taps + b"\x7f" * 5):
        raise SystemExit(f"Unexpected bytes for 665 ms Backspace hold: {held[len(taps):].hex(' ')}")
    time.sleep(0.45)
    expect(held, "repeat stopped on release")
    # No taps or focus calls between lifting the finger and ordinary typing.
    subprocess.run(["axe", "type", "z", "--udid", args.udid], check=True)
    expect(held + b"z", "keyboard focus after held Backspace")
    print(f"PASS: exact tap bytes in both cursor modes, {len(held)-len(taps)} held DELs, "
          "no post-release repeats, and z reached the stream without refocusing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True, help="booted iPhone Simulator UDID")
    parser.add_argument("--y", required=True, type=int, help="key-bar center y in screen points")
    parser.add_argument("--width", required=True, type=int, help="simulator screen width in points")
    args = parser.parse_args()
    if min(args.y, args.width) <= 0:
        parser.error("--width and --y must be positive")
    if not shutil.which("axe"):
        parser.error("axe is required")
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", 45876))
        except OSError as exc:
            if exc.errno == errno.EADDRINUSE:
                raise SystemExit("127.0.0.1:45876 is occupied; stop the other fixture first.") from None
            raise

    fixture = Path(__file__).with_name("demo_core.py")
    with tempfile.TemporaryDirectory(prefix="iphone-keybar-") as scratch:
        log = Path(scratch) / "fixture.log"
        with log.open("w") as output, subprocess.Popen(
            [sys.executable, "-u", fixture, "--loopback", "--keybar"],
            stdout=output, stderr=subprocess.STDOUT,
        ) as core:
            try:
                print(f"On simulator {args.udid}, set Computer… to 127.0.0.1. Select "
                      "“Compare terminal renderers”. Waiting for this fixture's stream…",
                      flush=True)
                deadline = time.monotonic() + 180
                while "attach:0" not in log.read_text().splitlines():
                    if core.poll() is not None:
                        raise SystemExit(f"Private fixture failed to start:\n{log.read_text()}")
                    if time.monotonic() >= deadline:
                        raise SystemExit("Timed out waiting for attachment to this fixture.")
                    time.sleep(0.1)
                input("Make sure the software keyboard is visible and the terminal is focused. "
                      "Press Return here when ready; leave the simulator untouched during the test. ")
                if [s for s in log.read_text().splitlines() if s.startswith("attach:")] != ["attach:0"]:
                    raise SystemExit("Expected only the selected simulator stream on this fixture.")
                exercise(args, log)
            finally:
                core.terminate()


if __name__ == "__main__":
    main()
