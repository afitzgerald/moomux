"""Exercise the actual WKWebView, Rust client, and disposable echo pane.

    cargo build -p moomux-tauri --features desktop-webdriver   # after npm run build
    python3 tests/mac_smoke.py                 # xterm.js against the demo core
    python3 tests/mac_smoke.py --chat          # find history, recover a lost refresh, reply, follow up, answer, and stop
    python3 tests/mac_smoke.py --forms         # also the New session form
    python3 tests/mac_smoke.py --manage        # row menu: rename, pin, archive
    python3 tests/mac_smoke.py --keybar        # key bar bytes in the WKWebView
    python3 tests/mac_smoke.py --drop-capture  # Reopen a live terminal when Capture drops its reply.
    python3 tests/mac_smoke.py --tmux | --real-core | --retention | --reconnect

Set MAC_SMOKE_BINARY to test another build. Each run uses a scratch HOME and resets the dev build's
saved window frame. `--paint` needs Screen Recording and Accessibility. Without them it exits 77.
`--remote HOST:PORT` runs against a real remote computer.
"""
import base64
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack
from urllib.request import Request, urlopen
from uuid import uuid4


def wait(description, check, *, visible=None):
    deadline = time.monotonic() + 15
    limit = deadline + 45
    while time.monotonic() < deadline:
        try:
            if value := check():
                return value
            # Chat suspends reads when WebKit reports an obscured window.
            # Allow a full wait on return. A hidden window cannot prove recovery.
            if visible and not visible():
                if time.monotonic() >= limit:
                    print(f"SKIP (needs a human): keep the Mac window visible for {description}")
                    sys.exit(77)
                deadline = time.monotonic() + 15
        except OSError:
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Timed out: {description}")


def require_unlocked_screen():
    """A locked or sleeping screen stops WebKit from painting: pages load but xterm.js renders no
    rows, and key events do not arrive. Skip (exit 77) instead of failing with a timeout."""
    root = subprocess.run(["ioreg", "-n", "Root", "-d1", "-a"], capture_output=True, text=True).stdout
    if "<key>CGSSessionScreenIsLocked</key>\n\t\t<true/>" in root.replace("\t\t\t", "\t\t"):
        print("SKIP (needs a human): the screen is locked, so the app window cannot paint. Unlock the Mac "
              "and keep it awake (caffeinate -d) while the script runs.")
        sys.exit(77)


def reset_window_frame():
    """Forget the dev build's saved window frame, so an earlier run's size (--keybar leaves it at
    580 wide, which forces the compact layout) cannot change this one.

    An unbundled build saves it in the `moomux-tauri` defaults domain, not in the HOME the script
    sets. This touches that one key of that one domain, never the installed app's `app.moomux.*`.
    """
    require_unlocked_screen()
    subprocess.run(["defaults", "delete", "moomux-tauri", "NSWindow Frame MoomuxPreviewMainWindow"],
                   capture_output=True)


def dismiss_whats_new(js):
    """Mark the release notes seen and close the sheet if it already opened.

    A scratch HOME has no saved "seen" version, so What's New does not open by itself. It opens
    only after an update. If it is up, it hides the native terminal and takes the keyboard focus.
    """
    js("""localStorage.setItem('WhatsNew.lastSeenVersion', '9999.0');
        localStorage.setItem('WhatsNew.lastSeenCoreVersion', '9999.0');
        document.querySelector('#mac-notes-sheet[open]')?.close(); return true""")


class NeedsPermission(Exception):
    """The run needs a macOS permission this terminal lacks. main() exits 77 (skipped) with the reason."""


# Row text carries state glyphs after the name, so match on the start.
def session_row(label):
    return f"[...document.querySelectorAll('#sessions .row')].find(r => r.textContent.startsWith({json.dumps(label)}))"


def open_session_menu(js, label):
    """Open the row's context menu, as a right click does."""
    js(f"""const r = {session_row(label)}; const b = r.getBoundingClientRect();
        r.dispatchEvent(new MouseEvent('contextmenu', {{bubbles: true, cancelable: true,
            clientX: b.x + 10, clientY: b.y + 5}}))""")
    assert js("return document.querySelector('.pilot-row-menu')?.getAttribute('aria-label')") == f"Actions for {label}"


def chat_requests(trace, method):
    return [entry["args"] for line in trace.read_text().splitlines() if line.startswith("rpc:")
            and (entry := json.loads(line[4:]))["method"] == method]


def open_chat(js, name):
    open_session_menu(js, name)
    js("""[...document.querySelectorAll('.pilot-row-menu [role=menuitem]')]
        .find(item => item.textContent === 'Open in Chat').click()""")


