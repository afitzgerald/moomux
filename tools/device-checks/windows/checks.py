"""Windows device checks A to H and J (docs/device-checks.md). The windows-device-checks
workflow runs this on a GitHub windows-2025 runner after it builds the app.

    python -u tools/device-checks/windows/checks.py [out-dir]
    python -u tools/device-checks/windows/checks.py [out-dir] --remote HOST:PORT

A: the session browser goes through the proxy, keeps each session's cookies apart and drops
   ended sessions.
B: a needs-input toast shows, and a click on it selects the session.
C: the tray tooltip and menu show the waiting sessions, a menu row selects its session, and
   the taskbar shows the overlay badge.
D: a real OLE file drag onto a remote session's terminal uploads the file.
E: Ctrl-click opens a text file in the preview, and a web link and an image copy in their
   default apps.
F: an OSC 52 copy reaches the Windows clipboard.
G: the font list has Consolas.
H: a registered mergeright: handler shows MergeRight, and its link reaches the handler.
J: Ctrl shortcuts as real key presses.

A demo core on 127.0.0.1 stands in for the remote computer. For E and H, handler.ps1 points
the user's https, http, .png and mergeright: classes at a logging stub (opener.py). The toast click
is placed from the screen size (Lima's console is 800x600, the runner's 1024x768). Exits 1 if any
check fails.

--remote HOST:PORT runs no check. It connects the app to a real or demo core at that address,
selects session 0, types a marker, waits for its echo, detaches and prints `PASS: Windows
watched ...` (the Mac's tests/mac_smoke.py --remote does the same). --remote this-pc instead
expects a WSL core behind the bridge on 127.0.0.1:45876 (docs/windows-setup.md): the app opens
"This PC (WSL)" at launch, with no saved computer.
"""
import contextlib
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import uuid
from urllib.request import urlopen
import winreg

# devcheck reads the output folder from argv[1], so take --remote out first.
REMOTE = None
if "--remote" in sys.argv:
    at = sys.argv.index("--remote")
    REMOTE = sys.argv[at + 1] if at + 1 < len(sys.argv) else sys.exit("Usage: checks.py [out-dir] --remote HOST:PORT")
    del sys.argv[at:at + 2]

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from devcheck import (OPENER, PROXY_VARIABLES, Page, app_binary, check_a, check_e, check_f,  # noqa: E402
                      check_g, check_h, check_j, free_port, opened, out_dir, report, save_requests, start_waiting_core,
                      wait, within)

OUT = out_dir("windows")
HERE = Path(__file__).resolve().parent
BINARY = app_binary("moomux-tauri.exe")
DATA = Path(os.environ["LOCALAPPDATA"]) / "app.moomux.Moomux"
user32 = ctypes.windll.user32
user32.SetProcessDPIAware()
LEFTDOWN, LEFTUP, RIGHTDOWN, RIGHTUP = 0x2, 0x4, 0x8, 0x10
IFEO = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\rundll32.exe"


def ps_file(name, *args):
    result = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                             str(HERE / name), *map(str, args)], capture_output=True, text=True, timeout=60)
    return (result.stdout + result.stderr).strip()


def shot(name):
    if error := ps_file("shot.ps1", OUT / f"{name}.png"):
        print(f"shot {name}: {error}", flush=True)


