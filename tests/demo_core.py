"""Disposable core for native app tests. Never opens real sessions."""
import argparse
import asyncio
import base64
from dataclasses import dataclass, field
import difflib
import ipaddress
import json
import os
from pathlib import Path
import signal
import statistics
import time
import uuid


CASES = [
    ("Moomux", "Compare terminal renderers", "needs-input"),
    ("Moomux", "Preserve scrollback on switch", "working"),
    ("Moomux", "Restore connection after sleep", "parked"),
    ("MergeRight", "Review the mobile file list", "done"),
    ("MergeRight", "Test archive search", "parked"),
]
SESSIONS = [
    dict(id=str(i), project=project, name=name, archived=i == 4)
    for i, (project, name, _) in enumerate(CASES)
]
PARKED_WORKTREE = "/demo/worktrees/restore-connection"
RECONNECT_PATH = PARKED_WORKTREE + "/reconnect.txt"
RECONNECT_TEXT = "restored\nConnection notes\nKeep these notes"

@dataclass
class DemoGit:
    branch: str
    # Before/after text for each path changed against main. Only local paths
    # count toward ChangeSummary.files; committed edits still appear in Diff.
    files: dict = field(default_factory=dict)
    local: tuple = ()
    commits: int = 0
    base: str = "main"

    def status(self):
        return {"ok": True, "dirty": bool(self.local), "unpushed": bool(self.commits)}

    def diff(self, session_id):
        parts = []
        for path, (before, after) in self.files.items():
            # The parked-session smoke test checks this exact zero-context patch.
            parked = session_id == "2"
            if not parked:
                parts.append(f"diff --git a/{path} b/{path}\n")
            parts.extend(difflib.unified_diff(
                before.splitlines(True), after.splitlines(True),
                f"a/{path}", f"b/{path}", n=0 if parked else 3))
        return {"ok": True, "base": self.base, "commit": BASE_COMMIT,
                "patch": "".join(parts), "uncommitted": self.local}


BASE_COMMIT = "a1b2c3d4" * 5
GIT = {
    "0": DemoGit("terminal/render-trial", {
        "terminal.toml": ('renderer = "canvas"\n', 'renderer = "webgl"\n'),
        "bench/render.toml": ("frames = 30\n", "frames = 120\n"),
    }, ("terminal.toml", "bench/render.toml"), 2),
    "1": DemoGit("fix/keep-scrollback", {
        "scrollback.toml": ("history = 1000\n", "history = 5000\n"),
    }, commits=1),
    "2": DemoGit("fix/restore-connection", {
        "reconnect.txt": (RECONNECT_TEXT.replace("restored", "offline"), RECONNECT_TEXT),
    }, ("reconnect.txt",)),
    "3": DemoGit("review/mobile-file-list"),
    "4": DemoGit("test/archive-search"),
}
VIEWS = {}
for session, (_, _, state) in zip(SESSIONS, CASES):
    sid = session["id"]
    git = GIT[sid]
    session.update(branch=git.branch, worktree_path="/demo/worktrees/" + git.branch.split("/")[-1])
    VIEWS[sid] = {"id": sid, "state": state, "git_ok": True,
                  "dirty": bool(git.local), "unpushed": bool(git.commits)}
SESSIONS[0].update(ticket="DEMO-42", pr="https://code.example.invalid/demo/moomux/pull/17")
VIEWS["0"]["pr"] = {"state": "OPEN", "mergeable": "MERGEABLE", "ci": "PASSING", "unresolved": 1}


