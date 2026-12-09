"""Check the Mac app's real streamed attach against two disposable echo sessions."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
from urllib.request import Request, urlopen

from mac_smoke import dismiss_whats_new, reset_window_frame, wait
from reconnect_proxy import ReconnectProxy


def exercise(binary):
    parent = Path(".build/mac-reconnect-check")
    parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=parent) as tmp, ExitStack() as stack:
        root = Path(os.path.relpath(tmp))
        # Relative paths keep the fixture within sockaddr_un's path limit.
        core_socket = root / "core.sock"
        front = root / "front.sock"
        trace = root / "trace"
        log = stack.enter_context(trace.open("w"))
        core = subprocess.Popen([sys.executable, "tests/demo_core.py", core_socket], stdout=log)
        stack.callback(core.wait)
        stack.callback(core.terminate)
        wait("echo core startup", core_socket.exists)
        proxy = stack.enter_context(ReconnectProxy(front, core_socket))
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        env = dict(os.environ, HOME=str(root.resolve()), CFFIXED_USER_HOME=str(root.resolve()),
                   MOOMUX_SOCKET=str(front), MOOMUX_STREAM_LOCAL="1", TAURI_WEBDRIVER_PORT=str(port))
        reset_window_frame()
        app = subprocess.Popen([binary], env=env)
        stack.callback(app.wait)
        stack.callback(app.terminate)

        def driver(method, path, payload=None):
            data = None if payload is None else json.dumps(payload).encode()
            req = Request(f"http://127.0.0.1:{port}{path}", data,
                          {"Content-Type": "application/json"}, method=method)
            with urlopen(req, timeout=5) as response:
                return json.load(response)["value"]

        wait("driver startup", lambda: driver("GET", "/status")["ready"])
        session = driver("POST", "/session", {"capabilities": {"alwaysMatch": {
            "wdio:tauriServiceOptions": {"windowLabel": "main"}}}})

        def js(script):
            return driver("POST", f"/session/{session['sessionId']}/execute/sync", {"script": script, "args": []})

        def paste(text):
            js(f"""const data = new DataTransfer(); data.setData('text/plain', {json.dumps(text)});
                document.querySelector('.xterm-helper-textarea').dispatchEvent(
                new ClipboardEvent('paste', {{bubbles:true, clipboardData:data}}));""")

        def inputs():
            return b"".join(bytes.fromhex(line[6:]) for line in trace.read_text().splitlines()
                            if line.startswith("input:"))

        wait("app page", lambda: js("localStorage.setItem('xtermWebgl', 'false'); return true"))  # DOM rows, so the script can read terminal text
        dismiss_whats_new(js)
        wait("live rows", lambda: js("return document.querySelectorAll('.row').length === 4"))
        js("document.querySelectorAll('.row')[1].click()")
        wait("first stream", lambda: "attach:1" in trace.read_text())
        paste("before")
        wait("first input", lambda: inputs() == b"before")
        proxy.interrupt(hold_reconnect=True)
        wait("replacement socket awaiting ACK", lambda: proxy.methods.count("AttachExisting") == 2)
        paste("offline")
        proxy.resume_attach()
        # A prompt from the replacement socket proves the app has received its ACK.
        wait("replacement stream", lambda: js(
            "return document.querySelector('#terminal').textContent.split('Disposable echo pane').length === 3"))
        paste("after")
        wait("fresh input", lambda: inputs().endswith(b"after"))
        assert [line for line in trace.read_text().splitlines() if line.startswith("attach:")] == ["attach:1", "attach:1"]
        assert js("return document.querySelector('#title').textContent") == "Preserve scrollback on switch"
        assert inputs() == b"beforeafter", inputs()
        print("PASS: both streams attached session 1; only 'before' and 'after' reached the core")


if __name__ == "__main__":
    exercise(os.environ.get("MAC_SMOKE_BINARY", "target/debug/moomux-tauri"))
