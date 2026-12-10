"""Exercise the saved computer picker on a booted iPhone Simulator.

    python3 tests/iphone_computers.py --udid <simulator-udid>

Requires AXe, Xcode and two free loopback listeners (127.0.0.1 and ::1,
port 45876). The app container should be empty or contain only these hosts.
"""
import argparse
from contextlib import contextmanager
import json
import os
import signal
from pathlib import Path
import subprocess
import sys
import time


SCRATCH = Path(".build/chooser-test")
A, B = "127.0.0.1", "::1"
SESSION = "Compare terminal renderers: needs-input"


class Core:
    def __init__(self, log, process):
        self.log = log
        self.process = process

    def expect(self, event, predicate):
        deadline = time.monotonic() + 10
        while True:
            lines = self.log.read_text().splitlines()
            if self.process.poll() is None and predicate(lines):
                return
            if self.process.poll() is not None or time.monotonic() >= deadline:
                raise AssertionError(f"{self.log}: expected {event}; got {lines}")
            time.sleep(0.05)

    def watch(self, count):
        self.expect(f"{count} live Watches", lambda lines:
                    lines.count("watch:open") - lines.count("watch:closed") == count)

    def input(self, text):
        self.expect(f"exact input {text!r}", lambda lines: b"".join(
            bytes.fromhex(line[6:]) for line in lines if line.startswith("input:")
        ) == text.encode())


@contextmanager
def fixture(host, name, scratch=SCRATCH, port=45876, *, legacy_attach=False, omit_watch_view=None,
            reject_resize=False, drop_capture=False):
    log = scratch / f"{name}.log"
    options = ["--legacy-attach"] if legacy_attach else []
    if omit_watch_view is not None:
        options.extend(["--omit-watch-view", omit_watch_view])
    if reject_resize:
        options.append("--reject-resize")
    if drop_capture:
        options.append("--drop-capture")
    with log.open("w") as output, subprocess.Popen(
        [sys.executable, "-u", Path(__file__).with_name("demo_core.py"),
         "--loopback", "--host", host, "--port", str(port), *options],
        stdout=output, stderr=subprocess.STDOUT
    ) as process:
        try:
            core = Core(log, process)
            core.expect("listener ready", lambda lines: "ready" in lines)
            yield core
        finally:
            if process.poll() is None:
                process.terminate()


_settled = set()


