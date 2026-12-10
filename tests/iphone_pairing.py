"""Test the installed iPhone app's cold and warm URL delivery using real loopback cores.

    python3 tests/iphone_pairing.py --udid <booted-fixture-simulator>
    python3 tests/iphone_pairing.py --scanner-unavailable --udid <booted-fixture-simulator>

Requires AXe and Xcode. The simulator may have previously saved loopback fixtures.
Never launch against another remembered endpoint or clear the app's container.
"""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import time
from urllib.parse import urlencode

from iphone_computers import A, B, Phone, SESSION, fixture, settle_first_launch


SCRATCH = Path(".build/link-test")
QR_SCRATCH = Path(".build/qr-test")
BUNDLE = "app.moomux.Moomux"


def simctl(*args):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True, timeout=30).strip()


def remembered(udid):
    # WebKit's SQLite values are UTF-16LE. Read only the address keys, while
    # leaving the container and any unrelated data intact.
    container = Path(simctl("get_app_container", udid, BUNDLE, "data"))
    stores = list((container / "Library/WebKit").rglob("localstorage.sqlite3"))
    if not stores:
        return "", []
    if len(stores) != 1:
        raise AssertionError("Ambiguous WebKit storage; use a disposable simulator")
    with sqlite3.connect(stores[0].as_uri() + "?mode=ro", uri=True) as db:
        values = {k: v.decode("utf-16le") if isinstance(v, bytes) else v for k, v in
                  db.execute("SELECT key,value FROM ItemTable WHERE key IN ('host','computers')")}
    return values.get("host", ""), json.loads(values.get("computers", "[]"))


def endpoint(host, port):
    if port == 45876:
        return host
    return f"[{host}]:{port}" if host == B else f"{host}:{port}"


@contextmanager
def new_fixture(host, saved, scratch):
    # Let the kernel allocate the port without a probe/bind race. Even if it
    # recycles the port from a previous run this must exercise a *new* entry.
    for _ in range(20):
        with fixture(host, "new", scratch, port=0) as core:
            port = int(next(s[5:] for s in core.log.read_text().splitlines() if s.startswith("port:")))
            if endpoint(host, port) not in saved and port != 45876:
                yield core, port
                return
    raise AssertionError("Could not allocate an unsaved fixture address")


def streams(core):
    return [s for s in core.log.read_text().splitlines() if s.startswith(("attach", "watch:"))]


def scanner_unavailable(udid, phone, original, original_address, fresh, address):
    def save(target):
        phone.tap("Tailnet hostname")
        phone.axe("type", target)
        phone.tap("Save computer")

    simctl("launch", udid, BUNDLE)
    settle_first_launch(udid)  # a fresh install shows the notification prompt; close What's New if an update did.
    # On a fresh install the first-run scan fails and leaves Save computer disabled (not listed).
    _, startup = phone.wait_for("Save computer", "Tailnet hostname", SESSION)
    if startup != SESSION:
        save(original_address)
    original.watch(1)
    phone.tap(SESSION)
    original.expect("session 0 attached", lambda lines: "attach:0" in lines)
    phone.axe("type", "before")
    original.input("before")
    active = streams(original)
    assert active == ["watch:open", "attach:0"], active
    phone.tap("‹ Sessions")  # the computer chooser lives in the session list, not the terminal
    phone.tap("Choose computer")
    _, chooser = phone.wait_for("Manage Computers…", "Scan QR code")
    if chooser == "Manage Computers…":
        phone.tap(chooser)
        phone.wait_for("Add computer")
        phone.tap("Add computer")
    phone.tap("Scan QR code")

    # AXe's compact web tree lists actionable controls but omits static
    # error text. Check the rendered error in the screenshot itself.
    shot = QR_SCRATCH / "unavailable.png"
    deadline = time.monotonic() + 15
    while True:
        simctl("io", udid, "screenshot", "--display=primary", str(shot))
        text = subprocess.check_output(["tesseract", shot, "stdout"],
                                       stderr=subprocess.DEVNULL, text=True)
        visible = " ".join(text.lower().split())
        unavailable = "scanning is unavailable" in visible or "camera is unavailable" in visible
        if unavailable and "enter the address manually" in visible:
            break
        if time.monotonic() >= deadline:
            raise AssertionError(f"Expected visible camera unavailable message; read: {text}")
        time.sleep(0.2)

    # Saving a typed address connects to it, as the first-run Save does.
    save(address)
    fresh.watch(1)
    original.watch(0)
    phone.wait_for("Choose computer")


