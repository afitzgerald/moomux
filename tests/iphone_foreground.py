"""Park a real, isolated core session while Settings is foreground on iPhone.

    tests/iphone_fresh.sh <udid>
    python3 tests/iphone_foreground.py --udid <fresh-disposable-simulator>

The parked session's details are recognised by their Resume button. The header's Actions… button
sits under the iPhone Duo's status capsule, where AXe cannot see it.
"""
import argparse
import asyncio
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import time

from iphone_computers import Phone, settle_first_launch
from iphone_pairing import BUNDLE, remembered, simctl
from real_core import real_core, tmux


SCRATCH = Path(".build/iphone-foreground")


def trace(event, **details):
    with (SCRATCH / "transport.jsonl").open("a") as out:
        print(json.dumps(dict(time_ns=time.monotonic_ns(), event=event, **details)), file=out)


def exercise(udid, port, sock, server, methods, data, launches):
    phone = Phone(udid)
    target = f"127.0.0.1:{port}"
    if any(remembered(udid)):
        raise ValueError("Use a fresh disposable simulator with no remembered computers")
    pid = int(simctl("launch", udid, BUNDLE).split(":")[-1])
    settle_first_launch(udid)
    def record(stage):
        trace(stage)
        with (SCRATCH / "stages.jsonl").open("a") as out:
            print(json.dumps(dict(stage=stage, methods=list(methods), stream_hex=bytes(data).hex(),
                                  launches=launches.read_text().splitlines(),
                                  tmux=tmux(server, "list-sessions", "-F", "#{session_name}",
                                            capture_output=True, text=True).stdout.splitlines())), file=out)

    def wait_for_settings(settings_pid):
        deadline = time.monotonic() + 30
        while True:
            try:
                capture = json.loads(phone.axe("describe-ui", "--agent"))["data"]["capture"]
                if capture["pid"] == settings_pid:
                    return
                last = f"frontmost PID {capture['pid']}"
            except subprocess.CalledProcessError as error:
                last = error.output
            if time.monotonic() >= deadline:
                raise AssertionError(f"Expected foreground Settings PID {settings_pid}: {last}")
            time.sleep(0.2)
    try:
        phone.tap("Tailnet hostname")
        phone.axe("type", target)
        phone.tap("Save computer")
        deadline = time.monotonic() + 15
        while True:
            labels = phone.controls(phone.tree())
            live = next((s for s in labels if s.startswith("Terminal trial: ") and "parked" not in s), None)
            if live:
                break
            if time.monotonic() >= deadline:
                raise AssertionError(labels)
        phone.tap(live)
        phone.wait_for("Terminal input")
        attachments = [m for m in methods if m in ("AttachExisting", "Attach")]
        assert attachments in (["AttachExisting"], ["AttachExisting", "Attach"]), methods
        phone.tap("Terminal input")
        initial = bytes(data)  # xterm answers tmux's device and colour queries on attach.
        phone.axe("type", "before")
        deadline = time.monotonic() + 5
        while b"before" not in tmux(server, "capture-pane", "-p", "-t", "trial", capture_output=True).stdout:
            if time.monotonic() >= deadline:
                raise AssertionError(f"Marker not echoed; Attach bytes {bytes(data)!r}")
            time.sleep(0.05)
        assert bytes(data) == initial + b"before", bytes(data)
        record("input confirmed")

        settings_pid = int(simctl("launch", "--terminate-running-process", udid, "com.apple.Preferences").split(":")[-1])
        assert settings_pid != pid
        wait_for_settings(settings_pid)
        with socket.socket(socket.AF_UNIX) as control:
            record("Settings foreground, before KillTmux")
            control.settimeout(5)
            control.connect(sock)
            control.sendall(b'{"method":"KillTmux","args":{"id":"trial:echo"}}\n')
            response = json.loads(control.makefile("rb").readline())
            assert "result" in response and not response.get("err"), response
        assert "trial" not in tmux(server, "list-sessions", "-F", "#{session_name}", capture_output=True, text=True).stdout.splitlines()
        wait_for_settings(settings_pid)
        record("parked, Settings still foreground")
        assert int(simctl("launch", udid, BUNDLE).split(":")[-1]) == pid
        # The app returns to the session list or the parked session's details, depending on the route
        # its history took when the terminal closed. Neither may show a terminal.
        snapshot, _ = phone.wait_for("Resume session", "Terminal trial: parked")
        record("preview foreground")
        assert "Terminal input" not in phone.controls(snapshot)
        assert "Attach terminal" not in phone.controls(snapshot)
        phone.axe("key", "27")  # Hardware X, without tapping/refocusing a terminal.
        if "‹ Sessions" in phone.controls(phone.tree()):
            phone.tap("‹ Sessions")
        phone.tap("Terminal trial: parked")
        returned, _ = phone.wait_for("Resume session")
        record("parked row selected")
        assert not {"Terminal input", "Attach terminal"}.intersection(phone.controls(returned))
        assert [m for m in methods if m in ("AttachExisting", "Attach")] == attachments, methods
        assert not {"EnsureTmux", "CreateSession"}.intersection(methods), methods
        assert bytes(data) == initial + b"before" and not launches.read_text()
        assert tmux(server, "list-sessions", "-F", "#{session_name}", capture_output=True, text=True).stdout.splitlines() == ["sentinel"]
        evidence = dict(input_after_handshake=bytes(data[len(initial):]).hex(), methods=list(methods), agent_launches=[],
                        app_pid=pid, settings_pid=settings_pid, returned=phone.controls(returned))
        (SCRATCH / "native.json").write_text(json.dumps(evidence, indent=2) + "\n")
        print("PASS: parked from Settings; original process returned, one Attach, exact input b'before', no revive")
    finally:
        simctl("terminate", udid, BUNDLE)


