"""Check that the iPhone in-app browser keeps each session's cookies apart and drops a forgotten computer's data.

    python3 tests/iphone_browser.py --udid <disposable-simulator-udid>

Requires Xcode, AXe, Tesseract and the debug app installed on a booted simulator whose app
container is empty or holds only the 127.0.0.1 fixture. It needs 127.0.0.1:45876
(tests/demo_core.py stands in for the core) and 127.0.0.1:45877, where the script
stands in for the core's dev-server proxy. The browser tunnels every request with
HTTP CONNECT, so the stand-in relays bytes and records each CONNECT target. The
test page sets a cookie on ?set=X, then reports the cookie it sees to /report.
"""
import argparse
from functools import partial
import json
from pathlib import Path
import plistlib
import socket
import subprocess

from browser_fixture import PROXY_PORT, Proxy, Site, serve, wait
from iphone_computers import Phone, fixture, launch
from iphone_pairing import BUNDLE, simctl

SCRATCH = Path(".build/iphone-browser")
COMPUTER = "127.0.0.1"
OWNER = "[127.0.0.1]:45876"  # computer_key() in session_browser.rs
A, B = ("0", "Compare terminal renderers: needs-input"), ("1", "Preserve scrollback on switch: working")
# The iPhone check gives each wait 20 seconds.
wait = partial(wait, timeout=20)


def defaults(udid):
    """The app's NSUserDefaults browser keys, read from the container's plist."""
    plist = Path(simctl("get_app_container", udid, BUNDLE, "data")) / f"Library/Preferences/{BUNDLE}.plist"
    if not plist.exists():
        return {}
    return {k: v for k, v in plistlib.loads(plist.read_bytes()).items() if k.startswith("sessionBrowser.")}


def store_dirs(udid):
    """WebKit's on-disk folders, one per WKWebsiteDataStore identifier (lowercase UUID)."""
    container = Path(simctl("get_app_container", udid, BUNDLE, "data"))
    return {d.name for d in (container / "Library/WebKit").glob("*/WebsiteDataStore/*")}


