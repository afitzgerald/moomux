"""Smoke-test the installed debug app on a disposable Android emulator.

    python3 tests/android_terminal.py --serial emulator-5584
    python3 tests/android_terminal.py --serial emulator-5584 --lifecycle
    python3 tests/android_terminal.py --serial emulator-5584 --sticky-keyboard
    python3 tests/android_terminal.py --serial emulator-5584 --entry-keyboard

Requires adb (on PATH, or pass --adb), Tesseract, and a disposable emulator with the debug app
installed. The script clears the app's data, grants it the notification permission, closes
What's New and pairs to the disposable listener through an adb reverse forwarding rule. Enable the
on-screen keyboard for the lifecycle, sticky-keyboard and entry-keyboard checks.
"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import re
import secrets
import subprocess
import time
import xml.etree.ElementTree as ET

from iphone_computers import fixture


SCRATCH = Path(".build/android-run/test")
PACKAGE = "app.moomux.Moomux"
WORDS = ("amber", "comet", "delta", "maple", "peach", "raven", "tango")


class Emulator:
    def __init__(self, adb, serial):
        self.command = [adb, "-s", serial]

    def run(self, *args):
        return subprocess.check_output([*self.command, *args], timeout=20)

    def connect(self, port, cleanup):
        """Pair with the local fixture and keep the software keyboard available."""
        self.run("shell", "pm", "grant", PACKAGE, "android.permission.POST_NOTIFICATIONS")
        self.run("shell", "settings", "put", "secure", "show_ime_with_hard_keyboard", "1")
        self.run("reverse", f"tcp:{port}", f"tcp:{port}")
        cleanup.callback(self.run, "reverse", "--remove", f"tcp:{port}")
        link = f"moomux://connect?host=127.0.0.1&port={port}"
        self.run("shell", f"am start -W -a android.intent.action.VIEW -d '{link}' -p {PACKAGE}")
        self.tap("Connect")
        self.close_whats_new()

    def tap(self, label):
        left, top, right, bottom = self.wait_for(label)
        self.run("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    def wait_for(self, label):
        """Return the screen bounds of the first enabled control or text with this label."""
        deadline = time.monotonic() + 35
        while True:
            dump = self.run("exec-out", "uiautomator", "dump", "/dev/tty")
            start, end = dump.find(b"<?xml"), dump.rfind(b"</hierarchy>")
            labels = []
            if start >= 0 and end >= start:
                tree = ET.fromstring(dump[start:end + len(b"</hierarchy>")])
                for node in tree.iter("node"):
                    names = [node.get(attr) for attr in ("resource-id", "text", "content-desc")]
                    labels.extend(filter(None, names))
                    if label in names and node.get("enabled") == "true":
                        return tuple(map(int, re.findall(r"-?\d+", node.attrib["bounds"])))
            if time.monotonic() >= deadline:
                raise AssertionError(f"Expected {label!r}; available: {labels}; {dump[:100]!r}")
            time.sleep(0.2)

    def close_whats_new(self):
        """Close What's New if it is up. It opens by itself after an update, not on a fresh install."""
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            dump = self.run("exec-out", "uiautomator", "dump", "/dev/tty")
            start, end = dump.find(b"<?xml"), dump.rfind(b"</hierarchy>")
            if start >= 0 and end >= start:
                for node in ET.fromstring(dump[start:end + len(b"</hierarchy>")]).iter("node"):
                    if "Done" in (node.get("text"), node.get("content-desc")) and node.get("enabled") == "true":
                        x, y, right, bottom = map(int, re.findall(r"-?\d+", node.attrib["bounds"]))
                        self.run("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))
                        return
            time.sleep(0.5)

    @staticmethod
    def erase_cursor(path):
        """Paint over the terminal's solid cursor block: it touches the last letter and makes OCR
        misread it. Strokes of glyphs are thin and survive the erosion, the block does not.
        Skipped without Pillow."""
        try:
            from PIL import Image, ImageFilter
        except ImportError:
            return
        image = Image.open(path).convert("RGB")
        light = image.convert("L").point(lambda value: 255 if value > 150 else 0)
        block = light.filter(ImageFilter.MinFilter(11)).filter(ImageFilter.MaxFilter(17))
        image.paste((26, 27, 38), mask=block)
        image.save(path)

    def verify_echo(self, marker, screenshot, also=()):
        """Wait for the prompt to show `marker`, or any text in `also` (the screen after a replacement attach)."""
        deadline = time.monotonic() + 10
        while True:
            screenshot.write_bytes(self.run("exec-out", "screencap", "-p"))
            self.erase_cursor(screenshot)
            text = subprocess.check_output(
                ["tesseract", screenshot, "stdout", "--psm", "6"], text=True, stderr=subprocess.DEVNULL
            )
            if any(f">{m}" in "".join(line.split()).replace("_", "") for m in (marker, *also)
                   for line in text.splitlines()):
                return
            if time.monotonic() >= deadline:
                raise AssertionError(f"No visible echo at the prompt in {screenshot}; OCR: {text!r}")
            time.sleep(0.2)


def wait_state(description, sample, matches):
    deadline = time.monotonic() + 10
    while True:
        value = sample()
        if matches(value):
            return value
        if time.monotonic() >= deadline:
            raise AssertionError(f"Expected {description}; got {value!r}")
        time.sleep(0.1)


def lifecycle(emulator, core, scratch):
    def foreground():
        activities = emulator.run("shell", "dumpsys", "activity", "activities").decode()
        match = re.search(r"topResumedActivity=ActivityRecord\{[^}]+}", activities)
        return match[0] if match else ""

    def grids():
        messages = [json.loads(line[4:]) for line in core.log.read_text().splitlines() if line.startswith("rpc:")]
        return [(m["args"]["cols"], m["args"]["rows"]) for m in messages
                if m["method"] in ("Attach", "AttachExisting", "ResizeAttach")]

    def settled(quiet=2.0):
        """Wait until no RPC has reached the core for `quiet` seconds. A keyboard resize can replace the
        attachment (the prompt is redrawn), and text typed meanwhile lands in the old prompt."""
        last, since = None, time.monotonic()
        while time.monotonic() - since < quiet:
            now = core.log.read_text().count("rpc:")
            if now != last:
                last, since = now, time.monotonic()
            time.sleep(0.2)

    wait_for_keyboard(emulator, True)
    settled()
    before = secrets.choice(WORDS)
    after = secrets.choice([word for word in WORDS if word != before])
    emulator.run("shell", "input", "text", before)
    core.input(before)
    emulator.verify_echo(before, scratch / "keyboard-shown.png")
    shown = grids()[-1]
    emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for_keyboard(emulator, False)
    # A keyboard may change the visual viewport without generating any resize
    # at all. Record that failure *after* checking the independent lifecycle path.
    # The resize may replace the attachment (adb reverse can lose a ResizeAttach reply), which clears the prompt.
    emulator.verify_echo(before, scratch / "keyboard-hidden.png", also=("",))
    hidden = grids()[-1]
    time.sleep(1)  # Let a replacement attach settle: the next checks count them.
    attached = core.log.read_text().splitlines().count("attach:0")
    def attaches():
        messages = [json.loads(line[4:]) for line in core.log.read_text().splitlines() if line.startswith("rpc:")]
        return [(m["args"]["cols"], m["args"]["rows"]) for m in messages if m["method"] in ("Attach", "AttachExisting")]
    attaches_before = len(attaches())

    pid = emulator.run("shell", "pidof", PACKAGE)
    emulator.run("shell", "input", "keyevent", "KEYCODE_HOME")
    home = wait_state("another activity resumed", foreground, lambda s: s and PACKAGE not in s)
    core.input(before)
    emulator.run("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    resumed = wait_state("terminal activity resumed", foreground, lambda s: PACKAGE in s)
    assert emulator.run("shell", "pidof", PACKAGE) == pid, "App process restarted"
    core.input(before)
    settled()
    emulator.run("shell", "input", "text", after)
    core.input(before + after)
    # With the attachment replaced by a resize, the prompt holds only what was typed since.
    emulator.verify_echo(before + after, scratch / "resumed.png", also=(after,))
    core.input(before + after)
    # Home and resume must not replace the attachment for nothing. The keyboard coming back may
    # resize the terminal, and so replace it; any other attach would repeat a size.
    after_sizes = attaches()[attaches_before - 1:]
    assert all(a != b for a, b in zip(after_sizes, after_sizes[1:])), f"Attachment replaced at one size: {after_sizes}"
    evidence = dict(home=home, resumed=resumed, exact_input=(before + after).encode().hex(),
                    keyboard_shown=shown, keyboard_hidden=hidden)
    (scratch / "lifecycle.json").write_text(json.dumps(evidence, indent=2) + "\n")
    assert shown[0] == hidden[0] and shown[1] < hidden[1], f"Expected fewer rows with keyboard shown: {evidence}"


def wait_for_keyboard(emulator, shown):
    state = f"mInputShown={str(shown).lower()}".encode()
    wait_state(state, lambda: emulator.run("shell", "dumpsys", "input_method"), lambda dump: state in dump)


def sticky_keyboard(emulator, core, scratch):
    if b"mInputShown=true" not in emulator.run("shell", "dumpsys", "input_method"):
        emulator.tap("Show Keyboard")
    wait_for_keyboard(emulator, True)
    emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for_keyboard(emulator, False)
    emulator.tap("Ctrl")
    wait_for_keyboard(emulator, True)
    (scratch / "sticky-keyboard.png").write_bytes(emulator.run("exec-out", "screencap", "-p"))
    emulator.run("shell", "input", "keyevent", "KEYCODE_C")
    core.input("\x03")
    emulator.tap("Shift")
    emulator.tap("Arrow Pad")
    emulator.tap("Left Arrow")
    core.input("\x03\x1b[1;2D")


def entry_keyboard(emulator, core, scratch):
    # Session 0 needs input: opening it raises the keyboard.
    wait_for_keyboard(emulator, True)
    time.sleep(1)  # Let the key bar settle above the keyboard for the screenshot.
    (scratch / "entry-needs-input.png").write_bytes(emulator.run("exec-out", "screencap", "-p"))
    emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for_keyboard(emulator, False)
    emulator.run("shell", "input", "keyevent", "KEYCODE_BACK")
    # Session 1 is working: the keyboard stays down.
    emulator.tap("Preserve scrollback on switch: working")
    core.expect("session 1 attached", lambda lines: "attach:1" in lines)
    time.sleep(2)
    assert b"mInputShown=false" in emulator.run("shell", "dumpsys", "input_method"), "Keyboard opened for a working session"
    (scratch / "entry-working.png").write_bytes(emulator.run("exec-out", "screencap", "-p"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--adb", default="adb")
    check = parser.add_mutually_exclusive_group()
    check.add_argument("--lifecycle", action="store_true", help="Verify Home/resume and Gboard viewport sizing")
    check.add_argument("--sticky-keyboard", action="store_true", help="Verify sticky Ctrl reopens the software keyboard")
    check.add_argument("--entry-keyboard", action="store_true",
                       help="Verify opening a session raises the keyboard only when it needs input")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("Use a disposable emulator serial")
    emulator = Emulator(args.adb, args.serial)
    scratch = Path(".build/android-lifecycle") if args.lifecycle else SCRATCH
    scratch.mkdir(parents=True, exist_ok=True)
    # Start with a clean test app regardless of the previous run.
    emulator.run("shell", "pm", "clear", PACKAGE)
    with fixture("127.0.0.1", "core", scratch, port=0, drop_capture=True) as core, ExitStack() as cleanup:
        port = re.search(r"^port:(\d+)$", core.log.read_text(), re.MULTILINE)[1]
        endpoint = f"127.0.0.1:{port}"
        emulator.connect(port, cleanup)
        emulator.tap("Compare terminal renderers: needs-input")
        core.expect("session 0 attached", lambda lines: "attach:0" in lines)
        if args.lifecycle:
            lifecycle(emulator, core, scratch)
            print(f"PASS: Android lifecycle and keyboard sizing; see {scratch}/lifecycle.json")
            return
        if args.sticky_keyboard:
            sticky_keyboard(emulator, core, scratch)
            print(f"PASS: Sticky Ctrl reopened the keyboard; Ctrl+C and Shift+Left reached the core. "
                  f"See {scratch}/sticky-keyboard.png")
            return
        if args.entry_keyboard:
            entry_keyboard(emulator, core, scratch)
            print(f"PASS: The keyboard opened only for the session that needs input; see {scratch}/entry-*.png")
            return
        (scratch / "attached.png").write_bytes(emulator.run("exec-out", "screencap", "-p"))
        marker = "".join(secrets.choice(WORDS) for _ in range(3))
        # Exercise individual Android key events, synchronizing on the host
        # receiving each character before continuing. This is not an IME test.
        for index, char in enumerate(marker, 1):
            emulator.run("shell", "input", "keyevent", "KEYCODE_" + char.upper())
            core.input(marker[:index])
            time.sleep(0.2)
        emulator.verify_echo(marker, scratch / "terminal.png")
        core.input(marker)
    print(f"PASS: {endpoint} session 0 received exactly {marker!r} and displayed its echo. "
          f"See {SCRATCH}/core.log and {SCRATCH}/terminal.png")


if __name__ == "__main__":
    main()