class App:
    """The app and a WebDriver session on its page.

    attach=False: tauri-driver starts the app through msedgedriver.
    attach=True: the app starts normally and msedgedriver attaches to its DevTools port. Under
    tauri-driver, msedgedriver sets WEBVIEW2_USER_DATA_FOLDER, which puts every webview in one
    folder, and the session browser's own folder then clashes. Check A needs attach.
    """

    def __init__(self, name, attach=False):
        shutil.rmtree(DATA, ignore_errors=True)
        env = dict(os.environ, RUST_BACKTRACE="1")
        for key in PROXY_VARIABLES:
            env.pop(key, None)
        log = (OUT / f"{name}-driver.log").open("w")
        self.app = None
        self.page = Page(free_port())
        try:
            if attach:
                capabilities = self.start_attached(name, env, log)
            else:
                self.driver = subprocess.Popen(
                    ["tauri-driver", "--port", str(self.page.port), "--native-port", str(free_port())],
                    env=env, stdout=log, stderr=subprocess.STDOUT)
                capabilities = {"tauri:options": {"application": str(BINARY), "webviewOptions": {}}}
            self.page.open(capabilities)
        except BaseException:
            shot(f"{name}-starting")
            self.close()
            raise

    def start_attached(self, name, env, log):
        # The workflow's WebView2 policy gives this exe --remote-debugging-port=0, so WebView2
        # picks a port and writes it to DevToolsActivePort.
        self.app = subprocess.Popen([str(BINARY)], env=env, stdout=(OUT / f"{name}-app.log").open("w"),
                                    stderr=subprocess.STDOUT)
        devtools = 0

        def reachable():
            nonlocal devtools
            for active in DATA.rglob("DevToolsActivePort"):
                if text := active.read_text().strip():
                    devtools = int(text.split()[0])
                    break
            return urlopen(f"http://127.0.0.1:{devtools}/json/version", timeout=5).status == 200

        wait("the DevTools port", reachable, timeout=60)
        self.driver = subprocess.Popen(["msedgedriver", f"--port={self.page.port}"], stdout=log,
                                       stderr=subprocess.STDOUT)
        return {"browserName": "webview2", "ms:edgeOptions": {"debuggerAddress": f"127.0.0.1:{devtools}"}}

    def close(self):
        self.page.close()
        if hasattr(self, "driver"):
            self.driver.terminate()
            self.driver.wait()
        subprocess.run(["taskkill", "/F", "/IM", "moomux-tauri.exe"], capture_output=True)
        subprocess.run(["taskkill", "/F", "/IM", "msedgedriver.exe"], capture_output=True)
        time.sleep(2)
        shutil.rmtree(DATA, ignore_errors=True)


def move(x, y):
    user32.SetCursorPos(int(x), int(y))


def click(x, y, right=False):
    move(x, y)
    time.sleep(0.2)
    down, up = (RIGHTDOWN, RIGHTUP) if right else (LEFTDOWN, LEFTUP)
    user32.mouse_event(down, 0, 0, 0, 0)
    time.sleep(0.05)
    user32.mouse_event(up, 0, 0, 0, 0)


def escape():
    user32.keybd_event(0x1B, 0, 0, 0)
    user32.keybd_event(0x1B, 0, 2, 0)


def centre(rect):
    x, y, w, h = rect
    return x + w // 2, y + h // 2


def elements(pattern=""):
    """UI Automation elements of the top-level windows whose class matches `pattern`, as
    (name, control type, class, (x, y, w, h))."""
    rows = []
    for line in ps_file("uia.ps1", pattern).splitlines():
        parts = line.strip().split("|")
        if len(parts) == 4:
            rows.append((parts[0], parts[1], parts[2], tuple(int(v) for v in parts[3].split(","))))
    return rows


def bell():
    return [e for e in elements("Shell_TrayWnd") if e[0].startswith("Notifications")]


def turn_off_do_not_disturb():
    """The runner starts with Do not disturb on, which holds every toast back."""
    found = bell()
    print(f"B: bell: {found}", flush=True)
    if not found or "Do not disturb on" not in found[0][0]:
        return
    # Win+N opens the notification centre with the focus on its Do not disturb button, so Enter
    # toggles it. A click at a fixed point depends on the screen size (Lima's console is 800x600).
    user32.keybd_event(0x5B, 0, 0, 0)
    user32.keybd_event(0x4E, 0, 0, 0)
    user32.keybd_event(0x4E, 0, 2, 0)
    user32.keybd_event(0x5B, 0, 2, 0)
    time.sleep(2)
    shot("b-notification-centre")
    user32.keybd_event(0x0D, 0, 0, 0)
    user32.keybd_event(0x0D, 0, 2, 0)
    time.sleep(1)
    shot("b-dnd-toggled")
    escape()
    time.sleep(1)
    print(f"B: bell after: {[e[0] for e in bell()]}", flush=True)


