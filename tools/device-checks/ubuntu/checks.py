"""Ubuntu device checks A to D (docs/device-checks.md). run.sh starts the display, the bus,
dunst and the tray host, then runs this script.

    python3 -u tools/device-checks/ubuntu/checks.py [out-dir]

A: the session browser goes through the proxy, keeps each session's cookies apart and drops
   ended sessions.
B: a needs-input notification shows, and its default action selects the session.
C: the tray menu lists the waiting sessions.
D: a real X11 file drag onto a remote session's terminal uploads the file.

The app runs under tauri-driver (WebKitWebDriver) with a scratch HOME. A demo core on
127.0.0.1 stands in for the remote computer. Exits 1 if any check fails.
"""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from devcheck import (PROXY_VARIABLES, Page, app_binary, check_a, free_port, out_dir, report,  # noqa: E402
                      save_requests, start_waiting_core, wait)

OUT = out_dir("ubuntu")
HERE = Path(__file__).resolve().parent
# run.sh places stalonetray's first icon here.
TRAY_ICON = (1716, 16)
# run.sh writes dunst's -print output here.
DUNST_LOG = OUT / "dunst.log"


def run(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    return (result.stdout + result.stderr).strip()


def shot(name):
    subprocess.run(["import", "-window", "root", str(OUT / f"{name}.png")], check=False)


class App:
    """The app under tauri-driver, with a scratch HOME and no local core."""

    def __init__(self, name):
        self.home = tempfile.TemporaryDirectory(dir=OUT)
        home = Path(self.home.name)
        # tauri-driver, WebKitWebDriver and the app inherit this environment.
        env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=f"{home}/.config",
                   XDG_DATA_HOME=f"{home}/.local/share", XDG_CACHE_HOME=f"{home}/.cache",
                   MOOMUX_SOCKET=str(home / "no-local-core.sock"))
        for key in PROXY_VARIABLES:
            env.pop(key, None)
        self.page = Page(free_port())
        self.driver = subprocess.Popen(
            ["tauri-driver", "--port", str(self.page.port), "--native-port", str(free_port())],
            env=env, stdout=(OUT / f"{name}-app.log").open("w"), stderr=subprocess.STDOUT)
        try:
            self.page.open({"tauri:options": {"application": str(app_binary("moomux-tauri"))}})
        except BaseException:
            self.close()
            raise

    def close(self):
        self.page.close()
        self.driver.terminate()
        self.driver.wait()
        self.home.cleanup()


def run_a():
    core, _, _, computer = start_waiting_core(OUT, "a-core")
    try:
        app = App("a")
        try:
            app.page.connect(computer)
            return check_a(app.page, computer, shot)
        finally:
            app.close()
    finally:
        core.terminate()


def tray_menu():
    """The tray item's menu labels, read over D-Bus as a StatusNotifierItem host reads them."""

    def call(service, path, method, *args):
        return run("gdbus", "call", "--session", "--dest", service, "--object-path", path, "--method", method, *args)

    def get(service, path, interface, prop):
        return call(service, path, "org.freedesktop.DBus.Properties.Get", interface, prop)

    registered = get("org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher", "org.kde.StatusNotifierWatcher",
                     "RegisteredStatusNotifierItems")
    print(f"C: registered items: {registered}", flush=True)
    items = []
    for item in re.findall(r"'([^']+)'", registered):
        service, _, path = item.partition("/")
        items.append((service, "/" + path if path else "/StatusNotifierItem"))
    if not items:
        # snixembed hosts the item but always reports an empty RegisteredStatusNotifierItems,
        # so look for the item where libayatana-appindicator exports it.
        names = call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus.ListNames")
        for name in re.findall(r"'(:[^']+)'", names):
            tree = run("gdbus", "introspect", "--session", "--dest", name, "--object-path",
                       "/org/ayatana/NotificationItem", "--recurse")
            node = None
            for line in tree.splitlines():
                if found := re.match(r"\s*node (\S+) \{", line):
                    node = found[1]
                elif "interface org.kde.StatusNotifierItem {" in line and node:
                    items.append((name, node))
        print(f"C: items found on the bus: {items}", flush=True)
    labels = []
    for service, path in items:
        menu = get(service, path, "org.kde.StatusNotifierItem", "Menu")
        if found := re.search(r"objectpath '([^']+)'", menu):
            layout = call(service, found[1], "com.canonical.dbusmenu.GetLayout", "--", "0", "-1", "[]")
            labels += re.findall(r"'label': <'([^']*)'>", layout)
    print(f"C: tray menu labels: {labels}", flush=True)
    return labels


