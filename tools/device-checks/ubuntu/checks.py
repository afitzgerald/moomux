"""Ubuntu device checks A to J (docs/device-checks.md). run.sh starts the display, the bus,
dunst and the tray host, then runs this script.

    python3 -u tools/device-checks/ubuntu/checks.py [out-dir]

A: the session browser goes through the proxy, keeps each session's cookies apart and drops
   ended sessions.
B: a needs-input notification shows, and its default action selects the session.
C: the tray menu lists the waiting sessions.
D: a real X11 file drag onto a remote session's terminal uploads the file.
E: Ctrl-click opens a text file in the preview, and a web link and an image copy with xdg-open.
F: an OSC 52 copy reaches the X clipboard.
G: the font list has DejaVu Sans Mono.
H: a registered mergeright: handler shows MergeRight, and its link reaches xdg-open.
I: a local core: the app's own tmux client, a revealed folder and the folder picker.
J: Ctrl shortcuts as real key presses.

The app runs under tauri-driver (WebKitWebDriver) with a scratch HOME. A demo core on
127.0.0.1 stands in for the remote computer, and on a Unix socket for the local one (I). A stub
xdg-open (opener.py) first in PATH logs what the app opens. Exits 1 if any check fails.
"""
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from devcheck import (E_BIG, OPENER, PROXY_VARIABLES, Page, app_binary, check_a, check_e,  # noqa: E402
                      check_f, check_g, check_h, check_j, free_port, opened, out_dir, report, save_requests,
                      start_waiting_core, wait, within)

OUT = out_dir("ubuntu")
HERE = Path(__file__).resolve().parent
# run.sh places stalonetray's first icon here.
TRAY_ICON = (1716, 16)
# run.sh writes dunst's -print output here.
DUNST_LOG = OUT / "dunst.log"
# The stub xdg-open.
STUBS = OUT / "bin"


def run(*args, env=None):
    result = subprocess.run(args, capture_output=True, text=True, env=env)
    return (result.stdout + result.stderr).strip()


def shot(name):
    subprocess.run(["import", "-window", "root", str(OUT / f"{name}.png")], check=False)


class App:
    """The app under tauri-driver, with a scratch HOME, no local core unless `env` sets
    MOOMUX_SOCKET, the stub xdg-open, and a mergeright: handler (check H)."""

    def __init__(self, name, env=None):
        self.home = tempfile.TemporaryDirectory(dir=OUT)
        home = Path(self.home.name)
        self.opened = OUT / f"{name}-opened.log"
        self.opened.unlink(missing_ok=True)
        applications = home / ".local/share/applications"
        applications.mkdir(parents=True)
        (applications / "mergeright-check.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=MergeRight check\nExec=true %u\n"
            "MimeType=x-scheme-handler/mergeright;\n")
        (home / ".config").mkdir()
        (home / ".config/mimeapps.list").write_text(
            "[Default Applications]\nx-scheme-handler/mergeright=mergeright-check.desktop\n")
        # tauri-driver, WebKitWebDriver and the app inherit this environment.
        env = {**os.environ, "HOME": str(home), "XDG_CONFIG_HOME": f"{home}/.config",
               "XDG_DATA_HOME": f"{home}/.local/share", "XDG_CACHE_HOME": f"{home}/.cache",
               "MOOMUX_SOCKET": str(home / "no-local-core.sock"), "DEVICE_CHECKS_OPENED": str(self.opened),
               "PATH": f"{STUBS}:{os.environ['PATH']}", **(env or {})}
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
            def external(url):
                title = run("xdotool", "getwindowfocus", "getwindowname")
                print(f"A: browser window title: {title!r}", flush=True)
                subprocess.run(["xdotool", "key", "ctrl+shift+o"], check=True)
                return "Ctrl+Shift+O opens in Default Browser" in title and bool(
                    within("the browser URL at xdg-open", lambda: url in opened(app.opened)))

            return check_a(app.page, computer, shot, external)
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
    dropped = OUT / "moomux-drop.txt"
    dropped.write_text("dropped onto a remote session\n")
    before = len(save_requests(core_log))
    drag_file(page, dropped, "d-dragging")
    # WebKitGTK sends the page no DOM drop while Tauri's drag-drop event is on, so the
    # page events are evidence only. The upload reaching the core is the pass rule.
    print(f"D: page events: {page.js('return window.__dropSeen')}", flush=True)
    saves = save_requests(core_log)[before:]
    print(f"D: SaveFile requests at the core: {[line[:160] for line in saves]}", flush=True)
    # The demo core has no SaveFile handler, so an "unknown method" alert is expected.
    print(f"D: alert text: {page.alert_text()!r}", flush=True)
    shot("d-after-drop")
    results["D SaveFile reaches the core"] = bool(saves)