def watch_toasts(seconds):
    """Polls the top-level windows for toast hosts, faster than UI Automation can, and takes
    screenshots 1 s and 3 s in."""
    seen = set()
    proto = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def visit(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            cls, title = ctypes.create_unicode_buffer(256), ctypes.create_unicode_buffer(256)
            user32.GetClassNameW(hwnd, cls, 256)
            user32.GetWindowTextW(hwnd, title, 256)
            if "CoreWindow" in cls.value or "notification" in title.value.lower() or "Toast" in cls.value:
                rect = wintypes.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(rect))
                seen.add((cls.value, title.value, (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)))
        return True

    callback = proto(visit)
    shots = [1, 3]
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        user32.EnumWindows(callback, 0)
        if shots and time.monotonic() - start >= shots[0]:
            shot(f"b-flip-{shots.pop(0)}s")
        time.sleep(0.1)
    return sorted(seen)


def toast_records(needle):
    """Rows of the user's notification database whose payload mentions `needle`."""
    db = Path(os.environ["LOCALAPPDATA"]) / "Microsoft/Windows/Notifications/wpndatabase.db"
    if not db.exists():
        return f"no database at {db}"
    copy = OUT / "wpndatabase-copy.db"
    for suffix in ("", "-wal", "-shm"):
        if Path(str(db) + suffix).exists():
            shutil.copy(str(db) + suffix, str(copy) + suffix)
    try:
        with sqlite3.connect(copy) as con:
            rows = con.execute("SELECT n.Id, h.PrimaryId, n.ArrivalTime, CAST(n.Payload AS TEXT) FROM Notification n "
                               "LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId").fetchall()
    except sqlite3.Error as error:
        return f"database error: {error}"
    return [r[:3] + (r[3][:400],) for r in rows if needle in (r[3] or "")]


def open_tray_menu(name):
    """Opens the tray overflow if needed and right-clicks Moomux's icon. Returns (icon, menu rect)."""

    def moomux(found):
        return [e for e in found if e[0].startswith("Moomux") and e[2].startswith("SystemTray")]

    taskbar = elements("Shell_TrayWnd") + elements("Overflow")
    icon = moomux(taskbar)
    if not icon and (chevron := [e for e in taskbar if e[0] == "Show Hidden Icons"]):
        click(*centre(chevron[0][3]))
        time.sleep(1.5)
        icon = moomux(elements("Overflow"))
    print(f"C: tray icon: {icon}", flush=True)
    if not icon:
        return None, None
    click(*centre(icon[0][3]), right=True)
    time.sleep(1.5)
    shot(name)
    menu = [e for e in elements("#32768") if e[2] == "#32768"]
    return icon[0], menu[0][3] if menu else None


