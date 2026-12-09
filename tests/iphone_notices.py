"""Check swipe dismissal over the native iPhone terminal on a disposable simulator.

    python3 tests/iphone_notices.py --udid <booted-fixture-simulator>

Requires the debug simulator app, AXe and Tesseract. The script turns Settings → Use Ghostty on.
"""
import argparse
import csv
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import time

from iphone_computers import A, Phone, SESSION, fixture, launch_fixture
from iphone_pairing import remembered


SCRATCH = Path(".build/iphone-notices")


def find_notice(shot):
    tsv = subprocess.check_output(["tesseract", shot, "stdout", "tsv"],
                                  stderr=subprocess.DEVNULL, text=True)
    return next((word for word in csv.DictReader(io.StringIO(tsv), delimiter="\t")
                 if word["text"].lower() == "previous"), None)


def exercise(phone, core, address):
    launch_fixture(phone, core, address)
    phone.set_ghostty(True)
    phone.tap(SESSION)
    core.expect("session 0 attached", lambda lines: "attach:0" in lines)
    # The fixture refuses to resize an existing attachment. Changing text size makes
    # the app show the resize notice while leaving the native terminal attached.
    capture = json.loads(phone.axe("describe-ui", "--agent"))["data"]["capture"]
    assert any("|text-field|Terminal|" in row for row in capture["rows"]), "Enable Use Ghostty first"
    _, width, height, _ = capture["screen"]
    points_wide, points_high = float(width), float(height)
    before, after = SCRATCH / "before.png", SCRATCH / "after.png"
    for scale in ("1.6", "0.6"):
        started = time.monotonic()
        phone.axe("gesture", "pinch", "-x", str(points_wide / 2), "-y", str(points_high / 3),
                  "--radius", "60", "--scale", scale)
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            phone.axe("screenshot", "--output", str(before))
            if word := find_notice(before):
                break
        else:
            continue
        break
    else:
        raise AssertionError(f"No resize notice in {before}")

    pixels_wide = struct.unpack_from(">I", before.read_bytes(), 16)[0]
    scale = pixels_wide / points_wide
    x = round((int(word["left"]) + int(word["width"]) / 2) / scale)
    y = round((int(word["top"]) + int(word["height"]) / 2) / scale)
    phone.axe("swipe", "--start-x", str(x), "--start-y", str(y),
              "--end-x", str(x - 100), "--end-y", str(y), "--duration", "0.2")
    phone.axe("screenshot", "--output", str(after))
    assert time.monotonic() - started < 6, "The notice may already have expired"
    assert not find_notice(after), f"Resize notice stayed visible in {after}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    current, _ = remembered(args.udid)
    address = current or A
    match = re.fullmatch(r"(127\.0\.0\.1|::1|\[::1\])(?::([0-9]+))?", address)
    if not match:
        raise SystemExit("Remembered host is not a loopback fixture: use a disposable simulator")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with fixture(match[1].strip("[]"), "core", SCRATCH, port=int(match[2] or 45876),
                 reject_resize=True) as core:
        exercise(Phone(args.udid), core, address)
    print("PASS: a sideways swipe dismissed the notice over the native iPhone terminal")


if __name__ == "__main__":
    main()