def settle_first_launch(udid):
    """Clear what a fresh simulator puts over the app at its first launch: the system's
    notification prompt (simctl cannot grant that permission). Close What's New if it is up. It
    opens by itself after an update, not on a fresh install, and makes the page behind it inert.
    Returns once the app's own controls have been reachable for a while, with neither one up."""
    deadline = time.monotonic() + 60
    ready_since = None
    while time.monotonic() < deadline:
        tree = subprocess.run(["axe", "describe-ui", "--agent", "--web", "--udid", udid],
                              capture_output=True, text=True).stdout
        if "Don’t Allow" in tree:
            ready_since = None
            subprocess.run(["axe", "tap", "--label", "Allow", "--udid", udid], capture_output=True)  # a miss is retried by the caller
        elif "|Done|" in tree:  # the What’s New sheet, in the page
            ready_since = None
            # Its Done button sits below the visible screen on this device, so drag the sheet down.
            _, width, height, _ = json.loads(tree)["data"]["capture"]["screen"]
            subprocess.run(["axe", "swipe", "--start-x", str(width // 2), "--start-y", str(round(height * 0.6)),
                            "--end-x", str(width // 2), "--end-y", str(round(height * 0.99)),
                            "--duration", "0.3", "--udid", udid], check=True, capture_output=True)
        elif "|Tailnet hostname|" in tree or "|Choose computer|" in tree or "|Preserve scrollback" in tree:
            ready_since = ready_since or time.monotonic()
            if time.monotonic() - ready_since >= 5:
                return
        time.sleep(0.5)


def launch(udid):
    subprocess.run(["xcrun", "simctl", "launch", "--terminate-running-process",
                    udid, "app.moomux.Moomux"], check=True)
    # Only the first launch of a simulator shows the notification prompt.
    if udid not in _settled:
        _settled.add(udid)
        settle_first_launch(udid)


class Phone:
    def __init__(self, udid):
        self.udid = udid

    def axe(self, *args):
        # AXe's HID broker sometimes stops answering, and it keeps the output pipe open after a
        # kill. Run AXe in its own process group, kill the group on a timeout, restart the broker
        # and repeat the command once.
        command = ["axe", *args, "--udid", self.udid]
        for attempt in (1, 2):
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                       start_new_session=True)
            try:
                out, err = process.communicate(timeout=30)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.communicate()
                subprocess.run(["pkill", "-f", "axe hid-broker"])
                if attempt == 2:
                    raise
                time.sleep(1)
                continue
            if process.returncode:
                print(f"axe {args[0]} failed: {(out + err).strip()[-400:]}", file=sys.stderr)
                raise subprocess.CalledProcessError(process.returncode, command, out, err)
            return out

    def tree(self):
        for _ in range(3):
            raw = self.axe("describe-ui", "--agent", "--web")
            # The system's notification prompt can come up at any point of a fresh run: the first
            # time the app asks. It covers the app, so allow it and look again.
            if "Don’t Allow" not in raw:
                break
            subprocess.run(["axe", "tap", "--label", "Allow", "--udid", self.udid], capture_output=True)  # a miss is retried by the caller
            time.sleep(0.5)
        return json.loads(raw)

    @staticmethod
    def controls(snapshot):
        rows = snapshot["data"]["capture"]["rows"]
        if isinstance(rows, str):
            rows = rows.splitlines()
        refs = {}
        for row in rows:
            fields = row.split("|")
            if len(fields) >= 4 and fields[0].startswith("w"):
                refs[fields[3]] = fields[0]
        return refs

    def wait_for(self, *labels):
        deadline = time.monotonic() + 15
        while True:
            try:
                snapshot = self.tree()
            except subprocess.CalledProcessError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.15)
                continue
            refs = self.controls(snapshot)
            for label in labels:
                if label in refs:
                    return snapshot, label
            if time.monotonic() >= deadline:
                shot = Path(".build/iphone-failure.png")
                shot.parent.mkdir(exist_ok=True)
                subprocess.run(["xcrun", "simctl", "io", self.udid, "screenshot", "--display=primary", shot],
                               capture_output=True)
                raise AssertionError(f"Expected {labels}; available web controls: {list(refs)} (screen: {shot})")
            time.sleep(0.15)

    def drag_sheet_down(self, snapshot):
        """Close a sheet by dragging its title down. On the iPhone Duo the status capsule covers a
        sheet's Done button, so AXe cannot reach it."""
        _, width, height, _ = snapshot["data"]["capture"]["screen"]
        self.axe("swipe", "--start-x", str(width // 2), "--start-y", str(round(height * 0.11)),
                 "--end-x", str(width // 2), "--end-y", str(round(height * 0.97)), "--duration", "0.3")

    def set_ghostty(self, on):
        """Turn Settings > Use Ghostty on or off from the session list. It applies to the next
        attach, and the setting is kept in the app, so a fresh simulator starts with xterm.js."""
        self.tap("List options")
        self.tap("Settings…")
        for _ in range(6):
            snapshot, _ = self.wait_for("Done")
            rows = [r for r in snapshot["data"]["capture"]["rows"] if "|Use Ghostty|" in r]
            if rows:
                if rows[0].split("|")[-1] != ("1" if on else "0"):
                    self.tap("Use Ghostty")
                break
            _, width, height, _ = snapshot["data"]["capture"]["screen"]
            self.axe("swipe", "--start-x", str(width // 2), "--start-y", str(round(height * 0.8)),
                     "--end-x", str(width // 2), "--end-y", str(round(height * 0.3)), "--duration", "0.4")
            time.sleep(0.5)
        else:
            raise AssertionError("Settings has no Use Ghostty switch")
        self.drag_sheet_down(self.tree())

    def tap(self, label):
        snapshot, _ = self.wait_for(label)
        data = snapshot["data"]
        snapshot_id = data["capture"].get("snapshotID") or data["snapshotID"]
        self.axe("tap", "--agent", "--snapshot-id", snapshot_id, "--ref", self.controls(snapshot)[label])


def launch_fixture(phone, core, address):
    launch(phone.udid)
    snapshot, startup = phone.wait_for("Tailnet hostname", SESSION)
    if startup == "Tailnet hostname":
        if address not in phone.controls(snapshot):
            phone.tap("Tailnet hostname")
            phone.axe("type", address)
            phone.tap("Save computer")
        else:
            phone.tap(address)
    core.watch(1)


def exercise(udid, first, second):
    phone = Phone(udid)
    axe, controls, tap, wait_for = phone.axe, phone.controls, phone.tap, phone.wait_for

    def save(host):
        tap("Tailnet hostname")
        axe("type", host)
        tap("Save computer")

    def attach(core, text):
        tap(SESSION)
        core.expect("one Attach for shared ID 0", lambda lines: lines.count("attach:0") == 1)
        axe("type", text)
        core.input(text)

    # Both fixtures deliberately advertise session 0.
    # A fresh iPhone opens the chooser automatically; on subsequent runs the
    # last fixture is selected. Wait for the app's webview in either case.
    _, initial = wait_for("Tailnet hostname", "Choose computer")
    if initial == "Choose computer":
        tap(initial)
    snapshot, _ = wait_for("Tailnet hostname")
    if A in controls(snapshot):
        tap(A)
    else:
        save(A)
    first.watch(1)
    second.watch(0)
    attach(first, "alpha")
    # The terminal screen hides the computer button, and going back closes the Attach. Details,
    # from the terminal's More menu, keeps the Attach open and has the button.
    tap("More")
    tap("Details")
    tap("Choose computer")
    first.expect("Attach still live in picker", lambda lines: "attach-eof:0" not in lines)
    first.watch(1)
    snapshot, _ = wait_for("Tailnet hostname")
    if B not in controls(snapshot):
        save(B)
        snapshot, _ = wait_for(B)
    names = set(controls(snapshot))
    if not {A, B, "Tailnet hostname"} <= names:
        raise AssertionError(f"Saved computer picker missing accessibility labels: {names}")
    (SCRATCH / "picker.json").write_text(json.dumps(snapshot, indent=2))
    subprocess.run(["xcrun", "simctl", "io", udid, "screenshot", "--display=primary",
                    SCRATCH / "picker.png"], check=True)
    tap(B)
    first.expect("Attach EOF", lambda lines: "attach-eof:0" in lines)
    first.watch(0)
    second.watch(1)
    attach(second, "bravo")
    first.input("alpha")
    first.watch(0)
    old_log = first.log.read_text()
    previous_watches = second.log.read_text().splitlines().count("watch:open")
    launch(udid)
    second.expect("a fresh Watch after relaunch", lambda lines:
                  lines.count("watch:open") == previous_watches + 1)
    second.watch(1)
    wait_for("Compare terminal renderers: needs-input")
    events = second.log.read_text().splitlines()
    if "attach-eof:0" not in events or [e for e in events if e.startswith("attach:")] != ["attach:0"]:
        raise AssertionError(f"Expected the previous Attach to close and stay closed: {events}")
    if first.log.read_text() != old_log:
        raise AssertionError("The inactive core received traffic during relaunch")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with fixture(A, "ipv4") as first, fixture(B, "ipv6") as second:
        launch(args.udid)
        exercise(args.udid, first, second)
    print("PASS: saved switch closed the old Watch and Attach; "
          "session 0 received alpha on IPv4 and bravo on IPv6. "
          "Relaunch restored only the IPv6 Watch.")


if __name__ == "__main__":
    main()