def git_reply(method, args):
    sid = args["id"]
    if sid not in GIT:
        return {"err": "Unknown demo session"}
    git = GIT[sid]
    if method == "WorktreeStatus":
        result = git.status()
    elif method == "ChangeSummary":
        result = {"ok": True, "files": len(git.local), "commits": git.commits}
    elif method == "Diff":
        result = git.diff(sid)
    elif method == "ResolveFile":
        session = next(s for s in SESSIONS if s["id"] == sid)
        result = {"path": session["worktree_path"] + "/" + args["path"].lstrip("/")}
    else:
        session = next(s for s in SESSIONS if s["id"] == sid)
        root = session["worktree_path"] + "/"
        path = args["path"]
        name = path.removeprefix(root) if method == "ReadFile" else path
        if method == "ReadBaseFile" and args.get("commit") not in (None, "", BASE_COMMIT):
            return {"err": "Unknown demo base commit"}
        if name not in git.files:
            return {"result": {"ok": False}} if method == "ReadBaseFile" else {"err": "Unknown demo file"}
        before, after = git.files[name]
        text = before if method == "ReadBaseFile" else after
        result = {"ok": True, "path": root + name,
                  "data": base64.b64encode(text.encode()).decode("ascii")}
        if method == "ReadBaseFile":
            result["commit"] = BASE_COMMIT
    return {"result": result}


def line(value):
    return (json.dumps(value) + "\n").encode()


