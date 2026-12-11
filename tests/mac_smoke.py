"""Exercise the actual WKWebView, Rust client, and disposable echo pane.

    cargo build -p moomux-tauri --features desktop-webdriver,ghostty-trial   # after npm run build
    python3 tests/mac_smoke.py                 # xterm and native Ghostty against the demo core
    python3 tests/mac_smoke.py --forms         # also the New session form
    python3 tests/mac_smoke.py --manage        # row menu: rename, pin, archive
    python3 tests/mac_smoke.py --keybar        # key bar bytes in the WKWebView
    python3 tests/mac_smoke.py --drop-capture  # Reopen a live terminal when Capture drops its reply.
    python3 tests/mac_smoke.py --tmux | --real-core | --retention | --reconnect

`ghostty-trial` adds the renderer switch the native part uses. Set MAC_SMOKE_BINARY to test another
build. Each run uses a scratch HOME and resets the dev build's saved window frame. The native key goes
through a CGEvent when the terminal may post events (Accessibility), and otherwise through a probe
injected into the app (tests/mac_post_key.m). `--retention --ghostty` reads the terminal's accessibility
value and needs Accessibility permission; `--paint` (ScreenCaptureKit) needs Screen Recording. Without
them they print SKIP and exit 77.
`--remote HOST:PORT` runs against a real remote computer.
"""
import base64
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack
from urllib.request import Request, urlopen
from uuid import uuid4


def wait(description, check):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        try:
            if value := check():
                return value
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


def press_key(pid, key_tool=None, image=None):
    """Send one "a" to the app: a real CGEvent when this terminal may post events, else the
    in-process probe that main() injects (tests/mac_post_key.m)."""
    # Exit 2 means only the evidence screenshot failed (no Screen Recording permission).
    command = [str(key_tool)] if key_tool else ["swift", "tests/mac_key.swift"]
    code = subprocess.run([*command, str(pid), *([str(image)] if image else [])]).returncode
    if code == 3:
        os.kill(pid, signal.SIGUSR2)
    else:
        assert code in (0, 2), code


