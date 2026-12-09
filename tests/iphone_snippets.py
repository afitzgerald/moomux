"""Check snippet input on an installed iPhone Simulator app against a loopback core.

    python3 tests/iphone_snippets.py --udid <booted-fixture-simulator>

Requires Xcode and AXe. Reuses the current loopback endpoint (including a
nondefault port), or saves a loopback computer on a fresh simulator.
"""
import argparse
from pathlib import Path
import re

from iphone_computers import A, Phone, SESSION, fixture, launch_fixture
from iphone_pairing import remembered, simctl, streams


SCRATCH = Path(".build/phone-snippets/test")


def exercise(phone, core, address):
    launch_fixture(phone, core, address)
    phone.tap(SESSION)
    core.expect("session 0 attached", lambda lines: "attach:0" in lines)
    expected = "before"
    phone.axe("type", expected)
    core.input(expected)

    # PaneKeyBar.swift pastes the snippet verbatim, then sends an Enter
    # keystroke only for submit=true. The demo session uses the Claude spelling.
    for label, sent in [("/clear", "/clear\r"), ("/kill", "/kill"), ("/spawn…", "/spawn ")]:
        phone.tap("Snippets")
        phone.wait_for(label)
        if label == "/clear":
            simctl("io", phone.udid, "screenshot", "--display=primary", str(SCRATCH / "menu.png"))
        phone.tap(label)
        expected += sent
        core.input(expected)
        # Type immediately, without tapping the terminal or sending Return.
        phone.axe("type", "x")
        expected += "x"
        core.input(expected)

    phone.tap("Snippets")
    snapshot, _ = phone.wait_for("/clear")
    if "Edit Snippets…" not in phone.controls(snapshot):
        # The software keyboard leaves only the first several menu rows visible.
        _, width, height, _ = snapshot["data"]["capture"]["screen"]
        x = str(round(width * 0.75))
        phone.axe("swipe", "--start-x", x, "--end-x", x, "--start-y",
                  str(round(height * 0.41)), "--end-y", str(round(height * 0.18)),
                  "--duration", "0.35")
    phone.tap("Edit Snippets…")
    snapshot, _ = phone.wait_for("Add Snippet")
    phone.drag_sheet_down(snapshot)
    phone.axe("type", "after")
    core.input(expected + "after")
    events = streams(core)
    assert events == ["watch:open", "attach:0"], events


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
    with fixture(match[1].strip("[]"), "core", SCRATCH, port=int(match[2] or 45876)) as core:
        exercise(Phone(args.udid), core, address)
    print("PASS: /clear + CR, /kill without Return, /spawn + space without Return; "
          "ordinary typing reached the same stream after each selection and editor dismissal.")


if __name__ == "__main__":
    main()