def chat_reconnect(js, trace, history, screenshot):
    """Recover a lost refresh, find earlier messages, Send, follow up, answer, and Stop."""
    row = session_row("Review uploads")
    assert not js(f"return {row}.textContent.includes('Read only')")
    open_chat(js, "Review uploads")

    def shows(text):
        return js(f"return document.querySelector('#chat')?.innerText.includes({json.dumps(text)})")

    def button(label):
        return f"""[...document.querySelectorAll('#chat button:not([hidden]):enabled')]
            .find(button => (button.getAttribute('aria-label') || button.textContent.trim()) === {json.dumps(label)})"""

    def visible():
        return js("return !document.hidden")

    wait("first verified page", lambda: shows("Both files uploaded."), visible=visible)
    assert shows("Read only") and shows("Moomux can’t confirm where to send replies.")
    assert not js("return !!document.querySelector('#chat .chat-compose')")
    js("""document.querySelector('#chat [aria-label="Refresh messages"]').click()""")
    wait("lost reply", lambda: shows("Reconnecting"), visible=visible)
    assert shows("Both files uploaded."), "A failed refresh removed the last verified messages"
    wait("automatic recovery", lambda: shows("Both files checked."), visible=visible)
    assert not shows("Reconnecting") and not shows("where to send replies")
    history = find_earlier_messages(js, trace, "checksum", initial="No matches", count="1 of 1",
                                    text="Archive checksum", previous=history,
                                    pages=[{"id": "1", "before": "uploads-recent", "work": True}])
    assert shows("Both files checked.") and not shows("Read only")
    assert not chat_requests(trace, "SendCodexReply")
    draft = "Check the second file next."

    def draft_text():
        return js("return document.querySelector('#chat .chat-compose textarea').value")

    def set_draft(text):
        js(f"""const box = document.querySelector('#chat .chat-compose textarea');
            box.value = {json.dumps(text)}; box.dispatchEvent(new Event('input', {{bubbles: true}}))""")

    images = Path(".build/chat/mac")
    images.mkdir(exist_ok=True, parents=True)
    set_draft("Recheck")
    js(f"({button('Send')}).click()")
    wait("active Codex reply", lambda: shows("I’ll compare the file sizes and checksums."), visible=visible)
    follow_up = "Prioritize checksums."
    set_draft(follow_up)
    wait("verified follow-up action",
         lambda: shows("Adds to the current reply.") and js(f"return !!({button('Send')})"),
         visible=visible)
    assert draft_text() == follow_up and not chat_requests(trace, "SteerChatTurn")
    (images / "active-follow-up.png").write_bytes(screenshot())
    js(f"({button('Send')}).click()")
    wait("follow-up echoed in the transcript", lambda: shows(follow_up) and shows("Checksums prioritized."),
         visible=visible)
    wait("verified question action", lambda: js(f"return !!({button('Answer here')})"), visible=visible)
    set_draft(draft)
    assert not shows("Which album?")
    assert not chat_requests(trace, "OpenChatQuestion") and not chat_requests(trace, "AnswerChatQuestion")
    js(f"({button('Answer here')}).click()")
    wait("previewed question and options", lambda: shows("Which album?") and js(f"return !!({button('Trips')})"),
         visible=visible)
    assert draft_text() == draft
    assert js("""return document.querySelector('#chat [aria-label="Send"]').disabled""")
    (images / "question.png").write_bytes(screenshot())
    js(f"({button('Trips')}).click()")
    wait("verified approval wait after choosing Trips",
         lambda: shows("Trips selected.") and js("return !!document.querySelector('#chat .chat-stop:enabled:not([aria-disabled])')"),
         visible=visible)
    assert not shows("Which album?")
    assert draft_text() == draft
    assert shows("Waiting for approval") and shows("Review the request in Codex.")
    assert js("""return document.querySelector('#chat [aria-label="Send"]').disabled""")
    (images / "waiting.png").write_bytes(screenshot())
    js("document.querySelector('#chat .chat-stop').click()")
    wait("idle transcript after Stop", lambda: shows("I verified the first file."), visible=visible)
    assert not shows("Waiting for approval")
    assert shows("Archive checksum")
    assert not js("return !!document.querySelector('#chat .chat-stop')")
    assert draft_text() == draft
    assert js("""return !document.querySelector('#chat [aria-label="Send"]').disabled""")
    assert not js("return !!document.querySelector('#chat .chat-sent .pending')")
    lines = trace.read_text().splitlines()
    requests = [json.loads(line[4:]) for line in lines if line.startswith("rpc:")]
    reads = [r["args"] for r in requests if r["method"] == "CodexMessages"]
    assert len(reads) >= 6 and all(args["id"] == "1" and args["check_reply"] and args["work"] is True and
                                   args["check_actions"] == ["stop", "question", "steer"] for args in reads), reads
    assert [r["args"] for r in requests if r["method"] == "SendCodexReply"] == [
        {"id": "1", "thread": "uploads", "token": "checked", "prompt": "Recheck"}]
    assert chat_requests(trace, "SteerChatTurn") == [
        {"id": "1", "thread": "uploads", "token": "steer-checked", "prompt": follow_up}]
    assert [r["args"] for r in requests if r["method"] == "StopChatTurn"] == [
        {"id": "1", "thread": "uploads", "token": "stop-checked"}]
    assert chat_requests(trace, "OpenChatQuestion") == [{"id": "1", "thread": "uploads", "token": "question-album"}]
    assert chat_requests(trace, "AnswerChatQuestion") == [{"id": "1", "thread": "uploads", "token": "album-trips"}]
    assert chat_requests(trace, "ConversationHistory") == history
    assert not {"Attach", "AttachExisting", "SendPrompt", "SendKeys", "SendText", "Interrupt"}.intersection(
        r["method"] for r in requests)
    assert not any(line.startswith("input:") for line in lines)
    print("PASS Mac Chat recovered, found earlier Codex history, sent a reply and follow-up, answered Trips, and stopped")


