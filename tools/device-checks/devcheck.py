"""Shared helpers for the Ubuntu and Windows device checks (docs/device-checks.md).

Each check script imports this module first. It finds the repo from its own path, puts
tests/ on the import path (browser_fixture, demo_core, iphone_computers) and picks the
output folder: the script's first argument, else $DEVICE_CHECKS_OUT, else
.build/device-checks/<platform>/.
"""
import base64
import contextlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "tests"))
PROXY_VARIABLES = ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "no_proxy", "NO_PROXY")
OPENER = HERE / "opener.py"

# Checks E to I: what session 0's terminal shows and what waiting_core.py answers.
E_ROOT = "/demo/worktrees/render-trial/"
E_TEXT = E_ROOT + "check-e.txt"
E_TEXT_BODY = "Check E preview text\n"
E_URL = "https://example.invalid/moomux-check-e"
# The "+" must not survive into the temporary copy's name.
E_IMAGE = E_ROOT + "check+e.png"
E_COPY_NAME = "check_e.png"
E_PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
# Too large to preview: a local core reveals its folder instead (Ubuntu check I).
E_BIG = E_ROOT + "check-e-big.bin"
E_LINES = (E_TEXT, E_URL, E_IMAGE, E_BIG)
F_COPY = "Moomux check F copy"
H_PR = "https://github.com/example/moomux/pull/17"


def out_dir(platform):
    folder = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("DEVICE_CHECKS_OUT")
    out = Path(folder or REPO / ".build/device-checks" / platform).resolve()
    out.mkdir(parents=True, exist_ok=True)
    return out


def app_binary(name):
    return Path(os.environ.get("MOOMUX_APP") or REPO / "target/debug" / name).resolve()


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait(description, sample, timeout=15):
    deadline = time.monotonic() + timeout
    last = None
    while True:
        try:
            if value := sample():
                return value
        except OSError as error:
            last = error
        if time.monotonic() >= deadline:
            raise AssertionError(f"Timed out: {description}" + (f" ({last})" if last else ""))
        time.sleep(0.2)


def core_port(log):
    """The port a demo core printed to its log."""
    return wait("the core's port", lambda: re.search(r"^port:(\d+)$", log.read_text(), re.MULTILINE))[1]


def start_waiting_core(out, name, unix=None):
    """Starts waiting_core.py, on a Unix socket when given one, as a local core. Returns
    (process, log, trigger file, computer address); the address is None for a socket."""
    log, trigger = out / f"{name}.log", out / f"{name}-state.txt"
    trigger.unlink(missing_ok=True)
    core = subprocess.Popen([sys.executable, "-u", str(HERE / "waiting_core.py"), str(trigger),
                             *([str(unix)] if unix else [])],
                            stdout=log.open("w"), stderr=subprocess.STDOUT)
    if unix:
        wait("the core's socket", Path(unix).exists)
        return core, log, trigger, None
    return core, log, trigger, f"127.0.0.1:{core_port(log)}"


def within(description, sample, timeout=15):
    """wait(), but a timeout prints and returns None instead of raising."""
    try:
        return wait(description, sample, timeout)
    except AssertionError as error:
        print(error, flush=True)
        return None


def opened(log):
    """The targets the opener stub (opener.py) received, in order."""
    return log.read_text(encoding="utf-8").splitlines() if log.exists() else []


def report(name, results):
    """Prints the results and PASS or FAIL. Returns the exit code."""
    print(f"RESULTS {name}: {results}", flush=True)
    failed = [key for key, value in results.items() if value is not True]
    print(f"PASS {name}" if results and not failed else f"FAIL {name}: {failed}", flush=True)
    return 1 if failed or not results else 0