def check_bc(page, trigger, results):
    shot("b-before")
    trigger.write_text("needs-input")
    shown = False
    try:
        shown = bool(wait("a notification on screen", lambda: run("dunstctl", "count", "displayed") != "0", timeout=10))
    except AssertionError as error:
        print(f"B: {error}", flush=True)
    shot("b-notified")

    # C, while sessions 0 and 1 wait.
    labels = tray_menu()
    results["C tray menu says 2 waiting"] = "2 waiting" in labels
    results["C tray menu lists session 1"] = any("Preserve scrollback on switch" in label for label in labels)

    # B, the click: dunst's default action, as a click on the banner sends it.
    print(f"B: selected before the action: {page.selected()}", flush=True)
    run("dunstctl", "action", "0")
    time.sleep(2)
    after = page.selected()
    print(f"B: selected after the action: {after}", flush=True)
    # run.sh starts dunst with -print, which logs each notification it receives. dunst keeps
    # no history of a notification closed by its action.
    received = "summary: 'Preserve scrollback on switch'" in DUNST_LOG.read_text(errors="replace")
    results["B notification shown"] = shown and received
    results["B action selects session 1"] = after == "1"
    shot("b-after-action")

    # Evidence only: snixembed embeds the icon in stalonetray, and a right click opens its menu.
    run("xdotool", "mousemove", *map(str, TRAY_ICON), "click", "3")
    time.sleep(1)
    shot("c-tray-menu")
    run("xdotool", "key", "Escape")
    run("xdotool", "mousemove", "1500", "900", "click", "1")


def check_d(page, core_log, results):
    """A real X11 drag of a file from a GTK source onto session 0's terminal."""
    page.select("0")
    time.sleep(1)
    page.watch_drops()
    x, y, ratio = page.pane_centre()
    geometry = run("xdotool", "search", "--name", "^Moomux$", "getwindowgeometry")
    position = re.search(r"Position: (\d+),(\d+)", geometry)
    wx, wy = (int(position[1]), int(position[2])) if position else (0, 0)
    target = (wx + int(x * ratio), wy + int(y * ratio))
    dropped = OUT / "moomux-drop.txt"
    dropped.write_text("dropped onto a remote session\n")
    source = subprocess.Popen([sys.executable, str(HERE / "drag_source.py"), dropped.as_uri()],
                              stdout=subprocess.PIPE, text=True)
    try:
        sx, sy = (int(v) for v in source.stdout.readline().split())
        print(f"D: drag from {sx},{sy} to {target}", flush=True)
        time.sleep(1)
        before = len(save_requests(core_log))
        run("xdotool", "mousemove", str(sx), str(sy))
        run("xdotool", "mousedown", "1")
        for step in range(1, 31):
            run("xdotool", "mousemove", str(sx + (target[0] - sx) * step // 30), str(sy + (target[1] - sy) * step // 30))
            time.sleep(0.05)
        time.sleep(0.5)
        shot("d-dragging")
        run("xdotool", "mouseup", "1")
        time.sleep(3)
        # WebKitGTK sends the page no DOM drop while Tauri's drag-drop event is on, so the
        # page events are evidence only. The upload reaching the core is the pass rule.
        print(f"D: page events: {page.js('return window.__dropSeen')}", flush=True)
        saves = save_requests(core_log)[before:]
        print(f"D: SaveFile requests at the core: {[line[:160] for line in saves]}", flush=True)
        # The demo core has no SaveFile handler, so an "unknown method" alert is expected.
        print(f"D: alert text: {page.alert_text()!r}", flush=True)
        shot("d-after-drop")
        results["D SaveFile reaches the core"] = bool(saves)
    finally:
        source.terminate()


def run_bcd():
    core, core_log, trigger, computer = start_waiting_core(OUT, "bcd-core")
    results = {}
    try:
        app = App("bcd")
        try:
            app.page.connect(computer)
            app.page.select("0")
            time.sleep(2)
            for name, check, arg in (("BC", check_bc, trigger), ("D", check_d, core_log)):
                try:
                    check(app.page, arg, results)
                except Exception as error:  # noqa: BLE001 - one check's failure must not hide the next
                    print(f"{name}: error {error!r}", flush=True)
                    results[f"{name} error"] = repr(error)
        finally:
            app.close()
    finally:
        core.terminate()
    return results


def main():
    codes = []
    for name, check in (("A", run_a), ("BCD", run_bcd)):
        try:
            results = check()
        except Exception as error:  # noqa: BLE001 - a failed launch fails this check, not the next
            print(f"{name}: error {error!r}", flush=True)
            results = {f"{name} error": repr(error)}
        codes.append(report(name, results))
    sys.exit(max(codes))


if __name__ == "__main__":
    main()
