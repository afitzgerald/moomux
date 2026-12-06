"""tests/demo_core.py on a free loopback port, with a switch for session 1's state.

    python3 -u waiting_core.py <trigger file> [unix socket]

Write a state (needs-input or working) to the trigger file to set session 1 to it. The core
prints "state:1:<state>" when it does. A file works on Windows, which has no SIGUSR1.

With a socket path, the core serves it instead of TCP, as a local core does (Ubuntu check I).
Session 0 then names the tmux session "check-i", and ResolveFile answers a real file in the
trigger file's folder.

Session 0's terminal shows check E's links, ReadFile answers check E's files, an Enter copies
F_COPY over OSC 52 (check F), and session 0's pull request is a GitHub link (check H).
"""
import asyncio
import base64
import os
from pathlib import Path
import sys
import threading
import time

from devcheck import E_BIG, E_IMAGE, E_LINES, E_PNG, E_TEXT, E_TEXT_BODY, F_COPY, H_PR
import demo_core  # devcheck puts tests/ on the import path.

TRIGGER = Path(sys.argv[1])
SOCKET = sys.argv[2] if len(sys.argv) > 2 else None
BIG = TRIGGER.parent / "check-e-big.bin"
FILES = {E_TEXT: E_TEXT_BODY.encode(), E_IMAGE: E_PNG}

os.environ["MOOMUX_DEMO_LINES"] = "\r\n".join(E_LINES)
os.environ["MOOMUX_DEMO_CLIPBOARD"] = F_COPY
demo_core.SESSIONS[0]["pr"] = H_PR
if SOCKET:
    demo_core.SESSIONS[0]["tmux_session"] = "check-i"
    BIG.write_bytes(b"\0" * 16)
core_reply = demo_core.git_reply


def git_reply(method, args):
    path = args.get("path")
    if method == "ReadFile" and path in FILES:
        return {"result": {"ok": True, "path": path, "data": base64.b64encode(FILES[path]).decode()}}
    if method == "ReadFile" and path == E_BIG:
        return {"result": {"ok": True, "path": path, "truncated": True}}
    if method == "ResolveFile" and SOCKET and path == E_BIG:
        return {"result": {"path": str(BIG)}}
    return core_reply(method, args)


demo_core.git_reply = git_reply


def poll():
    while True:
        if TRIGGER.exists():
            state = TRIGGER.read_text().strip()
            TRIGGER.unlink()
            demo_core.VIEWS["1"]["state"] = state
            print(f"state:1:{state}", flush=True)
        time.sleep(0.2)


threading.Thread(target=poll, daemon=True).start()
if SOCKET:
    print("ready", flush=True)
asyncio.run(demo_core.main(SOCKET, False, None, port=0))