class DemoChat:
    """Questions from Claude and Codex, an active Codex follow-up, and an approval wait."""

    album_options = (
        {"label": "Family", "description": "Family photos.", "token": "album-family"},
        {"label": "Trips", "description": "Travel photos.", "token": "album-trips"},
    )

    def __init__(self):
        self.answer = asyncio.get_running_loop().create_future()
        self.reads = 0
        self.reply_state = "ready"
        self.check_question = False
        self.check_steer = False
        self.follow_up = ""
        self.question_opened = False
        self.album = None
        SESSIONS[1].update(agent="codex", name="Review uploads")
        VIEWS["0"]["chat"] = "interactive"
        VIEWS["1"].update(state="done", chat="read-only", check_chat_reply=True)

    async def respond(self, request, reader, writer):
        method = request["method"]
        args = request.get("args") or {}
        if method == "Conversation" and args["id"] == "0":
            question = {"header": "Color", "question": "Pick a color", "options": [
                {"label": "Red", "description": "Use a warm accent."},
                {"label": "Green", "description": "Use a cool accent."},
            ]}
            writer.write(line({"result": {"ok": True}}))
            writer.write(line({"reset": True, "more": True, "before": "colors-recent", "transcript": "colors", "items": [
                {"id": "1", "kind": "text", "role": "user", "text": "Which accent suits this preview?"},
                {"id": "2", "kind": "tool_call", "tool": "AskUserQuestion", "tool_id": "color",
                 "role": "assistant", "text": json.dumps({"questions": [question]})},
            ]}))
            await writer.drain()
            answer = await self.answer
            writer.write(line({"reset": False, "more": False, "items": [
                {"id": "3", "kind": "tool_result", "role": "user", "tool_id": "color",
                 "text": f'"Pick a color"="{answer}"'},
                {"id": "4", "kind": "text", "role": "assistant", "text": "Color saved."},
            ]}))
            await writer.drain()
            await reader.read()
        elif method == "ConversationHistory":
            if args == {"id": "0", "before": "colors-recent"}:
                page = {"more": True, "before": "colors-older", "items": [
                    {"id": "recent:0", "ts": "", "role": "assistant", "kind": "text", "text": "I saved the chosen colors."},
                ]}
            elif args == {"id": "0", "before": "colors-older"}:
                page = {"more": False, "items": [
                    {"id": "older:0", "ts": "", "role": "assistant", "kind": "text",
                     "text": "[Earlier preview notes](https://example.invalid/notes)"},
                ]}
            elif args == {"id": "1", "before": "uploads-recent", "work": True}:
                page = {"more": False, "items": [
                    {"id": "0", "ts": "", "role": "assistant", "kind": "text",
                     "text": "The upload passed verification.\n\n[Archive checksum](https://example.invalid/uploads)"},
                ]}
            else:
                writer.write(line({"err": "Unknown history cursor"}))
                return True
            writer.write(line({"result": {"reset": False, **page}}))
        elif method == "Capture" and "0" in args["ids"]:
            menu = ("─────────────────\n Ask · Color\n\nPick a color\n\n❯ 1. Red\n     Red\n  2. Green\n"
                    "     Green\n  3. Type something else\n─────────────────\n  4. Chat about this\n"
                    "\nEnter to select · ↑/↓ to navigate · Esc to cancel\n────── claude-code-transcript-viewer ─\n")
            writer.write(line({"result": {"screens": {"0": "" if self.answer.done() else menu}}}))
        elif method == "SendKeys" and args["id"] == "0" and args["keys"] == ["Down", "Down"]:
            writer.write(line({"result": {}}))
        elif method == "SendText" and args["id"] == "0" and args["key"] == "3" and not self.answer.done():
            self.answer.set_result(args["text"])
            VIEWS["0"]["state"] = "done"
            writer.write(line({"result": {}}))
        elif method == "CodexMessages" and args["id"] == "1":
            self.reads += 1
            # Close the connection before the first refresh gets a reply.
            # The next read must be safe to retry without a user action.
            if self.reads == 2:
                return True
            messages = [("assistant", "Both files uploaded.")]
            if self.reads > 2:
                messages.append(("assistant", "Both files checked."))
            if self.reply_state != "ready":
                messages.extend([("user", "Recheck"), ("assistant", "I’ll compare the file sizes and checksums.")])
            if self.follow_up:
                messages.extend([("user", self.follow_up), ("assistant", "Checksums prioritized.")])
            if self.album:
                messages.append(("assistant", f"{self.album} selected."))
            if self.reply_state in ("stopped", "summarized"):
                messages.append(("assistant", "I verified the first file."))
            if self.reply_state == "summarized":
                messages.extend([("user", "Summarize"), ("assistant", "The first file was verified. The second still needs a check.")])
            page = {"thread": "uploads", "transcript": "uploads-log", "more": True, "before": "uploads-recent", "items": [
                {"id": str(i), "role": role, "kind": "text", "ts": "", "text": text}
                for i, (role, text) in enumerate(messages, 1)
            ]}
            if self.reads > 2 and args.get("check_reply") and not args.get("choice"):
                checks = args.get("check_actions") or ()
                if self.reply_state == "question":
                    page["reply_busy"] = True
                    page["waiting_for"] = "input"
                    if "question" in checks:
                        page["actions"] = {"question": {"token": "question-album"}}
                elif self.reply_state in ("active", "waiting"):
                    page["reply_busy"] = True
                    if self.reply_state == "waiting":
                        page["waiting_for"] = "approval"
                    elif "steer" in checks:
                        page["actions"] = {"steer": {"token": "steer-checked"}}
                    if "stop" in checks:
                        page.setdefault("actions", {})["stop"] = {"token": "stop-checked"}
                else:
                    if self.reply_state == "ready":
                        self.check_question = "question" in checks
                        self.check_steer = "steer" in checks
                    page["reply_token"] = {"ready": "checked", "stopped": "finished", "summarized": "next"}[self.reply_state]
            writer.write(line({"result": page}))
        elif method == "SendCodexReply" and self.reply_state == "ready" and self.reads > 2 and args == {
                "id": "1", "thread": "uploads", "token": "checked", "prompt": "Recheck"}:
            self.reply_state = "question" if self.check_question else "waiting"
            if self.check_steer:
                self.reply_state = "active"
            # The session list can lag the more specific Chat read.
            VIEWS["1"]["state"] = "working"
            writer.write(line({"result": {"ok": True}}))
        elif method == "SteerChatTurn":
            if self.reply_state == "active" and args == {
                    "id": "1", "thread": "uploads", "token": "steer-checked", "prompt": "Prioritize checksums."}:
                self.follow_up = args["prompt"]
                self.reply_state = "question" if self.check_question else "waiting"
                writer.write(line({"result": {"ok": True}}))
            else:
                writer.write(line({"err": "The follow-up action is no longer available."}))
        elif method == "OpenChatQuestion":
            if self.reply_state == "question" and args == {"id": "1", "thread": "uploads", "token": "question-album"}:
                self.question_opened = True
                writer.write(line({"result": {"header": "Album", "question": "Which album?",
                                              "options": self.album_options}}))
            else:
                writer.write(line({"err": "The question is no longer available."}))
        elif method == "AnswerChatQuestion":
            option = next((option for option in self.album_options if args == {
                "id": "1", "thread": "uploads", "token": option["token"]}), None)
            if self.reply_state == "question" and self.question_opened and option:
                self.album = option["label"]
                self.reply_state = "waiting"
                writer.write(line({"result": {"resolved": True}}))
            else:
                writer.write(line({"err": "The option is no longer available."}))
        elif method == "StopChatTurn":
            if self.reply_state in ("active", "waiting") and args == {"id": "1", "thread": "uploads", "token": "stop-checked"}:
                self.reply_state = "stopped"
                VIEWS["1"]["state"] = "done"
                writer.write(line({"result": {"ok": True}}))
            else:
                writer.write(line({"err": "The Stop action is no longer available."}))
        elif method == "SendCodexReply" and self.reply_state == "stopped" and args == {
                "id": "1", "thread": "uploads", "token": "finished", "prompt": "Summarize"}:
            self.reply_state = "summarized"
            writer.write(line({"result": {"ok": True}}))
        else:
            return False
        return True


