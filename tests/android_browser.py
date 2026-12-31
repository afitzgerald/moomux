"""Check that the Android in-app browser keeps each session's cookies apart and drops ended sessions,
and that terminal links and PDF copies follow the shared Rust rules (web_url.rs, safe_name.rs).

    python3 tests/android_browser.py --serial emulator-5554

Requires adb, node and a disposable emulator with the debug app installed
(tools/dev-install.sh). It clears the app's data. No core is needed: the script
stands in for the core's dev-server proxy on the host's 127.0.0.1:45877, which
the emulator reaches as 10.0.2.2, and sends the page's own preview-bridge
messages through WebView DevTools.
"""
import argparse
import base64
import json
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

from browser_fixture import PROXY_PORT, Proxy, Site, serve, wait

PACKAGE = "app.moomux.Moomux"
COMPUTER = "10.0.2.2:7777"  # BrowserActivity proxies through 10.0.2.2:45877
SCRATCH = Path(".build/android-browser")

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

    def ui(self):
        self.run("shell", "uiautomator", "dump", "/sdcard/window.xml")
        return ET.fromstring(self.run("shell", "cat", "/sdcard/window.xml"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--adb", default="adb")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("Use a disposable emulator serial")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    emulator = Emulator(args.adb, args.serial)
    def back_to_main():
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            top = emulator.top()
            if ".MainActivity" in top:
                return
            if ".CaptureActivity" in top or "PdfViewerActivity" in top:
                emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
            time.sleep(0.3)
        raise AssertionError(f"Expected the app back in front; got {emulator.top()!r}")

    site = serve(0, Site)
    proxy = serve(PROXY_PORT, Proxy)
    page = f"http://localhost:{site.server_address[1]}/"

    emulator.run("shell", "pm", "clear", PACKAGE)
    # Otherwise the permission prompt covers the app.
    emulator.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
    emulator.run("shell", "pm", "grant", PACKAGE, "android.permission.CAMERA")
    emulator.run("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    pid = wait("the app process", lambda: emulator.run("shell", "pidof", PACKAGE).strip())
    socket = f"webview_devtools_remote_{pid}"
    wait(socket, lambda: socket in emulator.run("shell", "cat", "/proc/net/unix"))
    devtools = emulator.run("forward", "tcp:0", f"localabstract:{socket}").strip()

    def bridge(message, refused=False):
        reply = subprocess.check_output(["node", "--input-type=module", "-e", BRIDGE, devtools, json.dumps(message)],
                                        text=True, timeout=30)
        assert ('"error"' in reply) == refused, f"{message}: {reply}"
        return json.loads(reply)

    def browse(session, set_cookie=None):
        """Opens the session's browser and returns the cookie the page saw."""
        before = len(Site.reports)
        url = page + (f"?set={set_cookie}" if set_cookie else "")
        bridge({"browser": {"host": COMPUTER, "session": session, "url": url}})
        wait("the page's report", lambda: len(Site.reports) > before)
        Path(SCRATCH / f"{len(Site.reports)}-{session}.png").write_bytes(
            subprocess.check_output([*emulator.command, "exec-out", "screencap", "-p"]))
        if set_cookie == "A":
            button = next(node for node in emulator.ui().iter("node")
                          if node.get("content-desc") == "Open in Default Browser")
            assert button.get("enabled") == "true", "The external opener is disabled on a loaded page"
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", button.get("bounds")))
            emulator.run("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
            wait("the system browser in front", emulator.top, lambda top: "com.android.chrome" in top)
            emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
            wait("the in-app browser back in front", emulator.top, lambda top: ".BrowserActivity" in top)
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
        # The shell sees all handlers. A missing manifest query can hide an installed
        # MergeRight from the app even when Android can launch it.
        handler = emulator.run("shell", "cmd", "package", "resolve-activity", "--brief",
                               "--user", "current", "-a", "android.intent.action.VIEW",
                               "-d", "mergeright://open")
        assert bridge({"probe": "mergeright"})["installed"] == ("/" in handler), handler
        back_to_main()

        # web_url.rs refuses what the iPhone refuses, before any app opens.
        for url in ["https://user@example.test/", "javascript:alert(1)", "https://example.test/a b"]:
            bridge({"url": url}, refused=True)
            bridge({"browser": {"host": COMPUTER, "session": "A", "url": url}}, refused=True)
        # safe_name.rs names the copy: U+202E cannot make "fdp.exe" read as ".exe" reversed.
        pdf = base64.b64encode(b"%PDF-1.4\n%%EOF\n").decode()
        try:
            bridge({"name": "report\u202efdp.exe", "data": pdf})
            names = emulator.run("shell", f"run-as {PACKAGE} sh -c 'ls cache/terminal-previews/*/'").split()
            assert names == ["report_fdp.exe.pdf"], names
        finally:
            emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
            back_to_main()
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
    print(f"PASS: link and file-name rules, per-session browser profiles and the sweep; screenshots in {SCRATCH}")


if __name__ == "__main__":
    main()