class Page:
    """A WebDriver session on the app's main page."""

    def __init__(self, port):
        self.port = port
        self.prefix = None

    def command(self, method, path, payload=None, timeout=120):
        data = None if payload is None else json.dumps(payload).encode()
        request = Request(f"http://127.0.0.1:{self.port}{path}", data,
                          {"Content-Type": "application/json"}, method=method)
        with urlopen(request, timeout=timeout) as reply:
            return json.load(reply)["value"]

    def open(self, capabilities):
        wait("the WebDriver server", lambda: self.command("GET", "/status") is not None, timeout=30)
        session = self.command("POST", "/session", {"capabilities": {"alwaysMatch": capabilities}})
        self.prefix = "/session/" + session["sessionId"]
        wait("the app page", lambda: self.js("return !!document.querySelector('#host')"), timeout=30)

    def close(self):
        if self.prefix:
            try:
                self.command("DELETE", self.prefix)
            except OSError:
                pass

    def js(self, script):
        return self.command("POST", self.prefix + "/execute/sync", {"script": script, "args": []})

    def connect(self, computer, row="1"):
        """Adds the computer through the chooser's form, as a user would, and opens it."""
        # As a user would: close What's New if it is up, open the chooser, then fill in its form.
        # The app only takes an address while the chooser is open.
        self.js("for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();"
                "if (!document.querySelector('#chooser').open) document.querySelector('#computer').click();")
        wait("the computer chooser", lambda: self.js("return document.querySelector('#chooser').open"))
        # The field is bound with v-model, which reads the value on `input`, as typing sends it.
        self.js(f"const host = document.querySelector('#host'); host.value = {json.dumps(computer)};"
                "host.dispatchEvent(new Event('input', { bubbles: true }));"
                "document.querySelector('#connection').requestSubmit()")
        try:
            wait("the saved computer", lambda: self.js(
                f"const row = document.querySelector('#computers [data-host=\"' + CSS.escape({json.dumps(computer)}) + '\"]');"
                "row?.click(); return !!row"))
        except AssertionError:
            print("connect state:", self.js(
                "return JSON.stringify({ chooser: document.querySelector('#chooser')?.open,"
                " dialogs: [...document.querySelectorAll('dialog[open]')].map(d => d.id),"
                " host: document.querySelector('#host')?.value, saved: localStorage.getItem('computers'),"
                " rows: [...document.querySelectorAll('#computers [data-host]')].map(r => r.dataset.host) })"), flush=True)
            raise
        self.sessions_shown(row)

    def sessions_shown(self, row="1"):
        """Waits for the session list. A local core opens it at launch, without connect()."""
        # row=None: any session row, for a real core, whose session ids are not the demo core's.
        selector = f'#sessions .row[data-session-id="{row}"]' if row else "#sessions .row"
        wait("the session list", lambda: self.js(f"return !!document.querySelector({json.dumps(selector)})"),
             timeout=30)
        time.sleep(1)
        # What's New, when it is up after an update, is a modal that would catch clicks and drops.
        self.js("document.querySelectorAll('dialog[open]').forEach(d => d.close())")

    def select(self, session):
        """Closes open dialogs, such as an alert, which make the pane inert, then clicks the
        session's row. Returns the visible pane's instance once it is attached."""
        self.js("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        self.dismiss_alerts()
        self.js(f"document.querySelector('#sessions .row[data-session-id={json.dumps(session)}]').click()")
        try:
            return self._attached(session)
        except AssertionError as error:
            state = self.js("return JSON.stringify({current: document.querySelector('#sessions .row[aria-current=true]')?.dataset.sessionId,"
                            " panes: [...document.querySelectorAll('.terminal-surface')].map(p => [p.dataset.instance, p.hasAttribute('inert')]),"
                            " dialogs: [...document.querySelectorAll('dialog[open]')].map(d => d.id || d.className),"
                            " inert: [...document.querySelectorAll('[inert]')].map(e => e.id || e.className).slice(0, 8)})")
            raise AssertionError(f"{error}: {state}") from None

    def _attached(self, session):
        return wait(f"session {session} attached", lambda: self.js(
            "const pane = document.querySelector('.terminal-surface:not([inert])');"
            f"return pane && document.querySelector('#sessions .row[aria-current=true]')?.dataset.sessionId === {json.dumps(session)}"
            " && pane.dataset.instance"))

    def selected(self):
        return self.js("return document.querySelector('#sessions .row[aria-current=true]')?.dataset.sessionId ?? null")

    def watch_drops(self):
        """Records the page's drag events and Tauri's drag-drop event in window.__dropSeen."""
        self.js("window.__dropSeen = []; for (const t of ['dragenter','dragover','drop']) "
                "document.addEventListener(t, e => window.__dropSeen.push(t + ':' + [...(e.dataTransfer?.types ?? [])].join('|')"
                " + ':files=' + (e.dataTransfer?.files?.length ?? 0)), true);"
                "window.__TAURI__?.event?.listen('tauri://drag-drop', e => window.__dropSeen.push('tauri:' + JSON.stringify(e.payload)));")

    def pane_centre(self):
        """The visible terminal pane's centre in CSS pixels, and the device pixel ratio."""
        return self.js("const r = document.querySelector('.terminal-surface:not([inert])').getBoundingClientRect();"
                       "return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio]")

    def text_point(self, text):
        """The centre of the third character of `text` in the visible terminal, in CSS pixels,
        and the device pixel ratio. None while the terminal does not show it."""
        return self.js(
            f"const want = {json.dumps(text)};"
            "for (const row of document.querySelectorAll('.terminal-surface:not([inert]) .xterm-rows > div')) {"
            "  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT), nodes = []; let full = '';"
            "  while (walker.nextNode()) { nodes.push([walker.currentNode, full.length]); full += walker.currentNode.data; }"
            "  const at = full.indexOf(want); if (at < 0) continue;"
            "  for (const [node, start] of nodes) if (at + 2 < start + node.data.length) {"
            "    const range = document.createRange(); range.setStart(node, at + 2 - start); range.setEnd(node, at + 3 - start);"
            "    const r = range.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio];"
            "  }"
            "} return null;")

    def row_point(self, session):
        """The centre of the session's row, in CSS pixels, and the device pixel ratio."""
        return self.js(f"const r = document.querySelector('#sessions .row[data-session-id={json.dumps(session)}]')"
                       ".getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio]")

    def type_terminal(self, text):
        """Sends keys to the visible terminal through WebDriver. Enter is \\ue007."""
        element = self.command("POST", self.prefix + "/element", {
            "using": "css selector", "value": ".terminal-surface:not([inert]) .xterm-helper-textarea"})
        self.command("POST", f"{self.prefix}/element/{next(iter(element.values()))}/value", {"text": text})

    def dismiss_alerts(self):
        """Presses OK on the shared alert (a Reka dialog, not a native <dialog>). Closing it any other
        way leaves the terminal pane hidden, because the alert's own close hands the pane back."""
        self.js("document.querySelectorAll('[role=dialog], [role=alertdialog]').forEach(d => "
                "[...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'OK')?.click())")
        wait("the alerts closed", lambda: self.js(
            "return !document.querySelector('[role=dialog], [role=alertdialog]')"), timeout=5)

    def alert_text(self):
        return self.js("return [...document.querySelectorAll('dialog[open], .alert, [role=alert], [role=dialog], [role=alertdialog]')]"
                       ".map(e => e.textContent.trim()).filter(Boolean).join(' | ')")


def save_requests(core_log):
    return [line for line in core_log.read_text().splitlines() if '"SaveFile"' in line]


def check_a(page, computer, shot, open_external):
    """Check A: the session browser goes through the computer's proxy, keeps each session's
    cookies apart and drops ended sessions. A demo core stands in for the remote computer, and
    this process stands in for its dev-server proxy on 127.0.0.1:45877. Returns the results."""
    from browser_fixture import PROXY_PORT, Proxy, Site, serve

    site = serve(0, Site)
    proxy = serve(PROXY_PORT, Proxy)
    page_url = f"http://localhost:{site.server_address[1]}/"
    results = {}

    def browse(session, set_cookie=None):
        """Opens the session's browser. Returns the cookie the test page saw and whether the
        browser came through the proxy."""
        instance = page.select(session)
        before, proxied = len(Site.reports), len(Proxy.requests)
        url = page_url + (f"?set={set_cookie}" if set_cookie else "")
        # The pane shows before its attach lands in Rust; until then mac_browser refuses it.
        wait(f"session {session}'s browser", lambda: page.js(
            f"return window.__TAURI_INTERNALS__.invoke('mac_browser', {json.dumps({'instance': instance, 'url': url})})"
            ".then(() => true, () => false)"))
        try:
            wait(f"session {session}'s page report", lambda: len(Site.reports) > before, timeout=20)
        finally:
            print(f"A: session {session} {url}: proxy lines {Proxy.requests[proxied:]}, "
                  f"reports {Site.reports[before:]}", flush=True)
        host = f"localhost:{site.server_address[1]}"
        return Site.reports[-1], any(host in line for line in Proxy.requests[proxied:])

    try:
        first, via_proxy = browse("0", set_cookie="A")
        time.sleep(1)
        shot("a-browser")
        results["A0 current URL reaches the default browser"] = open_external(page_url)
        # Only the first visit must open a proxy connection: later ones may reuse it.
        results["A1 proxy"] = via_proxy
        results["A2 session 0 sets A"] = first == "A"
        results["A3 session 1 sees none"] = browse("1")[0] == "none"
        results["A4 session 0 keeps A"] = browse("0")[0] == "A"
        # Session 0 ends: its window closes and its store goes.
        page.js(f"return window.__TAURI_INTERNALS__.invoke('sweep_phone_browsers', "
                f"{json.dumps({'host': computer, 'sessions': ['1']})})")
        results["A5 new session 0 sees none after sweep"] = browse("0")[0] == "none"
        shot("a-after-sweep")
        results["A6 session 1 still none"] = browse("1")[0] == "none"
        instance = page.select("1")
        failed = "http://localhost:1/unavailable"
        page.js(f"return window.__TAURI_INTERNALS__.invoke('mac_browser', "
                f"{json.dumps({'instance': instance, 'url': failed})})")
        time.sleep(1)
        results["A7 failed URL reaches the default browser"] = open_external(failed)
    except AssertionError as error:
        print(f"A: {error}", flush=True)
        results["A error"] = repr(error)
    finally:
        proxy.shutdown()
        site.shutdown()
    return results


def check_e(page, ctrl_click, log, shot, image_opener=contextlib.nullcontext):
    """Check E: Ctrl-click, with real input, on a text file path, a web link and an image path
    in session 0's terminal (a remote computer). ctrl_click(x, y, ratio) clicks a CSS point of the
    page. `log` is the opener stub's log. image_opener() is a context around the image click that
    routes the image to the stub. Returns the results."""
    results = {}
    page.select("0")
    wait("check E's lines in session 0", lambda: page.text_point(E_IMAGE), timeout=20)
    ctrl_click(*page.text_point(E_TEXT))
    results["E1 text file in the preview"] = bool(within("the text preview", lambda: page.js(
        "return document.querySelector('#file-sheet[open] #file-content')?.textContent") == E_TEXT_BODY))
    shot("e-text-preview")
    page.js("document.querySelector('#file-back')?.click()")
    page.select("0")
    time.sleep(1)
    ctrl_click(*page.text_point(E_URL))
    results["E2 web link reaches the opener"] = bool(within("the URL at the opener", lambda: E_URL in opened(log)))
    with image_opener():
        ctrl_click(*page.text_point(E_IMAGE))
        copy = within("the image copy at the opener", lambda: next(
            (Path(line) for line in opened(log) if line.endswith(E_COPY_NAME)), None))
    print(f"E: opener received: {opened(log)}", flush=True)
    print(f"E: alert text: {page.alert_text()!r}", flush=True)
    shot("e-after")
    results["E3 image copy has a safe name in the temp folder"] = bool(copy) and copy.name == E_COPY_NAME and \
        copy.parent.name.startswith("moomux-copy-") and os.path.samefile(copy.parent.parent, tempfile.gettempdir())
    results["E3 image copy has the image's bytes"] = bool(copy) and copy.read_bytes() == E_PNG
    return results


def check_f(page, core_log, read_clipboard, pastes):
    """Check F: an OSC 52 copy from session 0 reaches the system clipboard. The core sends it
    when the terminal sends Enter. read_clipboard() returns the system clipboard's text. Each
    paste(text) in `pastes` puts text on the clipboard and presses paste keys in the terminal;
    what reaches the core is evidence only. Returns the results."""
    page.select("0")
    page.type_terminal("")
    copied = within("the copy on the system clipboard", lambda: read_clipboard() == F_COPY)
    print(f"F: clipboard: {read_clipboard()!r}", flush=True)
    for paste in pastes:
        before = len(core_log.read_text())
        paste("check-f-paste")
        time.sleep(2)
        sent = [bytes.fromhex(line[6:]) for line in core_log.read_text()[before:].splitlines()
                if line.startswith("input:")]
        print(f"F: evidence: {paste.__doc__}: the core received {sent}", flush=True)
    return {"F OSC 52 copy reaches the system clipboard": bool(copied)}


def check_g(page, family):
    """Check G: the system font list (font-kit) has the platform's terminal font."""
    fonts = page.js("return window.__TAURI_INTERNALS__.invoke('list_font_families')") or []
    print(f"G: {len(fonts)} font families; {family!r} {'is' if family in fonts else 'is not'} one", flush=True)
    return {f"G font list has {family}": family in fonts}


def check_h(page, log):
    """Check H: with a mergeright: handler registered before the app started, the inspector shows
    MergeRight, and its button sends mergeright://open?url=<the PR> to the opener. Windows'
    opener adds a "/" before the "?", so the rule compares the parts."""
    from urllib.parse import parse_qs, urlsplit

    def is_link(line):
        parts = urlsplit(line)
        return (parts.scheme, parts.netloc, parts.path) in {("mergeright", "open", ""), ("mergeright", "open", "/")} \
            and parse_qs(parts.query).get("url") == [H_PR]
    page.select("0")
    page.js("document.querySelector('#detach').click()")
    shown = within("the MergeRight button", lambda: page.js(
        "const b = document.querySelector('#inspector-mergeright'); return !!b && !b.hidden && !!b.offsetParent"))
    if shown:
        page.js("document.querySelector('#inspector-mergeright').click()")
    reached = within("the MergeRight link at the opener", lambda: any(map(is_link, opened(log))))
    print(f"H: opener received: {opened(log)}", flush=True)
    return {"H MergeRight detected": bool(shown), "H MergeRight link reaches the opener": bool(reached)}


def check_j(page, core_log, click, press):
    """Check J: Ctrl shortcuts as real key presses in the real webview. click(x, y, ratio) clicks
    a CSS point; press(name) presses ctrl+equal, ctrl+0, ctrl+comma, ctrl+r or ctrl+pagedown.
    Returns the results."""
    results = {}
    page.select("0")
    size = "return localStorage.getItem('desktopTerminalFontSize')"
    click(*page.pane_centre())
    before = page.js(size)
    press("ctrl+equal")
    results["J Ctrl+= zooms the terminal"] = bool(within("a larger terminal font", lambda: page.js(size) != before, 5))
    print(f"J: terminal font size {before} -> {page.js(size)}", flush=True)
    press("ctrl+0")
    # These keys work outside the terminal. A click on a row focuses the terminal, so move the
    # focus to the selected row.
    focus_row = "document.querySelector('#sessions .row[aria-current=true]').focus()"
    page.js(focus_row)
    press("ctrl+comma")
    results["J Ctrl+, opens Settings"] = bool(within("Settings", lambda: page.js(
        "return document.querySelector('#settings-sheet').open"), 5))
    # Done, not close(): Done also shows the terminal pane again.
    page.js("[...document.querySelectorAll('#settings-sheet button')].find(b => b.textContent.trim() === 'Done')?.click()")
    # Ctrl+R is the app's Refresh, never the webview's reload.
    page.js(focus_row)
    page.js("window.__checkJ = true")
    press("ctrl+r")
    time.sleep(2)
    results["J Ctrl+R keeps the page"] = page.js("return window.__checkJ === true") is True
    # Ctrl+PageDown, also inside the terminal: the next tmux window. The demo core has no
    # SelectWindow, so the app shows an "unknown method" alert; the request is the rule.
    click(*page.pane_centre())
    before = len(core_log.read_text())
    press("ctrl+pagedown")
    results["J Ctrl+PageDown asks for the next tmux window"] = bool(within("SelectWindow at the core", lambda: re.search(
        r'"method": "SelectWindow".*"delta": 1|"delta": 1.*"method": "SelectWindow"', core_log.read_text()[before:]), 5))
    return results