def drag_file(page, path, screenshot):
    """A real X11 drag of `path` from a GTK source onto the visible terminal pane."""
    target = to_screen(*page.pane_centre())
    source = subprocess.Popen([sys.executable, str(HERE / "drag_source.py"), path.as_uri()],
                              stdout=subprocess.PIPE, text=True)
    try:
        sx, sy = (int(v) for v in source.stdout.readline().split())
        print(f"drag from {sx},{sy} to {target}", flush=True)
        time.sleep(1)
        run("xdotool", "mousemove", str(sx), str(sy))
        run("xdotool", "mousedown", "1")
        for step in range(1, 31):
            run("xdotool", "mousemove", str(sx + (target[0] - sx) * step // 30), str(sy + (target[1] - sy) * step // 30))
            time.sleep(0.05)
        time.sleep(0.5)
        shot(screenshot)
        run("xdotool", "mouseup", "1")
        time.sleep(3)
    finally:
        source.terminate()


def to_screen(x, y, ratio):
    """A CSS point of the app's page on the X screen. Xvfb has no window manager, so no frame."""
    geometry = run("xdotool", "search", "--name", "^Moomux$", "getwindowgeometry")
    position = re.search(r"Position: (\d+),(\d+)", geometry)
    wx, wy = (int(position[1]), int(position[2])) if position else (0, 0)
    return wx + int(x * ratio), wy + int(y * ratio)


def click(x, y, ratio, ctrl=False):
    """A real click, after a short hover so xterm can find a link under the pointer."""
    sx, sy = to_screen(x, y, ratio)
    run("xdotool", "mousemove", str(sx - 1), str(sy))
    time.sleep(0.3)
    run("xdotool", "mousemove", str(sx), str(sy))
    time.sleep(0.5)
    run("xdotool", *(["keydown", "ctrl"] if ctrl else []), "click", "1", *(["keyup", "ctrl"] if ctrl else []))
    time.sleep(0.5)


def press(keys):
    """Real key presses (xdotool names, such as ctrl+equal) into the focused app window."""
    keys = keys.replace("pagedown", "Page_Down")
    run("xdotool", "search", "--name", "^Moomux$", "windowfocus", "--sync", "key", keys)
    time.sleep(0.5)


def read_clipboard():
    return run("xclip", "-selection", "clipboard", "-o")


def paste_with(page, keys):
    """Check F's evidence: puts text on the clipboard, then presses `keys` in the terminal."""
    def paste(text):
        # xclip stays in the background to serve the selection.
        subprocess.run(["xclip", "-selection", "clipboard", "-i"], input=text, text=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        click(*page.pane_centre())
        press(keys)
    paste.__doc__ = keys
    return paste


def run_bcd():
    """B to H and J in one app on a remote computer. Returns {check: results}."""
    core, core_log, trigger, computer = start_waiting_core(OUT, "bcd-core")
    results = {"BCD": {}}
    try:
        app = App("bcd")
        page = app.page
        try:
            page.connect(computer)
            page.select("0")
            time.sleep(2)
            pastes = [paste_with(page, keys) for keys in ("ctrl+shift+v", "ctrl+v")]
            for name, check in (
                    ("BC", lambda: check_bc(page, trigger, results["BCD"])),
                    ("D", lambda: check_d(page, core_log, results["BCD"])),
                    ("E", lambda: check_e(page, lambda *p: click(*p, ctrl=True), app.opened, shot)),
                    ("F", lambda: check_f(page, core_log, read_clipboard, pastes)),
                    ("G", lambda: check_g(page, "DejaVu Sans Mono")),
                    ("J", lambda: check_j(page, core_log, click, press)),
                    # H last: it leaves the terminal for the inspector.
                    ("H", lambda: check_h(page, app.opened))):
                try:
                    if found := check():
                        results[name] = found
                except Exception as error:  # noqa: BLE001 - one check's failure must not hide the next
                    print(f"{name}: error {error!r}", flush=True)
                    results.setdefault(name if name in "EFGHJ" else "BCD", {})[f"{name} error"] = repr(error)
        finally:
            app.close()
    finally:
        core.terminate()
    return results


def run_i():
    """Check I: a local core on a Unix socket, with session 0 in a real tmux session. The app
    attaches its own tmux client, keys reach tmux, a path too large to preview opens its folder
    with xdg-open, and Settings > Projects > Choose opens the folder picker."""
    tmux_dir = OUT / "i-tmux"
    tmux_dir.mkdir(exist_ok=True)
    tmux_env = dict(os.environ, TMUX_TMPDIR=str(tmux_dir))

    def tmux(*args):
        return run("tmux", *args, env=tmux_env)

    sock = OUT / "i-core.sock"
    sock.unlink(missing_ok=True)
    # The pane prints the large file's path, then echoes what it is sent.
    print(tmux("new-session", "-d", "-s", "check-i", "-x", "160", "-y", "40",
               f"printf '%s\\n' {shlex.quote(E_BIG)}; exec cat"), flush=True)
    core, _, _, _ = start_waiting_core(OUT, "i-core", unix=sock)
    results = {}
    try:
        app = App("i", {"MOOMUX_SOCKET": str(sock), "TMUX_TMPDIR": str(tmux_dir)})
        page = app.page
        try:
            page.sessions_shown()
            page.select("0")
            results["I1 own tmux client attached"] = bool(within(
                "a tmux client", lambda: tmux("list-clients", "-t", "check-i")))
            print(f"I: tmux clients: {tmux('list-clients', '-t', 'check-i')!r}", flush=True)
            page.type_terminal("check-i-typed")
            results["I2 keys reach tmux"] = bool(within(
                "the keys in tmux", lambda: "check-i-typed" in tmux("capture-pane", "-p", "-t", "check-i")))
            shot("i-terminal")
            wait("the large file's path", lambda: page.text_point(E_BIG))
            click(*page.text_point(E_BIG), ctrl=True)
            results["I3 large file reveals its folder"] = bool(within(
                "the folder at the opener", lambda: str(OUT) in opened(app.opened)))
            print(f"I: opener received: {opened(app.opened)}", flush=True)
            # A drop onto a local session types the file's path, as in a terminal app.
            dropped = OUT / "i-dropped.txt"
            dropped.write_text("dropped onto a local session\n")
            drag_file(page, dropped, "i-dragging")
            results["I5 local drop types the path"] = bool(within(
                "the dropped path in tmux", lambda: str(dropped) in tmux("capture-pane", "-p", "-J", "-t", "check-i")))
            results["I4 folder picker fills the repository"] = pick_folder(page)
        finally:
            app.close()
    finally:
        core.terminate()
        tmux("kill-server")
    return {"I": results}


def pick_folder(page):
    """Settings > Projects > Add > Choose, then the GTK folder picker, driven with real keys."""
    folder = OUT / "i-project"
    folder.mkdir(exist_ok=True)
    page.js("document.querySelector('#mac-workspace-options')?.click(); document.querySelector('#settings').click()")
    wait("the Add project button", lambda: page.js(
        "const b = document.querySelector('#project-add'); return !!b && !!b.offsetParent && !b.disabled"), timeout=20)
    page.js("document.querySelector('#project-add').click()")
    wait("the Choose button", lambda: page.js(
        "const b = document.querySelector('#project-choose'); return !!b && !!b.offsetParent"))
    windows = set(run("xdotool", "search", "--onlyvisible", "--name", ".").split())
    page.js("document.querySelector('#project-choose').click()")
    picker = within("the folder picker", lambda: set(
        run("xdotool", "search", "--onlyvisible", "--name", ".").split()) - windows, 10)
    shot("i-picker")
    if not picker:
        print(f"I: alert text: {page.alert_text()!r}", flush=True)
        return False
    window = next(iter(picker))
    print(f"I: picker window {window}: {run('xdotool', 'getwindowname', window)!r}", flush=True)
    # The picker opens on Recent, where typing searches. Home in the sidebar (i-picker.png)
    # switches to browsing, where Ctrl+L takes a path.
    run("xdotool", "mousemove", "--window", window, "57", "59", "click", "1")
    time.sleep(1)
    run("xdotool", "windowfocus", "--sync", window, "key", "ctrl+l")
    time.sleep(0.5)
    run("xdotool", "type", "--delay", "20", str(folder))
    time.sleep(1)
    shot("i-picker-typed")
    run("xdotool", "key", "Return")
    time.sleep(1)
    if window in run("xdotool", "search", "--onlyvisible", "--name", ".").split():
        # Return opened the folder instead: Open, at the bottom right corner, picks it.
        size = re.search(r"Geometry: (\d+)x(\d+)", run("xdotool", "getwindowgeometry", window))
        run("xdotool", "mousemove", "--window", window, str(int(size[1]) - 45), str(int(size[2]) - 24), "click", "1")
    repo = "return document.querySelector('#project-form').elements.namedItem('repo').value"
    filled = within("the chosen folder", lambda: page.js(repo).rstrip("/") == str(folder), 10)
    print(f"I: repository field: {page.js(repo)!r}", flush=True)
    shot("i-picked")
    return bool(filled)


def main():
    STUBS.mkdir(exist_ok=True)
    (STUBS / "xdg-open").unlink(missing_ok=True)
    (STUBS / "xdg-open").symlink_to(OPENER)
    codes = []
    for name, check in (("A", lambda: {"A": run_a()}), ("BCD", run_bcd), ("I", run_i)):
        try:
            found = check()
        except Exception as error:  # noqa: BLE001 - a failed launch fails this check, not the next
            print(f"{name}: error {error!r}", flush=True)
            found = {name: {f"{name} error": repr(error)}}
        codes += [report(key, value) for key, value in found.items()]
    sys.exit(max(codes))


if __name__ == "__main__":
    main()