def exercise(udid, phone, original, original_url, fresh, fresh_url, address):
    def deliver(url, action):
        simctl("openurl", udid, url)
        # A cold start on a fresh simulator also shows Safari's "Open in Moomux?" and the notification
        # prompt before the consent dialog. What's New opens only after an update, not here.
        deadline = time.monotonic() + 60
        while True:
            try:
                snapshot = phone.tree()
            except subprocess.CalledProcessError as exc:
                # The AX process can disappear during SpringBoard → app handoff.
                if time.monotonic() >= deadline:
                    raise AssertionError(exc.output) from exc
                time.sleep(0.15)
                continue
            controls = phone.controls(snapshot)
            if action in controls:
                return controls
            capture = snapshot["data"]["capture"]
            rows = capture["rows"]
            if isinstance(rows, str):
                rows = rows.splitlines()
            # SpringBoard can interpose its own consent before launching the
            # URL handler. Tap only the explicit Moomux system alert.
            if any('|Open in “Moomux”?|' in row for row in rows):
                button = next(row for row in rows if "|tap|button|Open|" in row)
                phone.axe("tap", "--agent", "--snapshot-id", capture["snapshotID"],
                          "--ref", button.split("|")[0])
            elif any("|“Moomux” Would Like to Send You Notifications|" in row for row in rows):
                button = next(row for row in rows if "|tap|button|Allow|" in row)
                phone.axe("tap", "--agent", "--snapshot-id", capture["snapshotID"],
                          "--ref", button.split("|")[0])
            if time.monotonic() >= deadline:
                raise AssertionError(f"Expected pairing action {action}: {rows}")
            time.sleep(0.15)

    # In the default cold run, openurl itself starts the terminated process.
    controls = deliver(fresh_url, "Connect")
    assert "Cancel" in controls and not streams(fresh), "Fresh core contacted before consent"
    simctl("io", udid, "screenshot", "--display=primary", str(SCRATCH / "confirm.png"))
    phone.tap("Connect")
    settle_first_launch(udid)  # Close What's New if an update put it up under the consent dialog.
    fresh.watch(1)
    original.watch(0)
    phone.tap(SESSION)
    fresh.expect("session 0 attached", lambda lines: "attach:0" in lines)
    phone.axe("type", "alpha")
    fresh.input("alpha")
    active = streams(fresh)
    assert active == ["watch:open", "attach:0"], active
    inactive = streams(original)

    # An invalid port must not interrupt the selected terminal or route input elsewhere.
    controls = deliver("moomux://connect?host=127.0.0.1&port=70000", "OK")
    assert "Connect" not in controls
    phone.tap("OK")
    phone.axe("type", "bravo")
    fresh.input("alphabravo")
    assert streams(fresh) == active and streams(original) == inactive

    deliver(original_url, "Connect")
    phone.tap("Cancel")
    phone.axe("type", "charlie")
    fresh.input("alphabravocharlie")
    assert streams(fresh) == active and streams(original) == inactive

    # Replaying the currently active address also preserves live streams.
    deliver(fresh_url, "Connect")
    phone.tap("Connect")
    phone.axe("type", "delta")
    fresh.input("alphabravocharliedelta")
    assert streams(fresh) == active and streams(original) == inactive

    deliver(original_url, "Connect")
    phone.tap("Connect")
    original.watch(1)
    fresh.watch(0)
    fresh.expect("old Attach closed", lambda lines: "attach-eof:0" in lines)
    phone.tap(SESSION)
    original.expect("session 0 attached", lambda lines: "attach:0" in lines)
    phone.axe("type", "echo")
    original.input("echo")

    # Re-select the now inactive saved endpoint via a warm link.
    deliver(fresh_url, "Connect")
    phone.tap("Connect")
    fresh.watch(1)
    original.watch(0)
    original.expect("old Attach closed", lambda lines: "attach-eof:0" in lines)
    phone.tap("Choose computer")
    _, chooser = phone.wait_for("Manage Computers…", "Save computer")
    if chooser == "Manage Computers…":
        phone.tap(chooser)
    snapshot, _ = phone.wait_for(f"Link Lab ({address})")
    rows = snapshot["data"]["capture"]["rows"]
    if isinstance(rows, str):
        rows = rows.splitlines()
    matching = [row for row in rows if row.split("|")[2:4] == ["button", f"Link Lab ({address})"]]
    assert len(matching) == 1, matching
    phone.tap("Close")
    deliver(original_url, "Connect")
    phone.tap("Connect")
    original.watch(1)
    fresh.watch(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--warm-only", action="store_true", help="isolate foreground URL delivery")
    mode.add_argument("--scanner-unavailable", action="store_true",
                      help="exercise the simulator camera fallback and manual entry (requires tesseract)")
    args = parser.parse_args()
    udid = args.udid
    scratch = QR_SCRATCH if args.scanner_unavailable else SCRATCH
    scratch.mkdir(parents=True, exist_ok=True)
    active, _ = remembered(udid)
    fixture_address = re.compile(r"(127\.0\.0\.1|::1|\[::1\])(?::([0-9]+))?")
    if active and not fixture_address.fullmatch(active):
        raise SystemExit("Remembered host is not a fixture: use a disposable simulator")
    stop = subprocess.run(["xcrun", "simctl", "terminate", udid, BUNDLE],
                          capture_output=True, text=True)
    if stop.returncode and "found nothing to terminate" not in stop.stderr.lower():
        raise RuntimeError(stop.stderr)
    active, saved = remembered(udid)
    match = fixture_address.fullmatch(active or B)
    if not match:
        raise SystemExit("Remembered host is not a fixture: use a disposable simulator")
    old_host, old_port = match[1].strip("[]"), int(match[2] or 45876)
    host = A if old_host == B else B

    def link(host, port, name):
        query = {"host": host, "name": name}
        if port != 45876:
            query["port"] = port
        return "moomux://connect?" + urlencode(query).replace("+", "%20")

    with fixture(old_host, "original", scratch, port=old_port) as original:
        with new_fixture(host, saved, scratch) as (fresh, port):
            address = endpoint(host, port)
            phone = Phone(udid)
            expected = endpoint(old_host, old_port)
            if args.scanner_unavailable:
                scanner_unavailable(udid, phone, original, expected, fresh, address)
            else:
                if args.warm_only:
                    simctl("launch", udid, BUNDLE)
                    phone.wait_for("Choose computer", "Save computer")
                exercise(udid, phone, original, link(old_host, old_port, old_host),
                         fresh, link(host, port, "Link Lab"), address)
            # WebKit asynchronously flushes localStorage after the UI switches.
            active_after = address if args.scanner_unavailable else expected  # a typed Save connects
            expected_entries = set(saved) | {address, expected}
            deadline = time.monotonic() + 10
            while True:
                restored, entries = remembered(udid)
                if restored == active_after and entries.count(address) == 1 and set(entries) == expected_entries:
                    break
                if time.monotonic() >= deadline:
                    raise AssertionError(f"Expected {active_after} active and {address} once; got {restored}, {entries}")
                time.sleep(0.1)
    if args.scanner_unavailable:
        print("PASS: camera unavailable message visible, manual entry saved, "
              "the typed address connected and the original Watch closed.")
        return
    delivery = "warm" if args.warm_only else "cold"
    print(f"PASS: {delivery} add, warm saved selection, deduplication, and uninterrupted "
          "Watch/Attach/input after rejection, cancellation and replay.")


if __name__ == "__main__":
    main()
