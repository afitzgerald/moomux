"""Smoke an embedded-frontend Linux release binary on a private Xvfb display.

Usage: python3 tests/linux_release.py [path/to/moomux-tauri]
Requires xvfb-run, xauth, dbus-run-session, xdotool, ImageMagick import and tesseract (eng).
"""
import argparse
from contextlib import ExitStack
import csv
import json
import os
from pathlib import Path
import random
import subprocess
import sys
import tempfile

from demo_core import CASES
from release_smoke import running, wait


TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent
SCRATCH = ROOT / ".build/linux/smoke"


def check_display(binary, run, remote):
    socket = Path(os.environ["MOOMUX_SOCKET"])
    trace = run / "core.log"
    image = run / "sessions.png"
    terminal_image = run / "terminal.png"
    words = "amber cedar delta iris maple oak peach plum river ruby sage tulip".split()
    marker = " ".join(random.sample(words, 4))

    def capture(image, *options):
        # At the default terminal font size Tesseract can read "m" as "n".
        # Keep the session list at screen resolution for xdotool coordinates.
        resize = ["-filter", "Lanczos", "-resize", "200%"] if image == terminal_image else []
        subprocess.run(["import", "-window", "root", *resize, image], check=True, timeout=10)
        return subprocess.check_output(
            ["tesseract", image, "stdout", "-l", "eng", "--psm", "11", *options],
            text=True, timeout=10)

    def screen_words():
        tsv = capture(image, "tsv")
        return [row for row in csv.DictReader(tsv.splitlines(), delimiter="\t",
                quoting=csv.QUOTE_NONE) if row["level"] == "5"]

    def center(box):
        return (int(box["left"]) + int(box["width"]) // 2,
                int(box["top"]) + int(box["height"]) // 2)

    def click(point):
        subprocess.run(["xdotool", "mousemove", *map(str, point), "click", "1"], check=True, timeout=10)

    def dismiss_notes(boxes, text):
        if "what’s new" in text or "what's new" in text:
            done = next((box for box in boxes if box["text"].casefold() == "done"), None)
            if done:
                click(center(done))
                return True
        return False

    def fixture_row():
        # Locate the actual row on the X11 screen rather than assuming GTK chrome sizes.
        boxes = screen_words()
        tokens = [box["text"].casefold() for box in boxes]
        text = " ".join(tokens)
        (run / "ocr.txt").write_text(text)
        if dismiss_notes(boxes, text):
            return None
        # Project badges can elide the end of a long name in the shared sidebar.
        if all(" ".join(name.casefold().split()[:2]) in text for _, name, _ in CASES[:2]):
            first = CASES[0][1].casefold().split()[0]
            if first in tokens:
                return center(boxes[tokens.index(first)])

    def open_workspace_menu():
        # The desktop starts with a 1040px window at the Xvfb origin.
        click((867, 26))

    def address_field():
        boxes = screen_words()
        text = " ".join(box["text"].casefold() for box in boxes)
        (run / "chooser-ocr.txt").write_text(text)
        if dismiss_notes(boxes, text):
            return None
        label = next((box for box in boxes if box["text"].casefold() == "tailnet"), None)
        if label:
            x, y = center(label)
            return x, y + 25
        menu_item = next((box for box in boxes if box["text"].casefold().rstrip(".…") == "computer"
                          and int(box["top"]) < 150), None)
        if menu_item:
            click(center(menu_item))
        elif "no session selected" in text:
            open_workspace_menu()

    def saved_address():
        label = remote.lower().removesuffix(":45876").strip("[]")
        return next((center(box) for box in screen_words() if box["text"].casefold() == label), None)

    def attached():
        lines = trace.read_text().splitlines()
        requests = [json.loads(line[4:]) for line in lines if line.startswith("rpc:")]
        return "attach:0" in lines and any(
            req["method"] == "AttachExisting" and req["args"]["id"] == "0" for req in requests)

    def input_received():
        chunks = [line[6:] for line in trace.read_text().splitlines() if line.startswith("input:")]
        return bytes.fromhex("".join(chunks)) == (marker + "\r").encode("ascii")

    def echo_visible():
        text = capture(terminal_image)
        (run / "terminal-ocr.txt").write_text(text)
        return marker in " ".join(text.casefold().split())

    with ExitStack() as stack:
        processes = []
        if remote is None:
            core = stack.enter_context(running([sys.executable, TESTS / "demo_core.py", socket], trace))
            processes.append(core)
            wait("disposable core socket", socket.is_socket, core)
        app = stack.enter_context(running([binary], run / "app.log", cwd=os.environ["HOME"]))
        processes.append(app)
        if remote is None:
            wait("Watch on private socket", lambda: "watch:open" in trace.read_text(), *processes)
        else:
            click(wait("computer address field", address_field, app))
            subprocess.run(["xdotool", "type", "--clearmodifiers", remote], check=True, timeout=10)
            subprocess.run(["xdotool", "key", "Return"], check=True, timeout=10)
            click(wait("saved computer address", saved_address, app))
        click(wait("fixture session names on screen", fixture_row, *processes))
        if remote is None:
            wait("live-only attach for session 0", attached, *processes)
        else:
            wait("selected terminal", lambda: "terminal renderers" in capture(terminal_image).casefold(), app)
        subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "40", marker],
                       check=True, timeout=10)
        subprocess.run(["xdotool", "key", "Return"], check=True, timeout=10)
        if remote is None:
            wait(f"exact input bytes for {marker!r} and Return", input_received, *processes)
        wait(f"terminal echo of {marker!r} on screen", echo_visible, *processes)
    print(f"PASS: Watch opened on {remote or 'the private socket'}, fixture row 0 attached and echoed {marker!r}.")
    print(f"./{image.relative_to(ROOT)}")
    print(f"./{terminal_image.relative_to(ROOT)}")