async def run(udid, directory):
    sock = str(Path(directory) / "core.sock")
    methods, data = [], bytearray()
    with real_core(directory, sock, agent_log="agents") as server:
        async def forward(client, front):
            back = None
            pumps = []
            try:
                first = await client.readline()
                if not first:
                    return
                method = json.loads(first)["method"]
                trace("request", method=method)
                methods.append(method)
                reader, back = await asyncio.open_unix_connection(sock, limit=16 * 1024 * 1024)
                back.write(first)
                await back.drain()

                async def pump(source, dest, record=False):
                    while chunk := await source.read(65536):
                        if record:
                            data.extend(chunk)
                        dest.write(chunk)
                        await dest.drain()
                    dest.write_eof()
                async def replies():
                    if method not in ("Watch", "Capture"):
                        return await pump(reader, front)
                    while line := await reader.readline():
                        frame = json.loads(line)
                        if method == "Watch":
                            view = (frame.get("views") or {}).get("trial:echo") or {}
                            trace("watch", state=view.get("state"))
                        else:
                            screens = (frame.get("result") or {}).get("screens") or {}
                            trace("capture", live="trial:echo" in screens, error=frame.get("err"))
                        front.write(line)
                        await front.drain()
                    front.write_eof()
                pumps = [asyncio.create_task(pump(client, back, method in ("Attach", "AttachExisting"))),
                         asyncio.create_task(replies())]
                await asyncio.gather(*pumps)
            except (OSError, asyncio.CancelledError):
                pass
            finally:
                for task in pumps:
                    task.cancel()
                front.close()
                if back:
                    back.close()
        async with await asyncio.start_server(forward, "127.0.0.1", 0) as listener:
            port = listener.sockets[0].getsockname()[1]
            await asyncio.to_thread(exercise, udid, port, sock, server, methods, data, Path(directory) / "agents")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    SCRATCH.mkdir(exist_ok=True, parents=True)
    # Short path for the Darwin Unix socket limit, as in the Mac real-core fixture.
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="mmx-ios-") as directory:
        asyncio.run(run(args.udid, directory))