def check_bc(page, core_log, trigger, results):
    turn_off_do_not_disturb()
    shot("b-before")
    print(f"C: overlay before: {ps_file('overlay.ps1', OUT / 'c-taskbar-before.png')}", flush=True)
    trigger.write_text("needs-input")
    wait("the core flips session 1", lambda: "state:1:needs-input" in core_log.read_text())
    seen = watch_toasts(8)
    print(f"B: toast windows seen in the 8 s after the flip: {seen}", flush=True)
    toast = None
    try:
        toast = wait("a toast on screen", lambda: [e for e in elements("CoreWindow|Toast|Notification")
                                                     if "Preserve scrollback" in e[0] or e[0] == "New notification"],
                     timeout=10)
    except AssertionError as error:
        print(f"B: {error}", flush=True)
    time.sleep(0.5)
    shot("b-notified")
    records = toast_records("Preserve scrollback")
    print(f"B: notification database rows: {records}", flush=True)
    results["B toast on screen"] = bool(toast) or any(t == "Windows Shell Experience Host" for _, t, _ in seen)
    results["B in notification database"] = isinstance(records, list) and bool(records)
    if found := bell():
        click(*centre(found[0][3]))
        time.sleep(2)
        shot("b-centre-after")
        escape()
        time.sleep(1)

    # C, while sessions 0 and 1 wait.
    time.sleep(1)
    icon, menu = open_tray_menu("c-tray-menu")
    results["C tray tooltip says 2 waiting"] = bool(icon) and "2 waiting" in icon[0]
    results["C tray menu shown"] = bool(menu)
    if menu:
        # UI Automation shows no names for the menu rows, so the screenshot is the evidence
        # for the labels, and a click on the third row (session 1) proves the row works.
        escape()
        time.sleep(0.5)
        page.select("0")
        icon, menu = open_tray_menu("c-tray-menu-2")
        if menu:
            x, y, w, _ = menu
            click(x + w // 3, y + 57)
            time.sleep(2)
            shot("c-after-tray-click")
            results["C tray row selects session 1"] = page.selected() == "1"
    red = re.search(r"red=(\d+)", ps_file("overlay.ps1", OUT / "c-taskbar-overlay.png"))
    results["C taskbar overlay drawn"] = bool(red and int(red[1]) > 20)

    # B, the click: a fresh waiting period while session 0 is selected, then a click on the toast.
    page.select("0")
    trigger.write_text("working")
    wait("session 1 working", lambda: "state:1:working" in core_log.read_text())
    time.sleep(2)
    trigger.write_text("needs-input")
    wait("session 1 waiting again", lambda: core_log.read_text().count("state:1:needs-input") >= 2)
    time.sleep(1)
    shot("b-second-toast")
    # The toast host shows no usable window rect (1x1), so click where b-flip-1s.png shows the
    # toast body: bottom right, above the taskbar.
    # The toast is 362 px wide, 12 px from the right edge, and its body sits 103 px above the bottom.
    click(user32.GetSystemMetrics(0) - 264, user32.GetSystemMetrics(1) - 103)
    time.sleep(2)
    shot("b-after-click")
    results["B toast click selects session 1"] = page.selected() == "1"


def check_d(page, core_log, results):
    """A real OLE drag of a file from a WinForms source onto session 0's terminal."""
    page.select("0")
    time.sleep(1)
    page.watch_drops()
    target = to_screen(*page.pane_centre())
    width, height = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
    dropped = OUT / "moomux-drop.txt"
    dropped.write_text("dropped onto a remote session\n")
    # The source sits in the corner farthest from the target.
    sx0 = 0 if target[0] > width // 2 else width - 240
    sy0 = 0 if target[1] > height // 2 else height - 220
    source = subprocess.Popen(["powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File",
                               str(HERE / "drag_source.ps1"), str(dropped), str(sx0), str(sy0)],
                              stdout=subprocess.PIPE, text=True)
    try:
        sx, sy = (int(v) for v in source.stdout.readline().split())
        print(f"D: drag from {sx},{sy} to {target}", flush=True)
        time.sleep(1)
        before = len(save_requests(core_log))
        move(sx, sy)
        time.sleep(0.3)
        user32.mouse_event(LEFTDOWN, 0, 0, 0, 0)
        time.sleep(0.3)
        for step in range(1, 41):
            move(sx + (target[0] - sx) * step // 40, sy + (target[1] - sy) * step // 40)
            user32.mouse_event(0x1, 0, 0, 0, 0)  # a relative move of zero, so the drag loop sees input
            time.sleep(0.05)
        for _ in range(5):
            move(target[0] + 1, target[1])
            move(*target)
            time.sleep(0.1)
        shot("d-dragging")
        user32.mouse_event(LEFTUP, 0, 0, 0, 0)
        time.sleep(4)
        seen = page.js("return window.__dropSeen")
        print(f"D: page events: {seen}", flush=True)
        saves = save_requests(core_log)[before:]
        print(f"D: SaveFile requests at the core: {[line[:300] for line in saves]}", flush=True)
        # The demo core has no SaveFile handler, so an "unknown method" alert is expected.
        print(f"D: alert text: {page.alert_text()!r}", flush=True)
        shot("d-after-drop")
        results["D page drop"] = any(e.startswith("drop:") for e in seen or [])
        results["D SaveFile reaches the core"] = bool(saves)
    finally:
        source.terminate()
        try:
            print(f"D: drag source output: {source.communicate(timeout=5)[0]!r}", flush=True)
        except subprocess.TimeoutExpired:
            source.kill()


def run_a():
    log = OUT / "a-opened.log"
    log.unlink(missing_ok=True)
    for line in ps_file("handler.ps1", Path(sys.executable).with_name("pythonw.exe"), OPENER, log).splitlines():
        print(f"A: {line}", flush=True)
    core, _, _, computer = start_waiting_core(OUT, "a-core")
    try:
        app = App("a", attach=True)
        try:
            app.page.connect(computer)
            def external(url):
                press("ctrl+shift+o")
                return bool(within("the browser URL at the opener", lambda: url in opened(log)))

            return check_a(app.page, computer, shot, external)
        finally:
            app.close()
    finally:
        core.terminate()


def to_screen(x, y, ratio):
    """A CSS point of the app's page on the screen."""
    hwnd = user32.FindWindowW(None, "Moomux")
    origin = wintypes.POINT(0, 0)
    if hwnd:
        user32.ClientToScreen(hwnd, ctypes.byref(origin))
    return origin.x + int(x * ratio), origin.y + int(y * ratio)


def page_click(x, y, ratio, ctrl=False):
    """A real click, after a short hover so xterm can find a link under the pointer."""
    sx, sy = to_screen(x, y, ratio)
    move(sx - 1, sy)
    user32.mouse_event(0x1, 0, 0, 0, 0)
    time.sleep(0.3)
    move(sx, sy)
    user32.mouse_event(0x1, 0, 0, 0, 0)
    time.sleep(0.5)
    if ctrl:
        user32.keybd_event(VK["ctrl"], 0, 0, 0)
    click(sx, sy)
    if ctrl:
        user32.keybd_event(VK["ctrl"], 0, 2, 0)
    time.sleep(0.5)


VK = {"ctrl": 0x11, "shift": 0x10, "equal": 0xBB, "comma": 0xBC, "o": 0x4F, "r": 0x52, "v": 0x56, "0": 0x30, "pagedown": 0x22}


def press(keys):
    """Real key presses, such as ctrl+equal, into the foreground window."""
    title = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(user32.GetForegroundWindow(), title, 256)
    print(f"{keys} into the foreground window {title.value!r}", flush=True)
    codes = [VK[key] for key in keys.split("+")]
    # PageDown is an extended key; without the flag it is the keypad's 3.
    extended = lambda code: 1 if code == VK["pagedown"] else 0  # noqa: E731
    for code in codes:
        user32.keybd_event(code, 0, extended(code), 0)
    for code in reversed(codes):
        user32.keybd_event(code, 0, 2 | extended(code), 0)
    time.sleep(0.5)


def powershell(command):
    result = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", command],
                            capture_output=True, text=True, timeout=30)
    return result.stdout.rstrip("\r\n")


def paste_with(page, keys):
    """Check F's evidence: puts text on the clipboard, then presses `keys` in the terminal."""
    def paste(text):
        powershell(f"Set-Clipboard -Value '{text}'")
        page_click(*page.pane_centre())
        press(keys)
    paste.__doc__ = keys
    return paste


def run_e(page, log):
    stub = f'"{Path(sys.executable).with_name("pythonw.exe")}" "{OPENER}" "{log}"'

    @contextlib.contextmanager
    def image_opener():
        """The runner has no app for images, and its .png class cannot be pointed elsewhere for
        one user (the hashed user choice names a class without an open verb). So the stub stands
        in for rundll32 itself, as its debugger (Image File Execution Options), and logs the
        path the app hands the opener."""
        with winreg.CreateKey(winreg.HKEY_LOCAL_MACHINE, IFEO) as key:
            winreg.SetValueEx(key, "Debugger", 0, winreg.REG_SZ, stub)
        try:
            yield
        finally:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, IFEO, 0, winreg.KEY_SET_VALUE) as key:
                winreg.DeleteValue(key, "Debugger")

    return check_e(page, lambda *point: page_click(*point, ctrl=True), log, shot, image_opener)


