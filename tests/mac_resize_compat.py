"""Run the streamed Mac host against deterministic resize/liveness replies; no tmux."""
from collections import defaultdict
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import socketserver
import subprocess
import tempfile
import threading
from urllib.request import Request, urlopen

from mac_smoke import dismiss_whats_new, reset_window_frame, wait


def exercise():
    out = Path(os.getenv("RESIZE_TEST_OUT", ".build/apple-parallel/resize-compat"))
    out.mkdir(parents=True, exist_ok=True)
    cases = ["token", "no-token", "refused", "watch-park", "race", "legacy"]
    parked, streams = set(), defaultdict(list)
    events = []
    with ExitStack() as stack:
        trace = stack.enter_context((out / "calls.jsonl").open("w", buffering=1))
        lock = threading.Lock()

        def record(id, event, **data):
            with lock:
                events.append((id, event))
                print(json.dumps(dict(id=id, event=event, **data)), file=trace)

        def sequence(id):
            with lock:
                return [event for target, event in events if target == id]

        def publish():
            server.watch.sendall(line({
                "sessions": [dict(id=id, name=id, project="Fixture") for id in cases],
                "views": {id: {"state": "parked" if id in parked else "working"} for id in cases},
            }))

        def line(value):
            return (json.dumps(value) + "\n").encode()

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                req = json.loads(self.rfile.readline())
                method, args = req["method"], req.get("args", {})
                if method == "Watch":
                    server.watch = self.request
                    publish()
                    self.rfile.read()
                    return
                if method == "Config":
                    result = {"cfg": {}}
                elif method == "Themes":
                    result = {"themes": []}
                elif method in ("WorktreeStatus", "ChangeSummary", "GhosttyConfig"):
                    result = {}  # The detail pane reads these when a row is selected.
                elif method == "Capture":
                    id, = args["ids"]
                    live = id not in parked
                    record(id, method, live=live)
                    result = {"screens": {id: ""} if live else {}}
                elif method == "ResizeAttach":
                    id = args["attach"]
                    record(id, method, **args)
                    if id == "refused":
                        self.wfile.write(line({"err": "ResizeAttach unsupported"}))
                        return
                    result = {"ok": True}
                elif method in ("Attach", "AttachExisting"):
                    id = args["id"]
                    if id == "race" and streams[id]:
                        parked.add(id)  # No Watch tick before the replacement.
                    record(id, method, parked=id in parked, **{k: args[k] for k in ("cols", "rows")})
                    if id == "legacy" and method == "AttachExisting":
                        self.wfile.write(line({"err": 'unknown method "AttachExisting"'}))
                        return
                    if id in parked:
                        self.wfile.write(line({"err": "test core refuses to revive"}))
                        return
                    stream = len(streams[id]) + 1
                    streams[id].append((args["cols"], args["rows"]))
                    result = {"ok": True}
                    if id in ("token", "refused"):
                        result["attach"] = id
                    self.wfile.write(line({"result": result}) + f"STREAM{stream}\r\n".encode())
                    while data := self.request.recv(4096):
                        record(id, "input", stream=stream, hex=data.hex())
                    record(id, "eof", stream=stream)
                    return
                else:
                    raise AssertionError(req)
                self.wfile.write(line({"result": result}))

        root = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=out)))
        address = os.path.relpath(root / "core.sock")
        server = socketserver.ThreadingUnixStreamServer(address, Handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        stack.callback(server.server_close)
        stack.callback(server.shutdown)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        env = dict(os.environ, HOME=str(root.resolve()), CFFIXED_USER_HOME=str(root.resolve()),
                   TAURI_WEBDRIVER_PORT=str(port), MOOMUX_STREAM_LOCAL="1", MOOMUX_SOCKET=address)
        reset_window_frame()
        app = subprocess.Popen([os.getenv("MAC_SMOKE_BINARY", "target/debug/moomux-tauri")], env=env)
        stack.callback(app.wait, 8)
        stack.callback(app.terminate)

        def command(method, path, payload=None):
            request = Request(f"http://127.0.0.1:{port}{path}", None if payload is None else line(payload),
                              {"Content-Type": "application/json"}, method=method)
            with urlopen(request, timeout=5) as response:
                return json.load(response)["value"]

        wait("driver", lambda: command("GET", "/status")["ready"])
        session = command("POST", "/session", {"capabilities": {"alwaysMatch": {
            "wdio:tauriServiceOptions": {"windowLabel": "main"}}}})

        def js(script):
            return command("POST", "/session/" + session["sessionId"] + "/execute/sync",
                           {"script": script, "args": []})

        # DOM rows, so the script can read terminal text. The page may still be loading.
        wait("app page", lambda: js("localStorage.setItem('xtermWebgl', 'false'); return true"))
        dismiss_whats_new(js)
        for id in cases:
            row = f'.row[aria-label="{id}: working"]'
            wait(row, lambda: js(f"return !!document.querySelector('{row}')"))
            js(f"document.querySelector('{row}').click()")
            wait("first frame", lambda: js("return document.querySelector('#terminal').innerText.includes('STREAM1')"))
            if id == "watch-park":
                parked.add(id)
                publish()
                wait("Watch disarmed pane", lambda: js("return document.querySelector('#terminal').hidden"))
                wait("Watch closed stream", lambda: "eof" in sequence(id))
                js("document.querySelector('.row[aria-label=\"watch-park: parked\"]').click()")
            else:
                js("document.querySelector('.terminal-surface').style.right = '110px'")
                if id == "race":
                    wait("replacement refused", lambda: sequence(id).count("AttachExisting") == 2)
                    js("document.querySelector('#detach').click()")
                else:
                    if id == "token":
                        wait("in-place resize", lambda: "ResizeAttach" in sequence(id))
                    else:
                        wait("replacement frame", lambda: js(
                            "return document.querySelector('#terminal').innerText.includes('STREAM2')"))
                        assert streams[id][1][0] < streams[id][0][0]
                    js("""const d = new DataTransfer(); d.setData('text/plain','Y');
                       document.querySelector('.xterm-helper-textarea').dispatchEvent(
                       new ClipboardEvent('paste',{bubbles:true,clipboardData:d}))""")
                    wait("post-resize input", lambda: "input" in sequence(id))
                    js("document.querySelector('#detach').click()")
            wait("old streams closed", lambda: sequence(id).count("eof") == len(streams[id]))
            expected = ["AttachExisting"]
            if id == "legacy":
                expected += ["Capture", "Attach"]
            if id in ("token", "refused"):
                expected.append("ResizeAttach")
            if id in ("legacy", "refused", "race", "no-token"):
                expected.append("AttachExisting")
            if id == "legacy":
                expected += ["Capture", "Attach"]
            if id in ("token", "legacy", "refused", "no-token"):
                expected.append("input")
            assert [e for e in sequence(id) if e != "eof"] == expected, (id, sequence(id))
        # Recheck after all cases, so a delayed retry on a previous row is visible.
        records = [json.loads(s) for s in (out / "calls.jsonl").read_text().splitlines()]
        assert [(r["id"], r["stream"], r["hex"]) for r in records if r["event"] == "input"] == [
            ("token", 1, "59"), ("no-token", 2, "59"), ("refused", 2, "59"), ("legacy", 2, "59")]
        for r in records:
            if r["event"] == "ResizeAttach":
                cols, rows = streams[r["id"]][0]
                assert 0 < r["cols"] < cols and r["rows"] == rows
        assert [r["id"] for r in records if r.get("parked")] == ["race"]
        print("PASS: safe resize/replacement, Watch disarm, parked refusal and legacy Capture-then-Attach fallback")


if __name__ == "__main__":
    exercise()