def manage_sessions(js, trace):
    old = "Restore connection after sleep"
    name = "Renamed parked session"

    # Row text carries state glyphs after the name, so match on the start.
    def row(label):
        return f"[...document.querySelectorAll('#sessions .row')].find(r => r.textContent.startsWith({json.dumps(label)}))"

    def open_menu(label):
        """Open the row's context menu, as a right click does."""
        js(f"""const r = {row(label)}; const b = r.getBoundingClientRect();
            r.dispatchEvent(new MouseEvent('contextmenu', {{bubbles: true, cancelable: true,
                clientX: b.x + 10, clientY: b.y + 5}}))""")
        assert js("return document.querySelector('.pilot-row-menu')?.getAttribute('aria-label')") == f"Actions for {label}"

    def items():
        return js("return [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')].map(i => i.textContent)")

    def twice(item):
        """Click a menu item twice in one tick: the menu closes on the first, so exactly one runs."""
        js(f"""const item = [...document.querySelectorAll('.pilot-row-menu [role=menuitem]')]
            .find(i => i.textContent === {json.dumps(item)});
            item.click(); item.click()""")
        wait("menu closed", lambda: js("return !document.querySelector('.pilot-row-menu')"))

    def pick(item):
        open_menu(name)
        assert item in items(), items()
        twice(item)

    assert "watch:open" in trace.read_text()
    open_menu(old)
    twice("Edit Session…")
    wait("edit loaded", lambda: js("return document.querySelector('#edit-session-sheet').open && !document.querySelector('#save-session-edit').disabled"))
    js(f"""const field = document.querySelector('#apple-session-fields [name=name]');
        field.value = {json.dumps(name)}; field.dispatchEvent(new Event('input', {{bubbles: true}}));
        const save = document.querySelector('#save-session-edit'); save.click(); save.click()""")
    wait("edit sheet closed", lambda: js("return !document.querySelector('#edit-session-sheet').open"))
    wait("renamed Watch row", lambda: js(f"return !!{row(name)} && !{row(old)}"))
    open_menu(name)
    assert "Pin to Top" in items(), items()
    twice("Pin to Top")

    def pinned():
        open_menu(name)
        if "Unpin" in items():
            js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")
            return True
        js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")
        return False

    wait("pinned Watch selection", pinned)
    open_menu(name)
    assert "Archive" in items(), items()
    twice("Archive")
    wait("archived row hidden", lambda: js(f"return !{row(name)} && document.querySelectorAll('#sessions .row').length === 3"))
    js("document.querySelector('#archived').click()")
    wait("archived row listed", lambda: js(f"return !!{row(name)}"))
    open_menu(name)
    assert "Unarchive" in items(), items()
    twice("Unarchive")
    js("document.querySelector('#archived').click()")
    wait("restored Watch row", lambda: js(f"return !!{row(name)} && document.querySelectorAll('#sessions .row').length === 4"))
    open_menu(name)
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
    # A renderer saved by an earlier run would make the first attach native.
    js("localStorage.setItem('macTerminalRenderer', 'web'); document.querySelector('#renderer').value = 'web'")
    if "--drop-capture" in sys.argv:
        js("""localStorage.setItem('xtermWebgl', 'false');
            document.querySelector('#mac-notes-sheet[open]')?.close();""")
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
        assert js("return !document.querySelector('#renderer').hidden")
        order = ["native", "web", "web", "native"] if "--native-first" in sys.argv else ["web", "native", "native", "web"]
        samples = {"web": [], "native": []}
        for renderer in order:
            # The select is Vue-bound: a bare .value assignment fires no change and switches nothing. After the
            # previous block's Detach, a single click on the selected row only selects it (the Swift app's rule);
            # a double-click attaches.
            js(f"const r=document.querySelector('#renderer'); r.value='{renderer}'; r.dispatchEvent(new Event('change')); "
               "const row=document.querySelector('.row'); row.click(); "
               "row.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}))")
            clients = lambda: tmux(server, "list-clients", "-F", "#{client_pid} #{client_termname} #{client_size}",
                                   capture_output=True).stdout.splitlines()
            try:
                wait("one attached benchmark client", lambda: len(clients()) == 1)
            except RuntimeError as error:
                raise RuntimeError(f"{error} ({renderer}): clients {clients()}, renderer "
                                   f"{js('return document.querySelector(\"#renderer\").value')}") from None
            if renderer == "web":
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
            print(f"{renderer} block: median={statistics.median(block):.2f} ms p95={sorted(block)[30]:.2f} ms")
            samples[renderer].extend(block)
            js("document.querySelector('#detach').click()")
            wait("benchmark detached", lambda: not tmux(server, "list-clients", capture_output=True).stdout)
        for name, values in samples.items():
            assert len(values) == 64
            print(f"{name}: n=64 median={statistics.median(values):.2f} ms p95={sorted(values)[60]:.2f} ms")
        Path(f".build/paint-{order[0]}-first.json").write_text(json.dumps(samples))
        return
    if retention:
        from tmux_fixture import tmux
        native = "--ghostty" in sys.argv
        if native:
            assert js("return !document.querySelector('#renderer').hidden")
            js("document.querySelector('#renderer').value = 'native'")
            key = Path(".build/mac-key")
            subprocess.run(["swiftc", "tests/mac_key.swift", "-o", key], check=True)
            image = Path(".build/ghost-retain.png")
        else:
            # The web retention check reads rendered text; WebGL draws it on a canvas.
            js("localStorage.setItem('xtermWebgl', 'false')")
        def position():
            return tmux(server, "display-message", "-p", "-t", "trial", "#{scroll_position}", capture_output=True, text=True).stdout.strip()
        def screen(target):
            return tmux(server, "capture-pane", "-p", "-t", target, capture_output=True, text=True).stdout
        def check_key(target, output):
            before = screen(target).rstrip()
            press_key(pid, key, output)
            try:
                wait(f"AppKit key in {target}", lambda: screen(target).rstrip() in (before + "a", before + "\na"))
            except RuntimeError:
                print("Screen tail before/after key:", repr(before[-120:]), repr(screen(target).rstrip()[-120:]))
                raise
        def choose(name):
            js(f"[...document.querySelectorAll('.row')].find(row => row.textContent === '{name}').click()")
        def clients():
            return dict(line.split() for line in tmux(server, "list-clients", "-F", "#{session_name} #{client_pid}", capture_output=True, text=True).stdout.splitlines())
        def contents():
            if native:
                # The Ghostty view's accessibility value is its parsed visible cells, so no OCR.
                read = subprocess.run([key, str(pid), "--text"], capture_output=True, text=True)
                if read.returncode == 3:
                    raise NeedsPermission("Native Ghostty text is read from its accessibility value. Run this from a "
                                          "terminal with Accessibility permission (System Settings > Privacy & "
                                          "Security > Accessibility).")
                return read.stdout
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
        if native:
            check_key("second", image)
        both = clients()
        assert both["trial"] == original and len(both) == 2
        choose("Terminal trial")
        wait("A restored", lambda: visible("Disposable echo"))
        assert clients() == both
        assert int(position()) == scroll
        if native:
            # Exit copy-mode via the fixture, without clicking the terminal
            # or otherwise moving the application's keyboard focus.
            tmux(server, "send-keys", "-t", "trial", "-X", "cancel")
            previous_b = screen("second")
            check_key("trial", ".build/ghost-key.png")
            assert screen("second") == previous_b and clients() == both
            print(f"PASS Ghostty A→B→A: original clients A={original}, B={both['second']}; scroll position {scroll} restored; AppKit key reached B before switching and only A after return")
            return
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
    if not real and "--tmux" not in sys.argv and js("return !document.querySelector('#renderer').hidden"):
        js("const r=document.querySelector('#renderer'); r.value='native'; r.dispatchEvent(new Event('change'))")
        # The renderer applies the next time a terminal attaches; the open one stays connected.
        js("document.querySelector('#detach').click()")
        wait("detached", lambda: js("return document.querySelector('#terminal').hidden"))
        js("document.querySelector('#attach').click()")
        wait("native-sized attach", lambda: trace.read_text().count("attach:0") == 2)
        if "--benchmark" in sys.argv:
            wait("native terminal benchmark", lambda: trace.read_text().count("DSR payload=") == 4)
        # Send one real AppKit key to this app's pid, never the frontmost app.
        press_key(pid)
        wait("Ghostty keyboard input on the same socket", lambda: "input:61" in trace.read_text())
        print("PASS Ghostty surface resize initiated attach; AppKit key reached core")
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
            probe = Path(scratch) / "post_key.dylib"
            subprocess.run(["clang", "-dynamiclib", "-fobjc-arc", "-framework", "AppKit",
                            "tests/mac_post_key.m", "-o", probe], check=True)
            env = dict(os.environ, MOOMUX_SOCKET=sock, TAURI_WEBDRIVER_PORT=str(port),
                       DYLD_INSERT_LIBRARIES=str(probe.resolve()))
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