def run_bcd():
    """B to H and J in one app on a remote computer. Returns {check: results}."""
    log = OUT / "bcd-opened.log"
    log.unlink(missing_ok=True)
    # pythonw: no console window takes the focus from the app.
    for line in ps_file("handler.ps1", Path(sys.executable).with_name("pythonw.exe"), OPENER, log).splitlines():
        print(f"E: {line}", flush=True)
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
                    ("BC", lambda: check_bc(page, core_log, trigger, results["BCD"])),
                    ("D", lambda: check_d(page, core_log, results["BCD"])),
                    ("E", lambda: run_e(page, log)),
                    ("F", lambda: check_f(page, core_log, lambda: powershell("Get-Clipboard -Raw"), pastes)),
                    ("G", lambda: check_g(page, "Consolas")),
                    ("J", lambda: check_j(page, core_log, page_click, press)),
                    # H last: it leaves the terminal for the inspector.
                    ("H", lambda: check_h(page, log))):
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


def run_remote(address):
    """The app, with no local core, watches the core at `address`: select a session, type, see the echo."""
    app = App("remote")
    try:
        page = app.page
        if address == "this-pc":
            page.sessions_shown(row=None)
            label = page.js("return document.querySelector('#computers [data-host=\"\"]')?.textContent.trim()")
            assert label == "This PC (WSL)", f"the local entry reads {label!r}"
        else:
            page.connect(address, row=None)
        page.select(page.js("return document.querySelector('#sessions .row').dataset.sessionId"))
        marker = f"remote check {uuid.uuid4().hex[:8]}"
        page.js(f"const data = new DataTransfer(); data.setData('text/plain', {json.dumps(marker)});"
                "document.querySelector('.xterm-helper-textarea').dispatchEvent("
                "new ClipboardEvent('paste', {bubbles: true, clipboardData: data}))")
        wait("the echo round trip", lambda: page.js(
            f"return document.querySelector('#terminal').textContent.includes({json.dumps(marker)})"))
        shot("remote")
        page.js("document.querySelector('#detach').click()")
        assert page.js("return document.querySelector('#terminal').hidden"), "the terminal stayed open"
        print(f"PASS: Windows watched {address}, attached, echoed {marker!r}, and detached. {OUT / 'remote.png'}",
              flush=True)
    finally:
        app.close()


def main():
    # A fresh Windows 11 desktop can have the Start menu open, which takes the focus from the app.
    escape()
    if REMOTE:
        try:
            run_remote(REMOTE)
        except Exception as error:  # noqa: BLE001
            print(f"FAIL remote {REMOTE}: {error!r}", flush=True)
            shot("remote-failed")
            sys.exit(1)
        return
    codes = []
    time.sleep(1)
    shot("start")
    for name, check in (("A", lambda: {"A": run_a()}), ("BCD", run_bcd)):
        try:
            found = check()
        except Exception as error:  # noqa: BLE001 - a failed launch fails this check, not the next
            print(f"{name}: error {error!r}", flush=True)
            found = {name: {f"{name} error": repr(error)}}
        codes += [report(key, value) for key, value in found.items()]
    sys.exit(max(codes))


if __name__ == "__main__":
    main()