def smoke(binary, remote):
    with binary.open("rb") as source:
        if source.read(4) != b"\x7fELF" or not os.access(binary, os.X_OK):
            raise ValueError(f"Expected a compiled Linux executable: {binary}")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="run-", dir=SCRATCH))
    print(f"Evidence: {run.relative_to(ROOT)}", flush=True)
    # Use a short private directory: Unix socket paths have a 108-byte limit.
    with tempfile.TemporaryDirectory(prefix="mmx-", dir="/tmp") as directory:
        home = Path(directory)
        # Let WebKitGTK select its renderer. Forcing DMA-BUF off can leave
        # Xvfb displaying an earlier frame even after the core echoes Return.
        env = dict(PATH=os.environ["PATH"], HOME=directory, GDK_BACKEND="x11",
                   MOOMUX_SOCKET=str(home / "core.sock"), LIBGL_ALWAYS_SOFTWARE="1",
                   PYTHONDONTWRITEBYTECODE="1")
        for key, folder in (("TMPDIR", "tmp"), ("XDG_RUNTIME_DIR", "runtime"),
                            ("XDG_CACHE_HOME", "cache"), ("XDG_CONFIG_HOME", "config"),
                            ("XDG_DATA_HOME", "data"), ("XDG_STATE_HOME", "state")):
            (home / folder).mkdir(mode=0o700)
            env[key] = str(home / folder)
        # Some container runners cannot create WebKit's user namespace.
        if "WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS" in os.environ:
            env["WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS"] = os.environ["WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS"]
        subprocess.run(["xvfb-run", "-a", "-s", "-screen 0 1280x800x24 -nolisten tcp",
                        "dbus-run-session", "--", sys.executable, Path(__file__).resolve(),
                         binary, "--check-display", run, *(["--remote", remote] if remote else [])],
                       check=True, env=env)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=ROOT / "target/release/moomux-tauri")
    parser.add_argument("--check-display", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--remote", metavar="HOST:PORT", help="use an already running demo core over TCP")
    args = parser.parse_args()
    if args.check_display:
        check_display(args.binary.resolve(), args.check_display, args.remote)
    else:
        smoke(args.binary.resolve(), args.remote)