def find_earlier_messages(js, trace, query, *, initial, count, text, pages, previous=()):
    def shows_count(value):
        return js(f"return document.querySelector('.find-count > span')?.textContent === {json.dumps(value)}")

    js("document.querySelector('#chat-find-open').click()")
    wait("Find in chat", lambda: js("return !!document.querySelector('.chat-find input')"))
    js(f"""const box = document.querySelector('.chat-find input');
        box.value = {json.dumps(query)}; box.dispatchEvent(new Event('input', {{bubbles: true}}))""")
    wait(f"local results for {query}", lambda: shows_count(initial))
    assert chat_requests(trace, "ConversationHistory") == list(previous)
    js("document.querySelector('.chat-find .earlier').click()")
    wait(f"earlier match for {query}", lambda: shows_count(count) and js(
        f"return document.querySelector('.chat-list').innerText.includes({json.dumps(text)})"))
    history = [*previous, *pages]
    assert chat_requests(trace, "ConversationHistory") == history
    js("document.querySelector('.chat-find .go').click()")
    wait("Find closed", lambda: js("return !document.querySelector('.chat-find')"))
    return history


def manage_sessions(js, trace):
    old = "Restore connection after sleep"
    name = "Renamed parked session"

    def items():
        return js("return [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')].map(i => i.textContent)")

    def twice(item):
        """Click a menu item twice in one tick: the menu closes on the first, so exactly one runs."""
        js(f"""const item = [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')]
            .find(i => i.textContent === {json.dumps(item)});
            item.click(); item.click()""")
        wait("menu closed", lambda: js("return !document.querySelector('.pilot-row-menu')"))

    def pick(item):
        open_session_menu(js, name)
        assert item in items(), items()
        twice(item)

    assert "watch:open" in trace.read_text()
    open_session_menu(js, old)
    twice("Edit Session…")
    wait("edit loaded", lambda: js("return document.querySelector('#edit-session-sheet').open && !document.querySelector('#save-session-edit').disabled"))
    js(f"""const field = document.querySelector('#apple-session-fields [name=name]');
        field.value = {json.dumps(name)}; field.dispatchEvent(new Event('input', {{bubbles: true}}));
        const save = document.querySelector('#save-session-edit'); save.click(); save.click()""")
    wait("edit sheet closed", lambda: js("return !document.querySelector('#edit-session-sheet').open"))
    wait("renamed Watch row", lambda: js(f"return !!{session_row(name)} && !{session_row(old)}"))
    open_session_menu(js, name)
    assert "Pin to Top" in items(), items()
    twice("Pin to Top")

    def pinned():
        open_session_menu(js, name)
        if "Unpin" in items():
            js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")
            return True
        js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")
        return False

    wait("pinned Watch selection", pinned)
    open_session_menu(js, name)
    assert "Archive" in items(), items()
    twice("Archive")
    wait("archived row hidden", lambda: js(f"return !{session_row(name)} && document.querySelectorAll('#sessions .row').length === 3"))
    js("document.querySelector('#archived').click()")
    wait("archived row listed", lambda: js(f"return !!{session_row(name)}"))
    open_session_menu(js, name)
    assert "Unarchive" in items(), items()
    twice("Unarchive")
    js("document.querySelector('#archived').click()")
    wait("restored Watch row", lambda: js(f"return !!{session_row(name)} && document.querySelectorAll('#sessions .row').length === 4"))
    open_session_menu(js, name)
    assert "Unpin" in items() and "Archive" in items(), items()
    js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")

    requests = [json.loads(line[4:]) for line in trace.read_text().splitlines() if line.startswith("rpc:")]
    mutations = [(req["method"], req["args"]) for req in requests if req["method"] in ("RenameSession", "SetSessionPinned", "SetSessionArchived")]
    assert mutations == [
        ("RenameSession", {"id": "2", "name": name}),
        ("SetSessionPinned", {"id": "2", "on": True}),
        ("SetSessionArchived", {"id": "2", "on": True}),
        ("SetSessionArchived", {"id": "2", "on": False}),
    ], mutations
    print(f"PASS Mac Manage: renamed, pinned, archived and restored Watch row; double clicks sent exactly {mutations}")


