"""Check that the Mac's session browser keeps each session's cookies apart and drops ended sessions.

    cargo build -p moomux-tauri --features desktop-webdriver   # after npm run build
    python3 tests/mac_browser.py [path/to/moomux-tauri]

The app runs with a scratch HOME, so it never touches your own Moomux data. A demo core on
127.0.0.1 stands in for a remote computer, and the script stands in for that computer's
dev-server proxy on 127.0.0.1:45877. It drives the page over the debug WebDriver plugin and
reads results from the test page's own reports, so it needs no OCR.
"""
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

from browser_fixture import PROXY_PORT, Proxy, Site, serve
from iphone_computers import fixture
from mac_smoke import dismiss_whats_new, reset_window_frame

SCRATCH = Path(".build/mac-browser")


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


def window(pid, path):
    """Captures the app's frontmost titled window other than the main one: the browser."""
    script = f"""ObjC.import('CoreGraphics');
      const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)));
      const mine = list.filter(w => w.kCGWindowOwnerPID === {pid} && w.kCGWindowLayer === 0);
      mine.length > 1 ? mine[0].kCGWindowNumber : ''"""
    wid = subprocess.run(["osascript", "-l", "JavaScript", "-e", script], capture_output=True, text=True).stdout.strip()
    if wid:
        time.sleep(1)
        subprocess.run(["screencapture", "-x", "-o", f"-l{wid}", path], check=True)


def main():
    binary = sys.argv[1] if len(sys.argv) > 1 else "target/debug/moomux-tauri"
    SCRATCH.mkdir(parents=True, exist_ok=True)
    site = serve(0, Site)
    proxy = serve(PROXY_PORT, Proxy)
    page = f"http://localhost:{site.server_address[1]}/"
    with tempfile.TemporaryDirectory(dir=SCRATCH) as home, fixture("127.0.0.1", "core", SCRATCH, port=0) as core:
        port = re.search(r"^port:(\d+)$", core.log.read_text(), re.MULTILINE)[1]
        computer = f"127.0.0.1:{port}"
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            driver_port = probe.getsockname()[1]
        home = str(Path(home).resolve())
        env = dict(os.environ, HOME=home, CFFIXED_USER_HOME=home, TAURI_WEBDRIVER_PORT=str(driver_port),
                   MOOMUX_SOCKET=str(Path(home) / "no-local-core.sock"))
        reset_window_frame()
        app = subprocess.Popen([binary], env=env)
        try:
            def command(method, path, payload=None):
                data = None if payload is None else json.dumps(payload).encode()
                request = Request(f"http://127.0.0.1:{driver_port}{path}", data,
                                  {"Content-Type": "application/json"}, method=method)
                with urlopen(request, timeout=20) as reply:
                    return json.load(reply)["value"]

            wait("driver startup", lambda: command("GET", "/status")["ready"])
            session = command("POST", "/session", {"capabilities": {"alwaysMatch": {
                "wdio:tauriServiceOptions": {"windowLabel": "main"}}}})
            prefix = "/session/" + session["sessionId"]

            def js(script):
                return command("POST", prefix + "/execute/sync", {"script": script, "args": []})

            # The remote computer, as if paired.
            wait("the app page", lambda: js("return document.readyState === 'complete'"), timeout=30)
            # Add the remote computer through the chooser's form, as a user would. A reload would
            # leave the WebDriver session waiting on the old page.
            wait("computer controls", lambda: js("return !!document.querySelector('#computer')?.onclick"))
            dismiss_whats_new(js)
            js("const chooser = document.querySelector('#chooser'); if (!chooser.open) document.querySelector('#computer').click()")
            wait("computer chooser", lambda: js("return document.querySelector('#chooser').open"))
            js(f"document.querySelector('#host').value = {json.dumps(computer)}; document.querySelector('#host').dispatchEvent(new Event('input'));"
               "document.querySelector('#connection').requestSubmit()")
            wait("the saved computer", lambda: js(
                f"const row = document.querySelector('#computers [data-host=\"' + CSS.escape({json.dumps(computer)}) + '\"]');"
                "row?.click(); return !!row"))
            try:
                wait("the session list", lambda: js("return !!document.querySelector('#sessions .row[data-session-id=\"1\"]')"), timeout=30)
            except AssertionError:
                print(js("return [innerWidth, [...document.querySelectorAll('dialog[open]')].map(d => d.id), document.body.innerText.slice(0, 600)]"))
                raise

            def browse(session, set_cookie=None):
                """Attaches the session, opens its browser and returns the cookie the page saw."""
                js(f"document.querySelector('#sessions .row[data-session-id={json.dumps(session)}]').click()")
                # The visible pane's opaque instance, which mac_browser takes.
                instance = wait(f"session {session} attached", lambda: js(
                    "const pane = document.querySelector('.terminal-surface:not([inert])');"
                    f"return pane && document.querySelector('#sessions .row[aria-current=true]')?.dataset.sessionId === {json.dumps(session)}"
                    " && pane.dataset.instance"))
                before = len(Site.reports)
                url = page + (f"?set={set_cookie}" if set_cookie else "")
                # The pane shows before its attach lands in Rust; until then mac_browser refuses it.
                wait(f"session {session}'s browser", lambda: js(
                    f"return window.__TAURI_INTERNALS__.invoke('mac_browser', {json.dumps({'instance': instance, 'url': url})})"
                    ".then(() => true, () => false)"))
                wait(f"session {session}'s page report", lambda: len(Site.reports) > before)
                return Site.reports[-1]

            def live(*sessions):
                js(f"return window.__TAURI_INTERNALS__.invoke('sweep_phone_browsers', "
                   f"{json.dumps({'host': computer, 'sessions': list(sessions)})})")

            assert browse("0", set_cookie="A") == "A"
            if shot := os.environ.get("MAC_BROWSER_SHOT"):
                window(app.pid, shot)
            assert browse("1") == "none", "Session 1 saw session 0's cookie"
            assert browse("0") == "A", "Session 0 lost its own cookie"
            # Session 0 ends: its window closes and its store is unlinked at once.
            live("1")
            assert browse("0") == "none", "A new session 0 reopened the ended session's cookies"
            assert browse("1") == "none"
        finally:
            app.terminate()
            app.wait()
            proxy.shutdown()
            site.shutdown()
    print(f"PASS: Mac session browser per-session stores and sweep; reports {Site.reports}")


if __name__ == "__main__":
    main()
