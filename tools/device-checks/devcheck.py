"""Shared helpers for the Ubuntu and Windows device checks (docs/device-checks.md).

Each check script imports this module first. It finds the repo from its own path, puts
tests/ on the import path (browser_fixture, demo_core, iphone_computers) and picks the
output folder: the script's first argument, else $DEVICE_CHECKS_OUT, else
.build/device-checks/<platform>/.
"""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "tests"))
PROXY_VARIABLES = ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "no_proxy", "NO_PROXY")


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


def start_waiting_core(out, name):
    """Starts waiting_core.py. Returns (process, log, trigger file, computer address)."""
    log, trigger = out / f"{name}.log", out / f"{name}-state.txt"
    trigger.unlink(missing_ok=True)
    core = subprocess.Popen([sys.executable, "-u", str(HERE / "waiting_core.py"), str(trigger)],
                            stdout=log.open("w"), stderr=subprocess.STDOUT)
    return core, log, trigger, f"127.0.0.1:{core_port(log)}"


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

    def connect(self, computer):
        """Adds the computer through the chooser's form, as a user would, and opens it."""
        self.js(f"document.querySelector('#host').value = {json.dumps(computer)};"
                "document.querySelector('#connection').requestSubmit()")
        wait("the saved computer", lambda: self.js(
            f"const row = document.querySelector('#computers [data-host=\"' + CSS.escape({json.dumps(computer)}) + '\"]');"
            "row?.click(); return !!row"))
        wait("the session list", lambda: self.js(
            "return !!document.querySelector('#sessions .row[data-session-id=\"1\"]')"), timeout=30)
        time.sleep(1)
        # A first launch opens What's New, a modal that would catch clicks and drops.
        self.js("document.querySelectorAll('dialog[open]').forEach(d => d.close())")

    def select(self, session):
        """Clicks the session's row. Returns the visible pane's instance once it is attached."""
        self.js(f"document.querySelector('#sessions .row[data-session-id={json.dumps(session)}]').click()")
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

    def alert_text(self):
        return self.js("return [...document.querySelectorAll('dialog[open], .alert, [role=alert]')]"
                       ".map(e => e.textContent.trim()).filter(Boolean).join(' | ')")


def save_requests(core_log):
    return [line for line in core_log.read_text().splitlines() if '"SaveFile"' in line]


def check_a(page, computer, shot):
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
    except AssertionError as error:
        print(f"A: {error}", flush=True)
        results["A error"] = repr(error)
    finally:
        proxy.shutdown()
        site.shutdown()
    return results