def store_key(session):
    return "sessionBrowser.store." + json.dumps([OWNER, session], separators=(",", ":"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--udid", required=True)
    args = parser.parse_args()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    # SO_REUSEADDR can let a bind share the port with a live listener, so probe it first.
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", PROXY_PORT)) == 0:
            raise SystemExit(f"127.0.0.1:{PROXY_PORT} is busy; stop whatever listens there and retry")
    try:
        proxy = serve(PROXY_PORT, Proxy)
    except OSError as error:
        raise SystemExit(f"127.0.0.1:{PROXY_PORT} is busy ({error}); stop whatever holds it and retry")
    site = serve(0, Site)
    page = f"http://localhost:{site.server_address[1]}/"
    phone = Phone(args.udid)
    shots = iter(range(1, 100))

    def shot(name):
        phone.axe("screenshot", "--output", str(SCRATCH / f"{next(shots):02}-{name}.png"))

    def add_computer():
        # A fresh install asks for notifications first; that native alert hides the page.
        def tree():
            try:
                return phone.tree()
            except subprocess.CalledProcessError:  # AXe cannot read the app while it launches
                return None
        if '|tap|button|Allow|' in json.dumps(wait("the app's accessibility tree", tree)):
            phone.axe("tap", "--label", "Allow")
        _, seen = phone.wait_for("Tailnet hostname", A[1])
        if seen == "Tailnet hostname":
            phone.tap("Tailnet hostname")
            phone.axe("type", COMPUTER)
            phone.tap("Save computer")
        phone.wait_for(A[1])

    def browse(session, url=None):
        """Opens the session's browser and returns the cookie its page reported."""
        sid, label = session
        before = len(Site.reports)
        phone.tap(label)
        phone.tap("More")
        phone.tap("Browser")
        if url:  # otherwise the browser reloads the session's remembered URL
            phone.axe("tap", "--label", "Server address", "--wait-timeout", "10")
            phone.axe("key-combo", "--modifiers", "227", "--key", "4")  # Cmd-A: replace any remembered URL
            phone.axe("type", url + "\n")
        wait(f"session {sid}'s page report", lambda: len(Site.reports) > before)
        report = Site.reports[-1]
        if url and "?set=A" in url:
            def native_tree():
                try:
                    return json.loads(phone.axe("describe-ui", "--minimal-keys"))
                except subprocess.CalledProcessError:
                    return []

            def labeled(node, text):
                if isinstance(node, list):
                    return any(labeled(child, text) for child in node)
                return node.get("AXLabel") == text or any(labeled(child, text) for child in node.get("children", []))

            wait("the external opener", native_tree, lambda tree: labeled(tree, "Open in Default Browser"))
            external_before = len(Site.reports)
            phone.axe("tap", "--label", "Open in Default Browser")
            wait("Safari in front", native_tree, lambda tree: tree and tree[0].get("AXLabel") == "Safari")
            wait("Safari's request for the current URL", lambda: len(Site.reports) > external_before)
            subprocess.run(["xcrun", "simctl", "launch", args.udid, BUNDLE], check=True,
                           capture_output=True)
            wait("the in-app browser back in front", native_tree,
                 lambda tree: labeled(tree, "Open in Default Browser"))
        shot(f"session{sid}")
        phone.axe("tap", "--label", "Done")
        phone.tap("‹ Sessions")
        return report

    try:
        with fixture(COMPUTER, "core", SCRATCH) as core:
            launch(args.udid)
            add_computer()
            core.watch(1)
            assert browse(A, page + "?set=A") == "A", "Session A could not set its cookie"
            assert browse(B, page) == "none", "Session B saw session A's cookie"
            assert browse(A) == "A", "Session A lost its own cookie"
            stores = wait("store keys for sessions 0 and 1", lambda: defaults(args.udid),
                          lambda d: store_key("0") in d and store_key("1") in d)
            old = {stores[store_key("0")].lower(), stores[store_key("1")].lower()}
            assert len(old) == 2 and old <= store_dirs(args.udid), (stores, store_dirs(args.udid))

            # Forget the active computer: the page sweeps it with no live sessions.
            phone.tap("Choose computer")
            phone.tap("Manage Computers…")
            # Rename and Forget sit off screen until the saved row is swiped left. AXe has
            # no frames for web controls, so find the row's text with OCR: the lowest match.
            snapshot, _ = phone.wait_for(COMPUTER)
            width = snapshot["data"]["capture"]["screen"][1]
            shot("manage")
            image = sorted(SCRATCH.glob("*-manage.png"))[-1]
            words = [row.split("\t") for row in subprocess.check_output(
                ["tesseract", image, "stdout", "tsv"], stderr=subprocess.DEVNULL, text=True).splitlines()[1:]]
            top, height = max((int(w[7]), int(w[9])) for w in words if len(w) == 12 and w[11] == COMPUTER)
            scale = int(subprocess.check_output(["sips", "-g", "pixelWidth", image], text=True).split()[-1]) / width
            y = str(round((top + height / 2) / scale))
            phone.axe("swipe", "--start-x", str(round(width * .7)), "--start-y", y,
                      "--end-x", str(round(width * .1)), "--end-y", y, "--duration", ".4")
            phone.tap(f"Forget {COMPUTER}")
            phone.tap("Forget")
            wait("both stores unlinked and removed", lambda: defaults(args.udid),
                 lambda d: not any(k.startswith(("sessionBrowser.store.", "sessionBrowser.url.")) for k in d)
                 and not d.get("sessionBrowser.pendingRemoval"))
            wait("both stores' folders deleted", lambda: store_dirs(args.udid) & old, lambda left: not left)
            shot("forgotten")
            add_computer()
            assert browse(A, page) == "none", "Session A kept its cookie after the computer was forgotten"
            fresh = wait("a new store for session A", lambda: defaults(args.udid).get(store_key("0")))
            assert fresh.lower() not in old, "Session A reused its old store"
        # Other local clients may probe the port with plain GETs; only the site's traffic counts.
        target = f"localhost:{site.server_address[1]}"
        tunnels = [r for r in Proxy.requests if r.startswith(f"CONNECT {target} ")]
        stray = [r for r in Proxy.requests if target in r and r not in tunnels]
        assert tunnels and not stray, f"Expected the site only through CONNECT: {Proxy.requests}"
    finally:
        proxy.shutdown()
        site.shutdown()
    print(f"PASS: per-session cookies and the forget-computer sweep over {len(tunnels)} CONNECT tunnels; "
          f"screenshots in {SCRATCH}")


if __name__ == "__main__":
    main()