def smoke(port, pid, trace, real=False, server=None, reconnect=None, agent_log=None, remote=None):
    def command(method, path, payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        request = Request(f"http://127.0.0.1:{port}{path}", data,
                          {"Content-Type": "application/json"}, method=method)
        with urlopen(request, timeout=8) as reply:
            return json.load(reply)["value"]

    wait("driver startup", lambda: command("GET", "/status")["ready"])
    session = command("POST", "/session", {"capabilities": {"alwaysMatch": {
        "wdio:tauriServiceOptions": {"windowLabel": "main"}}}})
    prefix = "/session/" + session["sessionId"]

    def js(script):
        return command("POST", prefix + "/execute/sync", {"script": script, "args": []})

    # DOM rows, so the script can read terminal text; the setting persists in the app's WebKit storage.
    wait("app page", lambda: js("localStorage.setItem('xtermWebgl', 'false'); return true"))
    dismiss_whats_new(js)
    if "--keybar" not in sys.argv:
        # The wide layout, whatever size the window opened at.
        command("POST", prefix + "/window/rect", {"width": 1100, "height": 760})
        wait("wide layout", lambda: js("return !matchMedia('(max-width:650px)').matches"))

    if remote:
        wait("computer controls", lambda: js("return !!document.querySelector('#computer')?.onclick"))
        js("""localStorage.setItem('xtermWebgl', 'false');
            const chooser = document.querySelector('#chooser');
            const notes = document.querySelector('#mac-notes-sheet');
            if (notes?.open) notes.close();
            if (!chooser.open) document.querySelector('#computer').click();""")
        wait("computer chooser", lambda: js("return document.querySelector('#chooser').open"))
        js(f"""document.querySelector('#host').value = {json.dumps(remote)}; document.querySelector('#host').dispatchEvent(new Event('input'));
            document.querySelector('#connection').requestSubmit();""")
        assert js(f"""const saved = document.querySelector('#computers [data-host="' + CSS.escape({json.dumps(remote)}) + '"]');
            if (!saved) return false;
            saved.click();
            return true;"""), f"Computer was not saved: {remote}"
        row = '#sessions .row'  # the first session: a real core's ids are not the demo core's
        wait("remote Watch session", lambda: js(f"return !!document.querySelector({json.dumps(row)})"))
        js(f"document.querySelector({json.dumps(row)}).click()")
        wait("selected terminal", lambda: js(
            "return !!document.querySelector('.terminal-surface:not([inert]) .xterm-helper-textarea')"))
        marker = f"remote smoke {uuid4().hex[:8]}"
        js(f"""const data = new DataTransfer(); data.setData('text/plain', {json.dumps(marker)});
              document.querySelector('.xterm-helper-textarea').dispatchEvent(
              new ClipboardEvent('paste', {{bubbles:true, clipboardData:data}}));""")
        wait("remote echo round trip", lambda: js(
            f"return document.querySelector('#terminal').textContent.includes({json.dumps(marker)})"))
        image = Path(".build/mac-remote.png")
        image.parent.mkdir(exist_ok=True)
        image.write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
        js("document.querySelector('#detach').click()")
        assert js("return document.querySelector('#terminal').hidden")
        print(f"PASS: Mac watched {remote}, attached, echoed {marker!r}, and detached. ./{image}")
        return

    retention = "--retention" in sys.argv
    expected = 2 if retention else 1 if real else 4
    wait("initial watch snapshot", lambda: js(f"return document.querySelectorAll('.row').length === {expected}"))
    if "--drop-capture" in sys.argv:
        js("""localStorage.setItem('xtermWebgl', 'false');
            document.querySelector('#mac-notes-sheet[open]')?.close();""")
    if "--chat" in sys.argv:
        # Chat waits for a visible window before reading. Put the test app
        # on the primary display even if its saved position was offscreen.
        command("POST", prefix + "/window/rect", {"x": 16, "y": 34, "width": 1100, "height": 790})
        open_chat(js, "Compare terminal renderers")
        wait("Claude question", lambda: js("return document.querySelector('#chat')?.innerText.includes('Which accent')"),
             visible=lambda: js("return !document.hidden"))
        history = find_earlier_messages(js, trace, "preview", initial="1 of 1", count="1 of 2",
                                        text="Earlier preview notes", pages=[
                                            {"id": "0", "before": "colors-recent"},
                                            {"id": "0", "before": "colors-older"},
                                        ])
        print("PASS Mac Chat found an earlier Claude match across two pages and kept the current match")
        chat_reconnect(js, trace, history, lambda: base64.b64decode(command("GET", prefix + "/screenshot")))
        return
    if "--manage" in sys.argv:
        manage_sessions(js, trace)
        Path(".build/mac-manage/restored.png").write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
        Path(".build/mac-manage/rpc.log").write_bytes(trace.read_bytes())
        return
    if reconnect is not None:
        from tmux_fixture import tmux
        def sessions():
            return tmux(server, "list-sessions", "-F", "#{session_name}", capture_output=True, text=True).stdout.splitlines()
        def clients():
            return tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.splitlines()
        js("document.querySelector('.row').click()")
        wait("streamed pane rendered", lambda: js("return document.querySelector('#terminal').textContent.includes('Disposable echo pane')"))
        original = clients()
        assert len(original) == 1
        legacy = bool(reconnect.captures)
        if legacy:
            assert "trial:echo" in reconnect.captures[0]["result"]["screens"]
        assert "trial" in sessions()
        start = time.monotonic()
        reconnect.interrupt()
        # Use the normal park command while the app still has a stale live
        # Watch snapshot, not a direct kill or a synthetic Capture response.
        js("""const r = [...document.querySelectorAll('#sessions .row')].find(r => r.textContent.startsWith('Terminal trial'));
            const b = r.getBoundingClientRect();
            r.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: b.x + 10, clientY: b.y + 5}))""")
        wait("row menu", lambda: js("return !!document.querySelector('.pilot-row-menu [role=menuitem]')"))
        assert js("""const item = [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')].find(i => i.textContent === 'Kill tmux');
            if (!item || item.getAttribute('aria-disabled') === 'true') return false;
            item.click(); return true"""), js("""return [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')]
                .map(i => i.textContent + ':' + i.getAttribute('aria-disabled'))""")
        # Kill tmux asks first. (The proxy shows the real core's "unknown" session as working, which
        # is what makes the app offer Kill tmux.)
        wait("kill confirmation", lambda: js("return !!document.querySelector('.pilot-confirm')"))
        js("""[...document.querySelectorAll('.pilot-confirm button')].find(b => b.textContent === 'Kill tmux').click()""")
        wait("parked tmux session", lambda: "trial" not in sessions())
        parked = time.monotonic() - start
        assert parked < 2
        wait("retry fails closed", lambda: js("""return document.querySelector('#terminal').hidden &&
            !!document.querySelector('#pane-error').textContent"""))
        methods = reconnect.methods
        assert methods.count("Watch") == 1, methods
        expected = ["AttachExisting", "KillTmux", "AttachExisting"]
        if legacy:
            expected = ["AttachExisting", "Capture", "Attach", "KillTmux", "AttachExisting", "Capture"]
        assert [m for m in methods if m in ("Capture", "Attach", "AttachExisting", "KillTmux",
                                            "EnsureTmux", "CreateSession")] == expected, methods
        assert not clients() and "trial" not in sessions()
        assert js("return [...document.querySelectorAll('.row')].some(row => row.textContent === 'Terminal trial')")
        launches = agent_log.read_text() if agent_log.exists() else ""
        assert not launches, launches
        print(f"PASS streamed reconnect: original tmux PID {original[0]}; parked at +{parked:.2f}s; "
              f"retry rejected at +{time.monotonic()-start:.2f}s; RPCs {methods}; 0 tmux clients, 0 agent launches")
        return
    if "--paint" in sys.argv:
        import shlex
        import statistics
        from tmux_fixture import tmux
        tool = Path(".build/mac-paint")
        subprocess.run(["swiftc", "-parse-as-library", "tests/mac_paint.swift", "-o", tool], check=True)
        # Replace only the private fixture's cat; keep the same pane process for all blocks.
        tmux(server, "respawn-pane", "-k", "-t", "trial", shlex.join([sys.executable, str(Path("tests/paint_pane.py").resolve())]))
        samples = []
        for _ in range(2):
            js("const row=document.querySelector('.row'); row.click(); "
               "row.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}))")
            clients = lambda: tmux(server, "list-clients", "-F", "#{client_pid} #{client_termname} #{client_size}",
                                   capture_output=True).stdout.splitlines()
            wait("one attached benchmark client", lambda: len(clients()) == 1)
            js("document.querySelector('.xterm-helper-textarea').focus()")
            # A newly sized tmux client can initially expose blank cells.
            # Seed the fixture's colored screen before starting the clock.
            tmux(server, "send-keys", "-t", "trial", "a")
            run = subprocess.run([tool, str(pid)], text=True, timeout=20, capture_output=True)
            if "declined TCC" in run.stderr:
                raise NeedsPermission("The paint benchmark reads window frames with ScreenCaptureKit and types with "
                                      "CGEvent. Run it from a terminal with Screen Recording and Accessibility permission.")
            if run.returncode:
                raise subprocess.CalledProcessError(run.returncode, run.args, run.stdout, run.stderr)
            result = run.stdout
            block = list(map(float, result.splitlines()))
            assert len(block) == 32
            print(f"xterm.js block: median={statistics.median(block):.2f} ms p95={sorted(block)[30]:.2f} ms")
            samples.extend(block)
            js("document.querySelector('#detach').click()")
            wait("benchmark detached", lambda: not tmux(server, "list-clients", capture_output=True).stdout)
        assert len(samples) == 64
        print(f"xterm.js: n=64 median={statistics.median(samples):.2f} ms p95={sorted(samples)[60]:.2f} ms")
        Path(".build/paint-xterm.json").write_text(json.dumps(samples))
        return
    if retention:
        from tmux_fixture import tmux
        # The retention check reads rendered text; WebGL draws it on a canvas.
        js("localStorage.setItem('xtermWebgl', 'false')")
        def position():
            return tmux(server, "display-message", "-p", "-t", "trial", "#{scroll_position}", capture_output=True, text=True).stdout.strip()
        def choose(name):
            js(f"[...document.querySelectorAll('.row')].find(row => row.textContent === '{name}').click()")
        def clients():
            return dict(line.split() for line in tmux(server, "list-clients", "-F", "#{session_name} #{client_pid}", capture_output=True, text=True).stdout.splitlines())
        def contents():
            return js("return document.querySelector('.terminal-surface:not([inert])')?.textContent ?? ''")
        def visible(text):
            return text in contents()
        def scrolled_past_greeting():
            text = contents()
            return "line 64" in text and "Disposable echo" not in text
        choose("Terminal trial")
        wait("attached A", lambda: visible("Disposable echo"))
        original = clients()["trial"]
        # Move the greeting into tmux history, then leave A looking at it.
        keys = [key for i in range(65) for key in (f"history line {i}", "Enter")]
        tmux(server, "send-keys", "-t", "trial", *keys)
        wait("scrolled past greeting", scrolled_past_greeting)
        tmux(server, "copy-mode", "-t", "trial")
        tmux(server, "send-keys", "-t", "trial", "-X", "history-top")
        wait("A shows scrollback", lambda: visible("Disposable echo"))
        scroll = int(position())
        assert scroll > 0
        js("window.originalTerminal = document.querySelector('.xterm')")
        choose("Second pane")
        wait("B visible", lambda: visible("Second echo pane"))
        both = clients()
        assert both["trial"] == original and len(both) == 2
        choose("Terminal trial")
        wait("A restored", lambda: visible("Disposable echo"))
        assert clients() == both
        assert int(position()) == scroll
        assert js("return window.originalTerminal === document.querySelector('.terminal-surface:not([inert]) .xterm')")
        Path(".build/retained.png").write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
        print(f"PASS A→B→A: A client {original} throughout; B client {both['second']} retained; original xterm shows A's pre-switch history")
        return
    if "--keybar" in sys.argv:
        # Use DOM rows so the byte checks can wait for the cursor-mode marker.
        js("Object.defineProperty(navigator, 'webdriver', { value: true })")
        js("document.querySelector('.row').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))")
    else:
        js("document.querySelector('.row').click()")
    try:
        wait("binary terminal greeting", lambda: js("return document.querySelector('#terminal').textContent.includes('Disposable echo pane')"))
    except RuntimeError:
        print(js("return document.body.innerText.slice(0,1500)"), flush=True)
        print(js("return document.querySelector('#terminal').outerHTML.slice(0,2000)"))
        if not real: print(trace.read_text())
        raise
    if "--drop-capture" in sys.argv:
        js("document.querySelector('#detach').click(); document.querySelector('#attach').click()")
        wait("live terminal reopened", lambda: js(
            "return document.querySelector('#terminal').textContent.includes('Disposable echo pane')"))
    if "--keybar" in sys.argv:
        from mac_keybar import exercise
        command("POST", prefix + "/window/rect", {"width": 580, "height": 680})
        wait("compact layout", lambda: js("return matchMedia('(max-width:650px)').matches"))
        def actions(sequence):
            command("POST", prefix + "/actions", {"actions": [{
                "type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"},
                "actions": sequence}]})
        exercise(js, actions, trace, wait)
        Path(".build/keybar-test/keybar.png").write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
        return
    js("""const data = new DataTransfer(); data.setData('text/plain', 'round trip');
          document.querySelector('.xterm-helper-textarea').dispatchEvent(
          new ClipboardEvent('paste', {bubbles:true, clipboardData:data}));""")
    wait("echoed input", lambda: js("return document.querySelector('#terminal').textContent.includes('round trip')"))
    screenshot = command("GET", prefix + "/screenshot")
    output = Path(".build/live-tmux.png" if real else ".build/terminal.png")
    output.parent.mkdir(exist_ok=True)
    output.write_bytes(base64.b64decode(screenshot))
    if "--drop-capture" in sys.argv:
        requests = [json.loads(line[4:])["method"] for line in trace.read_text().splitlines() if line.startswith("rpc:")]
        assert [m for m in requests if m in ("AttachExisting", "Attach", "Capture")] == ["AttachExisting"] * 2, requests
        js("document.querySelector('#detach').click()")
        assert js("return document.querySelector('#terminal').hidden")
        print(f"PASS: Reopened the live terminal without Capture, echoed input and detached. ./{output}")
        return
    if real and "--stream" not in sys.argv:
        from tmux_fixture import tmux
        clients = tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.splitlines()
        assert len(clients) == 2
        children = [p for p in clients if subprocess.check_output(["ps", "-o", "ppid=", "-p", p], text=True).strip() == str(pid)]
        assert len(children) == 1
        def client_width():
            rows = tmux(server, "list-clients", "-F", "#{client_pid} #{client_width}", capture_output=True, text=True).stdout
            return int(dict(row.split() for row in rows.splitlines())[children[0]])
        before = client_width()
        js("document.querySelector('.terminal-surface').style.right = '110px'")
        wait("direct PTY resize", lambda: client_width() < before)
        print(f"PASS local PTY resize: {before} → {client_width()} columns")
        # No synthetic input, status updates or screen changes to wake a
        # blocked reader during the idle interval or after clicking Detach.
        time.sleep(2)
        print(f"Direct local tmux client {children[0]} is a child of preview {pid}; clients before detach: {clients}")
    js("document.querySelector('#detach').click()")
    assert js("return document.querySelector('#terminal').hidden")
    if real:
        return
    js("[...document.querySelectorAll('.row')].find(row => row.textContent.startsWith('Restore connection after sleep')).click()")
    wait("parked session detail", lambda: js("return !document.querySelector('#desktop-changes-open').disabled"))
    assert js("return document.querySelector('#terminal').hidden && document.querySelector('#inspector-review').disabled")
    js("document.querySelector('#desktop-changes-open').click()")
    wait("parked session diff", lambda: js("return document.querySelector('#desktop-changes').open"))
    wait("parked session patch", lambda: js("return document.querySelector('#desktop-changes').textContent.includes('restored')"))
    summary = js("return document.querySelector('#desktop-changes [data-basis]').textContent")
    assert "against main" in summary, summary
    changes = js("return document.querySelector('#desktop-changes').textContent")
    assert "reconnect.txt" in changes and "offline" in changes and "restored" in changes, changes
    image = Path(".build/mac-review/parked-diff.png")
    image.parent.mkdir(parents=True, exist_ok=True)
    image.write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
    js("document.querySelector('#desktop-changes [data-close]').click()")
    assert js("return !document.querySelector('#desktop-changes').open && document.querySelector('#terminal').hidden")
    print("PASS parked session: Review disabled, Changes shows the main comparison, Close returns without a terminal")
    js("""const field = document.querySelector('#search'); field.value='archive search';
        field.dispatchEvent(new Event('input', {bubbles: true}))""")
    wait("search filters rows", lambda: js("return document.querySelectorAll('.row').length === 1"))
    print("PASS watch, live selection, binary terminal output, echoed input, detach, parked selection, archived search")
    if "--forms" in sys.argv:
        js("document.querySelector('#new').click()")
        wait("new session form", lambda: js("return document.querySelector('#create-sheet').open"))
        # The form is a Vue v-model: a value counts only once its input event fires.
        fill = """const f=document.querySelector('#create-form');
          const fill=(name, value) => { f.elements[name].value=value; f.elements[name].dispatchEvent(new Event('input', {bubbles:true})); };"""
        js(fill + """fill('Prompt', 'Keep this task'); fill('Name', 'refused'); f.requestSubmit()""")
        wait("refusal restores draft", lambda: js("""return document.querySelector('#create-sheet').open &&
          document.querySelector('#create-form .error').textContent.includes('Fixture refused') &&
          document.querySelector('[name=Prompt]').value==='Keep this task'"""))
        Path(".build/create.png").write_bytes(base64.b64decode(command("GET", prefix + "/screenshot")))
        js(fill + """fill('Name', 'Port smoke session'); f.requestSubmit();
            const field=document.querySelector('#search'); field.value='Port smoke'; field.dispatchEvent(new Event('input', {bubbles:true}))""")
        wait("created session on watch", lambda: js("return document.querySelector('.row')?.textContent === 'Port smoke session'"))
        assert js("return !localStorage.getItem('prompt:local')")
        print("PASS create refusal, retained draft, successful retry, new session in Watch, cleared draft")
    if "--benchmark" in sys.argv:
        print(trace.read_text())


