"""Smoke a packaged macOS app. Requires a GUI login, Screen Recording and tesseract."""
import argparse
from contextlib import contextmanager
import ctypes
import os
from pathlib import Path
import plistlib
import signal
import subprocess
import sys
import tempfile

from demo_core import CASES
from release_smoke import running, wait


TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent
SCRATCH = ROOT / ".build/mac-release/smoke"
APP = "Moomux.app"


def executable_path(pid):
    actual = ctypes.create_string_buffer(4096)
    libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
    if libproc.proc_pidpath(pid, actual, len(actual)) > 0:
        return Path(os.fsdecode(actual.value)).resolve()


@contextmanager
def launch_bundle(app, executable, env, run):
    def copied_pid():
        candidates = subprocess.run(["pgrep", "-x", executable.name], text=True, capture_output=True)
        if candidates.returncode not in (0, 1):
            raise RuntimeError(f"pgrep failed: {candidates.stderr}")
        return next((pid for pid in map(int, candidates.stdout.split())
                     if executable_path(pid) == executable), None)

    # -n creates a separate instance even when the same bundle ID is running;
    # -W keeps the LaunchServices client alive for the lifetime of that instance.
    command = ["open", "-n", "-W", "--stdout", run / "app.log", "--stderr", run / "app.err"]
    for key, value in env.items():
        command.extend(["--env", f"{key}={value}"])
    command.extend([app, "--args", "-ApplePersistenceIgnoreState", "YES"])
    with running(command, run / "launch.log") as launcher:
        pid = None
        try:
            pid = wait("LaunchServices to start the copied executable", copied_pid, launcher)
            yield pid, launcher
        finally:
            pid = pid or copied_pid()
            if pid and executable_path(pid) == executable:
                try:
                    os.kill(pid, signal.SIGTERM)
                    try:
                        launcher.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        if executable_path(pid) == executable:
                            os.kill(pid, signal.SIGKILL)
                    wait("copied app to exit", lambda: executable_path(pid) != executable)
                except ProcessLookupError:
                    pass


def smoke(source):
    if source.name != APP or not source.is_dir():
        raise ValueError(f"Expected a packaged {APP}: {source}")
    SCRATCH.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="run-", dir=SCRATCH))
    print(f"Evidence: {run.relative_to(ROOT)}", flush=True)
    trace = run / "core.log"
    image = run / "sessions.png"
    with tempfile.TemporaryDirectory(dir=run) as install, tempfile.TemporaryDirectory(prefix="mmx-") as ipc:
        # A deep worktree path can exceed Darwin's Unix socket path limit.
        sock = Path(ipc) / "core.sock"
        app = Path(install) / APP
        subprocess.run(["ditto", source, app], check=True)
        with (app / "Contents/Info.plist").open("rb") as plist:
            info = plistlib.load(plist)
        if info.get("CFBundleIdentifier") != "app.moomux.Moomux":
            raise RuntimeError("Expected the Moomux bundle identifier")
        executable = app / "Contents/MacOS" / info["CFBundleExecutable"]
        if executable.resolve().parent != app / "Contents/MacOS":
            raise RuntimeError("CFBundleExecutable must be inside the copied bundle")
        home = Path(install) / "home"
        tmp = home / "tmp"
        tmp.mkdir(parents=True)
        env = dict(HOME=str(home), CFFIXED_USER_HOME=str(home), TMPDIR=str(tmp),
                   MOOMUX_SOCKET=str(sock), PATH=os.defpath)
        capture = Path(install) / "capture"
        subprocess.run(["swiftc", TESTS / "mac_key.swift", "-o", capture], check=True)
        with running([sys.executable, TESTS / "demo_core.py", sock], trace) as core:
            wait("disposable core socket", sock.is_socket, core)
            with launch_bundle(app, executable, env, run) as (pid, launcher):
                (run / "process.txt").write_text(f"{pid} {executable.relative_to(ROOT)}\n")
                wait("Watch on private socket", lambda: "watch:open" in trace.read_text(), core, launcher)

                def visible():
                    result = subprocess.run([capture, str(pid), image, "--capture-only"], timeout=10)
                    if result.returncode:
                        return False
                    text = subprocess.check_output(
                        ["tesseract", image, "stdout", "--psm", "11"], text=True, timeout=10)
                    (run / "ocr.txt").write_text(text)
                    normalized = " ".join(text.casefold().split())
                    return all(name.casefold() in normalized for _, name, _ in CASES[:2])

                wait("fixture session names in the app window", visible, core, launcher)
    print(f"PASS: copied app opened Watch and displayed {CASES[0][1]!r} and {CASES[1][1]!r}.")
    print(f"./{image.relative_to(ROOT)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, nargs="?",
                        default=ROOT / "target/release/bundle/macos" / APP)
    smoke(parser.parse_args().bundle.resolve())