async def benchmark(reader, writer):
    # DSR replies come from the emulator after it has consumed the preceding
    # bytes. This is an end-to-end parser/input-path metric, not time to paint.
    for size in (0, 65536):
        samples = []
        payload = (b"\x1b[36mRender trial\x1b[0m 0123456789\r\n" * 2048)[:size]
        for i in range(33):
            start = time.perf_counter_ns()
            writer.write(payload + b"\x1b[6n")
            await writer.drain()
            await asyncio.wait_for(reader.readuntil(b"R"), timeout=5)
            if i:
                samples.append((time.perf_counter_ns() - start) / 1e6)
        print(f"DSR payload={len(payload)} bytes n={len(samples)} "
              f"median={statistics.median(samples):.2f} ms p95={sorted(samples)[30]:.2f} ms", flush=True)
    writer.write(b"\x1b[2J\x1b[H")


async def serve(reader, writer, measure=False, tmux_socket=None, sizes=None, keybar=False, legacy_attach=False,
                omit_watch_view=None, reject_resize=False, active_attachments=None, drop_capture=False, chat=None):
    method = None
    attached_id = None
    try:
        first_line = await reader.readline()
        if not first_line:
            return
        request = json.loads(first_line)
        method = request["method"]
        print("rpc:" + json.dumps(request), flush=True)
        if chat and await chat.respond(request, reader, writer):
            await writer.drain()
            return
        if method == "Watch":
            print("watch:open", flush=True)
            while True:
                views = {sid: view for sid, view in VIEWS.items() if sid != omit_watch_view}
                writer.write(line({"sessions": SESSIONS, "views": views}))
                await writer.drain()
                try:
                    if not await asyncio.wait_for(reader.read(1), timeout=1):
                        break
                except asyncio.TimeoutError:
                    continue
        elif method in ("Attach", "AttachExisting"):
            if legacy_attach and method == "AttachExisting":
                writer.write(line({"err": 'unknown method "AttachExisting"'}))
                await writer.drain()
                return
            session = SESSIONS[int(request["args"]["id"])]
            if method == "AttachExisting" and VIEWS[session["id"]]["state"] == "parked":
                writer.write(line({"err": "session is parked"}))
                await writer.drain()
                return
            if reject_resize and session["id"] in active_attachments:
                writer.write(line({"err": "Fixture declined the replacement attachment"}))
                await writer.drain()
                return
            if reject_resize:
                attached_id = session["id"]
                active_attachments.add(attached_id)
            print(f"attach:{session['id']}", flush=True)
            token = str(uuid.uuid4())
            writer.write(line({"result": {"ok": True, "attach": token}}))
            if tmux_socket:
                from tmux_fixture import attach
                args = request["args"]
                await attach(tmux_socket, reader, writer, token, sizes, args["cols"], args["rows"])
                return
            if measure:
                await benchmark(reader, writer)
            writer.write(b"\x1b[32mMoomux terminal trial\x1b[0m\r\n")
            writer.write(b"Disposable echo pane. Type to check input and rendering.\r\n\r\n")
            # Extra lines for a test to click, such as links (tools/device-checks check E).
            if extra := os.environ.get("MOOMUX_DEMO_LINES"):
                writer.write(extra.encode() + b"\r\n\r\n")
            writer.write(b"> ")
            await writer.drain()
            clipboard = os.environ.get("MOOMUX_DEMO_CLIPBOARD")
            while data := await reader.read(16384):
                print(f"input:{data.hex()}", flush=True)
                if keybar:
                    # Model a program entering application cursor mode. The marker
                    # lets WebDriver wait until xterm has parsed DECCKM.
                    if b"\t" in data:
                        writer.write(b"\x1b[?1h\r\nApplication cursor mode\r\n")
                else:
                    writer.write(data.replace(b"\r", b"\r\n> "))
                    if clipboard and b"\r" in data:
                        writer.write(b"\x1b]52;c;" + base64.b64encode(clipboard.encode()) + b"\x07")
                await writer.drain()
            print(f"attach-eof:{session['id']}", flush=True)
        elif method == "Sessions":
            writer.write(line({"result": {"sessions": SESSIONS}}))
        elif method in ("WorktreeStatus", "ChangeSummary", "Diff", "ReadFile", "ReadBaseFile", "ResolveFile"):
            writer.write(line(git_reply(method, request["args"])))
        elif method == "Config":
            writer.write(line({"result": {"cfg": {"projects": {
                "Moomux": {"base_branch": "main", "agent": "claude"},
                "MergeRight": {"base_branch": "main", "prompt_agent": True}
            }, "order": ["Moomux", "MergeRight"], "auto_submit_default": True}}}))
        elif method == "AgentOptions":
            writer.write(line({"result": {"agents": [{"name": "claude", "thinking": ["high"]}, {"name":"codex"}]}}))
        elif method == "CreateSession":
            req = request["args"]["req"]
            if req["Name"] == "refused":
                writer.write(line({"err": "Fixture refused this name"}))
            else:
                session = dict(id=str(len(SESSIONS)), project=req["Project"],
                               name=req["Name"] or req["Prompt"], archived=False)
                sid = session["id"]
                git = DemoGit(req.get("Branch") or f"demo/session-{sid}", base=req.get("BaseBranch") or "main")
                GIT[sid] = git
                session.update(branch=git.branch, worktree_path=f"/demo/worktrees/session-{sid}")
                SESSIONS.append(session)
                VIEWS[sid] = {"id": sid, "state": "working", "git_ok": True, "dirty": False, "unpushed": False}
                writer.write(line({"result": {"session": session, "hint": "Created in disposable core"}}))
        elif method == "RenameSession":
            args = request["args"]
            session = next(s for s in SESSIONS if s["id"] == args["id"])
            session["name"] = args["name"]
            writer.write(line({"result": {"session": session}}))
        elif method in ("SetSessionPinned", "SetSessionArchived"):
            args = request["args"]
            session = next(s for s in SESSIONS if s["id"] == args["id"])
            key = "pinned" if method == "SetSessionPinned" else "archived"
            session[key] = args["on"]
            writer.write(line({"result": {"session": session}}))
        elif method == "Capture":
            if drop_capture:
                return
            ids = request["args"]["ids"]
            screens = {s["id"]: s["name"] + "\n> " for s in SESSIONS
                       if s["id"] in ids and VIEWS[s["id"]]["state"] != "parked"}
            writer.write(line({"result": {"screens": screens}}))
        elif method == "ResizeAttach" and not reject_resize:
            if tmux_socket:
                from tmux_fixture import resize
                args = request["args"]
                resize(sizes[args["attach"]], args["cols"], args["rows"])
            writer.write(line({"result": {"ok": True}}))
        else:
            writer.write(line({"err": f"unknown method {json.dumps(method)}"}))
        await writer.drain()
    except (ConnectionError, BrokenPipeError):
        pass
    finally:
        if attached_id is not None:
            active_attachments.remove(attached_id)
        if method == "Watch":
            print("watch:closed", flush=True)
        writer.close()


