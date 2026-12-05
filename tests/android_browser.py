"""Check that the Android in-app browser keeps each session's cookies apart and drops ended sessions.

    python3 tests/android_browser.py --serial emulator-5554

Requires adb, node and a disposable emulator with the debug app installed
(tools/dev-install.sh). It clears the app's data. No core is needed: the script
stands in for the core's dev-server proxy on the host's 127.0.0.1:45877, which
the emulator reaches as 10.0.2.2, and sends the page's own preview-bridge
messages through WebView DevTools.
"""
import argparse
import http.server
import json
from pathlib import Path
import re
import subprocess
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET

PACKAGE = "app.moomux.Moomux"
COMPUTER = "10.0.2.2:7777"  # BrowserActivity proxies through 10.0.2.2:45877
PROXY_PORT = 45877
SCRATCH = Path(".build/android-browser")

# The page sets a cookie when asked to, then reports the cookie it sees.
PAGE = b"""<!doctype html><meta name=viewport content="width=device-width"><body style="font:28px sans-serif">
<script>
const set = new URLSearchParams(location.search).get("set");
if (set) document.cookie = "who=" + set + "; max-age=86400; path=/";
const who = (document.cookie.match(/who=([^;]+)/) || [])[1] || "none";
document.body.textContent = "cookie who = " + who;
fetch("/report?who=" + who);
</script>"""

# Evaluates one bridge message in the app's page and prints the reply.
BRIDGE = """
const [port, message] = process.argv.slice(-2);
const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(pages.find(p => p.url.includes("tauri.localhost")).webSocketDebuggerUrl);
await new Promise(resolve => ws.addEventListener("open", resolve, { once: true }));
const expression = `new Promise((resolve, reject) => {
  const bridge = window.moomuxAndroidTerminalPreview, before = bridge.onmessage;
  setTimeout(() => reject(Error("no reply")), 10000);
  bridge.onmessage = event => { bridge.onmessage = before; resolve(event.data); };
  bridge.postMessage(JSON.stringify({ id: 1e6, ...${message} }));
})`;
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true } }));
ws.addEventListener("message", ({ data }) => {
  const reply = JSON.parse(data);
  if (reply.id !== 1) return;
  console.log(reply.result?.result?.value ?? JSON.stringify(reply));
  process.exit(0);
});
"""


def serve(port, handler):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class Site(http.server.BaseHTTPRequestHandler):
    reports = []

    def do_GET(self):
        if self.path.startswith("/report?who="):
            Site.reports.append(self.path.split("=", 1)[1])
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(PAGE)))
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *args):
        pass


class Proxy(http.server.BaseHTTPRequestHandler):
    """Plain-http GET only: enough for the core's proxy in this check."""

    def do_GET(self):
        if not self.path.startswith("http://"):
            self.send_error(400)
            return
        headers = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "proxy-connection")}
        with urllib.request.urlopen(urllib.request.Request(self.path, headers=headers), timeout=10) as reply:
            body = reply.read()
            self.send_response(reply.status)
            for key, value in reply.getheaders():
                if key.lower() not in ("connection", "content-length", "transfer-encoding"):
                    self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class Emulator:
    def __init__(self, adb, serial):
        self.command = [adb, "-s", serial]

    def run(self, *args):
        return subprocess.check_output([*self.command, *args], timeout=30).decode()

    def top(self):
        match = re.search(r"topResumedActivity=ActivityRecord\{[^}]+}", self.run("shell", "dumpsys", "activity", "activities"))
        return match[0] if match else ""

    def prefs(self):
        try:
            tree = ET.fromstring(self.run("shell", "run-as", PACKAGE, "cat", "shared_prefs/browser.xml"))
        except subprocess.CalledProcessError:
            return {}, set()
        values = {node.get("name"): node.text for node in tree.iter("string") if node.get("name")}
        pending = {item.text for group in tree.iter("set") if group.get("name") == "pending" for item in group}
        return values, pending


def wait(description, sample, matches=bool, timeout=15):
    deadline = time.monotonic() + timeout
    while True:
        value = sample()
        if matches(value):
            return value
        if time.monotonic() >= deadline:
            raise AssertionError(f"Expected {description}; got {value!r}")
        time.sleep(0.2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--adb", default="adb")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("Use a disposable emulator serial")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    emulator = Emulator(args.adb, args.serial)
    site = serve(0, Site)
    proxy = serve(PROXY_PORT, Proxy)
    page = f"http://localhost:{site.server_address[1]}/"

    emulator.run("shell", "pm", "clear", PACKAGE)
    # Otherwise the permission prompt covers the app.
    emulator.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    emulator.run("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    pid = wait("the app process", lambda: emulator.run("shell", "pidof", PACKAGE).strip())
    socket = f"webview_devtools_remote_{pid}"
    wait(socket, lambda: socket in emulator.run("shell", "cat", "/proc/net/unix"))
    devtools = emulator.run("forward", "tcp:0", f"localabstract:{socket}").strip()

    def bridge(message):
        reply = subprocess.check_output(["node", "--input-type=module", "-e", BRIDGE, devtools, json.dumps(message)],
                                        text=True, timeout=30)
        assert '"error"' not in reply, f"{message}: {reply}"

    def browse(session, set_cookie=None):
        """Opens the session's browser and returns the cookie the page saw."""
        before = len(Site.reports)
        url = page + (f"?set={set_cookie}" if set_cookie else "")
        bridge({"browser": {"host": COMPUTER, "session": session, "url": url}})
        wait("the page's report", lambda: len(Site.reports) > before)
        Path(SCRATCH / f"{len(Site.reports)}-{session}.png").write_bytes(
            subprocess.check_output([*emulator.command, "exec-out", "screencap", "-p"]))
        emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
        wait("the app back in front", emulator.top, lambda top: ".MainActivity" in top)
        return Site.reports[-1]

    def live(*sessions):
        bridge({"sweep": {"host": COMPUTER, "sessions": list(sessions)}})

    def restart_browser():
        browser = emulator.run("shell", "pidof", f"{PACKAGE}:browser").strip()
        if browser:
            emulator.run("shell", "run-as", PACKAGE, "kill", browser)
        wait("the browser process gone", lambda: subprocess.run(
            [*emulator.command, "shell", "pidof", f"{PACKAGE}:browser"], capture_output=True).returncode != 0)

    try:
        def ready():
            try:
                bridge({"probe": "mergeright"})
                return True
            except (subprocess.CalledProcessError, AssertionError):
                return False
        wait("the page's preview bridge", ready, timeout=30)
        live("A", "B")
        assert browse("A", set_cookie="A") == "A"
        assert browse("B") == "none", "Session B saw session A's cookie"
        assert browse("A") == "A", "Session A lost its own cookie"

        # A ends while the browser process still has its profile loaded: WebView will not
        # delete it yet, but a new session A must not reopen it.
        live("B")
        browse("B")
        values, pending = emulator.prefs()
        assert f"profile:{COMPUTER}|A" not in values and len(pending) == 1, (values, pending)
        assert browse("A") == "none", "A new session A reopened the ended session's cookies"

        # A fresh browser process deletes every ended session's profile.
        live("B")
        restart_browser()
        browse("B")
        values, pending = emulator.prefs()
        assert set(values) == {f"profile:{COMPUTER}|B", f"last:{values[f'profile:{COMPUTER}|B']}"} and not pending, \
            (values, pending)
    finally:
        emulator.run("forward", "--remove", f"tcp:{devtools}")
        proxy.shutdown()
        site.shutdown()
    print(f"PASS: per-session browser profiles and the sweep; screenshots in {SCRATCH}")


if __name__ == "__main__":
    main()