def main():
    if "--remote" in sys.argv:
        if len(sys.argv) != 3 or sys.argv[1] != "--remote" or not sys.argv[2]:
            raise SystemExit("Usage: python3 tests/mac_smoke.py --remote HOST:PORT")
        with tempfile.TemporaryDirectory(prefix="mmx-remote-", ignore_cleanup_errors=True) as directory:
            home = Path(directory)
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                port = probe.getsockname()[1]
            env = dict(os.environ, HOME=directory, CFFIXED_USER_HOME=directory,
                       MOOMUX_SOCKET=str(home / "missing.sock"), TAURI_WEBDRIVER_PORT=str(port))
            reset_window_frame()
            with subprocess.Popen([os.environ.get("MAC_SMOKE_BINARY", "target/debug/moomux-tauri")], env=env) as app:
                try:
                    smoke(port, app.pid, None, remote=sys.argv[2])
                finally:
                    app.terminate()
                    app.wait()
                    reset_window_frame()
        return
    if "--chat" in sys.argv and sys.argv[1:] != ["--chat"]:
        raise SystemExit("--chat requires the disposable demo core. Run it alone.")
    manage = "--manage" in sys.argv
    if manage and sys.argv[1:] != ["--manage"]:
        raise SystemExit("--manage requires the disposable demo core; run it alone")
    scratch_parent = Path(".build/mac-manage") if manage else Path(".build/keybar-test") if "--keybar" in sys.argv else Path("/tmp")
    scratch_parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="mmx-", dir=scratch_parent, ignore_cleanup_errors=True) as scratch, ExitStack() as stack:
        if manage or "--keybar" in sys.argv:
            # sockaddr_un cannot hold a deep worktree's absolute path.
            scratch = os.path.relpath(scratch)
        sock = str(Path(scratch) / "core.sock")
        trace = Path(scratch) / "trace"
        flags = [arg for arg in sys.argv[1:] if arg not in ("--forms", "--manage")]
        real_tmux = "--tmux" in flags
        if real_tmux:
            from tmux_fixture import start, tmux
            server = str(Path(scratch) / "tmux.sock")
            start(server)
            flags = ["--tmux-socket", server]
        reconnect = None
        agent_log = Path(scratch) / "agent-launches" if "--reconnect" in flags else None
        real = any(flag in flags for flag in ("--real-core", "--retention", "--paint", "--reconnect"))
        direct_detach = real and not any(flag in flags for flag in ("--retention", "--stream", "--paint", "--reconnect"))
        if real:
            from real_core import real_core
            from tmux_fixture import tmux
            server = stack.enter_context(real_core(scratch, sock, second="--retention" in flags, agent_log=agent_log))
            if direct_detach:
                tmux(server, "set-option", "-g", "status", "off")
                env = {k: v for k, v in os.environ.items() if k not in ("TMUX", "TMUX_PANE")}
                peer = subprocess.Popen(["tmux", "-S", server, "-C", "attach", "-t", "=trial"],
                                        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, env=env)
                stack.callback(peer.wait)
                stack.callback(peer.terminate)
                wait("independent client", lambda: str(peer.pid) in tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.splitlines())
        else:
            with trace.open("w") as log:
                core = subprocess.Popen([sys.executable, "tests/demo_core.py", sock, *flags], stdout=log)
        try:
            wait("demo socket", lambda: Path(sock).exists())
            if agent_log is not None:
                from reconnect_proxy import ReconnectProxy
                front = str(Path(scratch) / "preview.sock")
                reconnect = stack.enter_context(ReconnectProxy(front, sock))
                sock = front
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                port = probe.getsockname()[1]
            env = dict(os.environ, MOOMUX_SOCKET=sock, TAURI_WEBDRIVER_PORT=str(port))
            if real and "--stream" not in flags and reconnect is None:
                env["TMUX_TMPDIR"] = scratch
                env.pop("MOOMUX_STREAM_LOCAL", None)
            elif real:
                env["MOOMUX_STREAM_LOCAL"] = "1"
            else:
                # Demo sessions have no tmux target, so the app falls back to the core's
                # stream by itself. This run is the check that the fallback works.
                env.pop("MOOMUX_STREAM_LOCAL", None)
            # A scratch HOME keeps the dev build's saved window frame and WebKit storage out of the run.
            env.update(HOME=str(Path(scratch).resolve()), CFFIXED_USER_HOME=str(Path(scratch).resolve()))
            reset_window_frame()
            app = subprocess.Popen([os.environ.get("MAC_SMOKE_BINARY", "target/debug/moomux-tauri")], env=env)
            try:
                smoke(port, app.pid, trace, real, server if real else None, reconnect, agent_log)
                if direct_detach:
                    wait("only independent client remains", lambda: tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.splitlines() == [str(peer.pid)])
                    tmux(server, "has-session", "-t", "=trial")
                    print(f"PASS quiet local detach: peer PID {peer.pid} still attached; session trial alive")
                elif (real_tmux or real) and "--retention" not in flags and reconnect is None:
                    try:
                        wait("tmux detach", lambda: not tmux(server, "list-clients", capture_output=True).stdout)
                    except RuntimeError:
                        tmux(server, "list-clients", "-F", "#{client_pid} #{client_flags} #{session_name}")
                        print(subprocess.run(["lsof", "-a", "-p", str(app.pid), "-U"], capture_output=True, text=True).stdout)
                        raise
                    tmux(server, "has-session", "-t", "=trial")
                    print("PASS real tmux input/output, zero attached clients after detach, session still alive")
            finally:
                app.terminate()
                app.wait()
                reset_window_frame()
        finally:
            if not real:
                core.terminate()
                core.wait()
            if real_tmux:
                tmux(server, "kill-server")


if __name__ == "__main__":
    try:
        main()
    except NeedsPermission as reason:
        print(f"SKIP (needs a human): {reason}")
        sys.exit(77)
