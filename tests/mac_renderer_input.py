"""Byte-level paste regression for a dual-renderer Mac WebDriver debug build.

Run from the repository root, with the executable and its Ghostty dylib in
--build-dir. Only a private Unix Attach stream is used (no shell or tmux).
"""
import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.request import Request, urlopen

from mac_smoke import wait
from demo_core import line, SESSIONS, VIEWS

pastes = {"paste-lf":"alpha\nβeta\n猫", "paste-mixed":"alpha\nβeta\r\n猫",
          "paste-blank":"a\r\rb\n\nc", "paste-windows":"a\r\n\r\nb"}  # No trailing newline.


class Core:
    def __init__(self, sock):
        self.sock = sock
        self.loop = asyncio.new_event_loop()
        self.data = bytearray()
        self.writer = None
        self.bracketed = False

    async def serve(self, reader, writer):
        try:
            request = json.loads(await reader.readline())
            method = request["method"]
            if method == "Watch":
                writer.write(line({"sessions":SESSIONS[:1], "views":{"0":VIEWS["0"]}}))
                await reader.read()
            elif method in ("Attach", "AttachExisting"):
                assert self.writer is None
                writer.write(line({"result":{"ok":True,"attach":"test"}}))
                writer.write(b"\x1b[?2004" + (b"h" if self.bracketed else b"l") + b"Ready")
                self.writer = writer
                while chunk := await reader.read(16384):
                    self.data.extend(chunk)
                self.writer = None
            else:
                reply = {"Capture":{"screens":{"0":"Ready"}}, "Config":{"cfg":{}}}.get(method,{})
                writer.write(line({"result":reply}))
            await writer.drain()
        except (ConnectionError,json.JSONDecodeError):
            pass
        finally:
            writer.close()

    def run(self):
        self.loop.run_until_complete(asyncio.start_unix_server(self.serve,self.sock))
        self.loop.run_forever()

    def checkpoint(self):
        # A serialized parser response bounds each byte slice. Allow async
        # input IPC to settle before the query; also check for late bytes.
        time.sleep(.25)
        self.loop.call_soon_threadsafe(self.writer.write,b"\x1b[5n")
        wait("renderer DSR response",lambda: bytes(self.data).endswith(b"\x1b[0n"))
        time.sleep(.12)
        assert bytes(self.data).endswith(b"\x1b[0n")
        chunk = bytes(self.data)
        self.data.clear()
        return chunk[:-4]


def exercise(home, core, build, probe_library):
    renderer = "native"
    with socket.socket() as probe:
        probe.bind(("127.0.0.1",0))
        port = probe.getsockname()[1]
    env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home), MM_INPUT_HOME=str(home),
               MOOMUX_SOCKET=core.sock, MOOMUX_STREAM_LOCAL="1", TAURI_WEBDRIVER_PORT=str(port),
               DYLD_INSERT_LIBRARIES=str(probe_library), DYLD_LIBRARY_PATH=str(build))
    def driver(method,path,payload=None):
        req = Request(f"http://127.0.0.1:{port}{path}", None if payload is None else json.dumps(payload).encode(),
                      {"Content-Type":"application/json"},method=method)
        with urlopen(req,timeout=5) as response:
            return json.load(response)["value"]
    app = subprocess.Popen([build/"moomux-tauri"],env=env)
    mismatches = []
    try:
        wait("driver",lambda:driver("GET","/status")["ready"])
        sid = driver("POST","/session",{"capabilities":{"alwaysMatch":{"wdio:tauriServiceOptions":{"windowLabel":"main"}}}})["sessionId"]
        def js(script):
            return driver("POST",f"/session/{sid}/execute/sync",{"script":script,"args":[]})
        wait("fixture session",lambda:js("return !!document.querySelector('.row')"))
        js(f"document.querySelector('#renderer').value='{renderer}'; document.querySelector('.row').click()")
        wait("attach",lambda:core.writer)
        assert core.checkpoint() == b""
        for sequence,op in enumerate(["type","mark","revise","commit","cancel-mark","cancel",*pastes,"finish"],1):
            paste = pastes.get(op,"")
            ack = home/"ack.json"
            ack.unlink(missing_ok=True)
            (home/"step.json").write_text(json.dumps(dict(renderer=renderer,sequence=sequence,op=op,text=paste)))
            os.kill(app.pid,signal.SIGUSR2)
            wait("input acknowledgement",ack.exists)
            reply = json.loads(ack.read_text())
            assert reply["sequence"] == sequence and not reply["error"],reply
            assert Path(reply["library"]).resolve() == (build/"libMoomuxGhostty.dylib").resolve(),reply
            data = core.checkpoint()
            expected = {"type":b"a", "commit":"漢字".encode()}.get(op,b"")
            if op in pastes:
                expected = (b"\x1b[200~" + paste.encode() + b"\x1b[201~" if core.bracketed
                            else paste.replace("\r\n","\r").replace("\n","\r").encode())
            record = dict(bracketed=core.bracketed,op=op,received_hex=data.hex(),expected_hex=expected.hex(),
                          library=os.path.relpath(reply["library"]))
            if data != expected:
                mismatches.append(record)
            print(json.dumps(record,ensure_ascii=False),flush=True)
        js("document.querySelector('#detach').click()")
        wait("detach",lambda:core.writer is None)
        assert not core.data
        return mismatches
    finally:
        app.terminate()
        app.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-dir", required=True, type=Path)
    build = parser.parse_args().build_dir.resolve()
    with tempfile.TemporaryDirectory(prefix="mm-input-",dir="/tmp") as tmp:
        home = Path(tmp)
        probe_library = home/"input.dylib"
        subprocess.run(["clang","-dynamiclib","-fobjc-arc","-framework","AppKit",
                        Path(__file__).with_suffix(".m"),"-o",probe_library],check=True)
        core = Core(str(home/"core.sock"))
        threading.Thread(target=core.run,daemon=True).start()
        wait("private socket",lambda:Path(core.sock).is_socket())
        errors = []
        for core.bracketed in [False,True]:
            errors.extend(exercise(home,core,build,probe_library))
        if errors:
            sys.exit(f"{len(errors)} exact-byte mismatches: {errors}")