async def main(socket, measure, tmux_socket, keybar=False, host="127.0.0.1", port=45876, legacy_attach=False,
               omit_watch_view=None, reject_resize=False, drop_capture=False, chat=False):
    chat_fixture = DemoChat() if chat else None
    sizes = {}
    active_attachments = set()
    # SIGUSR1 turns "Preserve scrollback on switch" to needs-input (tests/iphone_refresh.py).
    def needs_input():
        VIEWS["1"]["state"] = "needs-input"
        print("state:1:needs-input", flush=True)
    if hasattr(signal, "SIGUSR1"):  # Windows has no SIGUSR1; only tests/iphone_refresh.py sends it
        asyncio.get_running_loop().add_signal_handler(signal.SIGUSR1, needs_input)
    async def connection(reader, writer):
        await serve(reader, writer, measure, tmux_socket, sizes, keybar, legacy_attach, omit_watch_view,
                    reject_resize, active_attachments, drop_capture, chat_fixture)
    if socket is None:
        server = await asyncio.start_server(connection, host, port)
        print(f"port:{server.sockets[0].getsockname()[1]}", flush=True)
        print("ready", flush=True)
        async with server:
            await server.serve_forever()
    if Path(socket).exists():
        raise SystemExit("Choose an unused demo socket path")
    server = await asyncio.start_unix_server(connection, socket)
    os.chmod(socket, 0o600)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("socket", nargs="?")
    group.add_argument("--loopback", action="store_true", help="serve the iPhone simulator on localhost:45876")
    group.add_argument("--listen", type=ipaddress.ip_address, metavar="IP",
                       help="serve a different machine over TCP; use a private test network")
    parser.add_argument("--benchmark", action="store_true")
    parser.add_argument("--chat", action="store_true", help="start with a question and a conversation that gains reply access")
    parser.add_argument("--tmux-socket")
    parser.add_argument("--keybar", action="store_true")
    parser.add_argument("--legacy-attach", action="store_true", help="reject AttachExisting like core 0.6.106")
    parser.add_argument("--reject-resize", action="store_true", help="reject ResizeAttach and replacement attachments")
    parser.add_argument("--drop-capture", action="store_true", help="close Capture connections without replying")
    parser.add_argument("--omit-watch-view", choices=VIEWS, help="send the session without its Watch view")
    parser.add_argument("--host", choices=("127.0.0.1", "::1"), default="127.0.0.1")
    parser.add_argument("--port", type=int, default=45876, help="TCP port; 0 assigns a free port")
    args = parser.parse_args()
    if args.listen and args.tmux_socket:
        parser.error("--listen cannot attach to tmux")
    host = str(args.listen) if args.listen else args.host
    asyncio.run(main(args.socket, args.benchmark, args.tmux_socket, args.keybar, host, args.port,
                     args.legacy_attach, args.omit_watch_view, args.reject_resize, args.drop_capture, args.chat))
