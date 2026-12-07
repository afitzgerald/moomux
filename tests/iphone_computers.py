"""Exercise the saved computer picker on a booted iPhone Simulator.

    python3 tests/iphone_computers.py --udid <simulator-udid>

Requires AXe, Xcode and two free loopback listeners (127.0.0.1 and ::1,
port 45876). The app container should be empty or contain only these hosts.
"""
import argparse
from contextlib import contextmanager
import json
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


def launch(udid):
    subprocess.run(["xcrun", "simctl", "launch", "--terminate-running-process",
                    udid, "app.moomux.Moomux"], check=True)


class Phone:
    def __init__(self, udid):
        self.udid = udid

    def axe(self, *args):
        return subprocess.check_output(["axe", *args, "--udid", self.udid], text=True, timeout=30)

    def tree(self):
        return json.loads(self.axe("describe-ui", "--agent", "--web"))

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
                raise AssertionError(f"Expected {labels}; available web controls: {list(refs)}")
            time.sleep(0.15)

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
    _, initial = wait_for("Save computer", "Choose computer")
    if initial == "Choose computer":
        tap(initial)
    snapshot, _ = wait_for("Save computer")
    if A in controls(snapshot):
        tap(A)
    else:
        save(A)
    first.watch(1)
    second.watch(0)
    attach(first, "alpha")
    tap("Choose computer")
    first.expect("Attach still live in picker", lambda lines: "attach-eof:0" not in lines)
    first.watch(1)
    snapshot, _ = wait_for("Save computer")
    if B not in controls(snapshot):
        save(B)
        snapshot, _ = wait_for(B)
    names = set(controls(snapshot))
    if not {A, B, "Save computer"} <= names:
        raise AssertionError(f"Saved computer picker missing accessibility labels: {names}")
    (SCRATCH / "picker.json").write_text(json.dumps(snapshot, indent=2))
    subprocess.run(["xcrun", "simctl", "io", udid, "screenshot",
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
