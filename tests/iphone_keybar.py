"""Check native Ghostty key holds on a booted fixture simulator.

    python3 tests/iphone_keybar.py --udid <simulator-udid>

Requires AXe, Xcode and tesseract. The test selects or saves the local fixture.
"""
import argparse
import errno
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from iphone_computers import Core, Phone, SESSION, launch


def exercise(phone, log):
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

    pad = {}

    def tap(label, *options):
        target = pad.get(label, ["--label", label, "--wait-timeout", "5"])
        phone.axe("tap", *target, *options)

    tap("Esc")
    tap("Arrow Pad")
    # Ghostty's accessibility tree exposes the terminal as one text view.
    # Tap the floating tiles at their default portrait positions inside it.
    pending = json.loads(phone.axe("describe-ui", "--minimal-keys"))
    while pending:
        element = pending.pop()
        if element.get("AXLabel") == "Terminal":
            frame = element["frame"]
            break
        pending.extend(element.get("children", []))
    else:
        raise AssertionError("Native terminal frame is missing")
    x = frame["x"] + frame["width"] / 2
    y = frame["y"] + frame["height"] - 178
    for label, dx, dy in [("Backspace", -68, 0), ("Up Arrow", 0, 0), ("Clear Line", 68, 0),
                          ("Left Arrow", -68, 68), ("Return", 0, 68), ("Right Arrow", 68, 68),
                          ("Down Arrow", 0, 136)]:
        pad[label] = ["-x", str(round(x + dx)), "-y", str(round(y + dy))]

    arrows = ["Left Arrow", "Down Arrow", "Up Arrow", "Right Arrow"]
    for label in arrows:
        tap(label)
    tap("Tab")
    # Tab asks the fixture to switch modes over TCP. Wait for its on-screen
    # acknowledgment so the next Up/Down isn't racing the DECCKM response.
    screenshot = log.parent / "terminal.png"
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        phone.axe("screenshot", "--output", str(screenshot))
        text = subprocess.check_output(["tesseract", screenshot, "stdout"], text=True, stderr=subprocess.DEVNULL)
        if "application cursor mode" in text.lower():
            break
    else:
        raise SystemExit("No visible application cursor mode acknowledgment")
    for label in [*arrows, "Backspace"]:
        tap(label)
    taps = b"\x1b\x1b[D\x1b[B\x1b[A\x1b[C\t\x1bOD\x1bOB\x1bOA\x1bOC\x7f"
    expect(taps, "Esc, normal arrows, Tab, application arrows, Backspace")
    held = taps
    for label, sequence in [("Backspace", b"\x7f"), ("Up Arrow", b"\x1bOA"),
                            ("Return", b"\r"), ("Clear Line", b"\x15"), ("Esc", b"\x1b"),
                            ("Tab", b"\t")]:
        tap(label, "--hold", "0.665")
        time.sleep(0.45)  # Let AXe's release and in-flight input drain.
        stream = received()
        suffix = stream[len(held):]
        count = len(suffix) // len(sequence)
        if not stream.startswith(held) or count < 2 or suffix != sequence * count:
            raise SystemExit(f"Unexpected bytes for held {label}: {suffix.hex(' ')}")
        time.sleep(0.45)
        expect(stream, f"{label} repeat stopped on release")
        held = stream
    # No taps or focus calls between lifting the finger and ordinary typing.
    phone.axe("type", "z")
    expect(held + b"z", "keyboard focus after held keys")
    print("PASS: exact tap bytes in both cursor modes, all held keys repeated, "
          "no post-release repeats, and z reached the stream without refocusing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True, help="booted iPhone Simulator UDID")
    parser.add_argument("--port", type=int, default=45876, help="port for the loopback fixture")
    args = parser.parse_args()
    address = "127.0.0.1" if args.port == 45876 else f"127.0.0.1:{args.port}"
    if not shutil.which("axe"):
        parser.error("axe is required")
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", args.port))
        except OSError as exc:
            if exc.errno == errno.EADDRINUSE:
                raise SystemExit(f"{address} is occupied; stop the other fixture first.") from None
            raise

    fixture = Path(__file__).with_name("demo_core.py")
    with tempfile.TemporaryDirectory(prefix="iphone-keybar-") as scratch:
        log = Path(scratch) / "fixture.log"
        with log.open("w") as output, subprocess.Popen(
            [sys.executable, "-u", fixture, "--loopback", "--keybar", "--port", str(args.port)],
            stdout=output, stderr=subprocess.STDOUT,
        ) as process:
            try:
                core = Core(log, process)
                core.expect("listener ready", lambda lines: "ready" in lines)
                phone = Phone(args.udid)
                launch(phone.udid)
                snapshot, screen = phone.wait_for(SESSION, "Tailnet hostname", "Choose computer")
                if screen == "Choose computer":
                    phone.tap(screen)
                    _, choice = phone.wait_for(address, "Manage Computers…")
                    phone.tap(choice)
                    if choice == "Manage Computers…":
                        snapshot, choice = phone.wait_for(address, "Add computer")
                        phone.tap(choice)
                        if choice == "Add computer":
                            snapshot, screen = phone.wait_for("Tailnet hostname")
                if screen == "Tailnet hostname":
                    if address in phone.controls(snapshot):
                        phone.tap(address)
                    else:
                        phone.tap(screen)
                        phone.axe("type", address)
                        phone.tap("Save computer")
                core.watch(1)
                phone.tap(SESSION)
                core.expect("session 0 attached", lambda lines: "attach:0" in lines)
                exercise(phone, log)
            finally:
                process.terminate()


if __name__ == "__main__":
    main()
