"""A real moomux serve, session store and tmux, all under a temporary home."""
from contextlib import contextmanager
import json
import os
import shlex
import socket
import tempfile
import time
from pathlib import Path
import subprocess
from tmux_fixture import start, tmux


@contextmanager
def real_core(directory, sock, second=False, agent_log=None, extra_sessions=()):
    """Optionally log agent launches, one executable name per line, under directory."""
    home = Path(directory)
    config = home / "config" / "moomux"
    config.mkdir(parents=True)
    (home / ".claude" / "sessions").mkdir(parents=True)
    work = home / "work"
    work.mkdir()
    # This is where tmux resolves its default socket under TMUX_TMPDIR.
    server_dir = home / f"tmux-{os.getuid()}"
    server_dir.mkdir(mode=0o700)
    server = str(server_dir / "default")
    config.joinpath("config.toml").write_text(f'[projects.trial]\nrepo = "{work}"\n')
    session = {"id": "trial:echo", "name": "Terminal trial", "project": "trial",
               "worktree_path": str(work), "tmux_session": "trial", "branch": "trial",
               "created_at": "2026-01-01T00:00:00Z"}
    sessions = {session["id"]: session}
    if second:
        sessions["trial:second"] = dict(session, id="trial:second", name="Second pane", tmux_session="second")
    for name in extra_sessions:
        sessions[f"trial:{name}"] = dict(session, id=f"trial:{name}", name=name, tmux_session=name)
    config.joinpath("sessions.json").write_text(json.dumps({"version": 1, "sessions": sessions}))
    env = dict(os.environ, HOME=directory, XDG_CONFIG_HOME=str(config.parent),
               XDG_DATA_HOME=str(home / "data"), TMUX_TMPDIR=directory)
    env.pop("TMUX", None)
    env.pop("TMUX_PANE", None)
    if agent_log is not None:
        root = home.resolve()
        log = (root / agent_log).resolve()
        log.relative_to(root)
        log.parent.mkdir(parents=True, exist_ok=True)
        log.touch()
        bin_dir = root / "agent-bin"
        bin_dir.mkdir()
        for name in ("claude", "codex", "opencode", "antigravity", "agy"):
            stub = bin_dir / name
            stub.write_text(
                "#!/bin/sh\n"
                'if [ "$#" -eq 1 ]; then\n'
                '  case "$1" in --version|-v|-V|version|--help|-h) exit 0;; esac\n'
                "fi\n"
                f"printf '%s\\n' {name} >> {shlex.quote(str(log))}\n"
            )
            stub.chmod(0o755)
        env.update(PATH=f"{bin_dir}{os.pathsep}{env['PATH']}", SHELL="/bin/sh")
        # A login shell may reorder PATH via the system profile.
        (home / ".profile").write_text(f'export PATH={shlex.quote(str(bin_dir))}:"$PATH"\n')
    # EnsureTmux recreates even a live session if the active pane is in the
    # wrong directory. Seed the pane in the recorded worktree.
    start(server, work, env)
    try:
        if agent_log is not None:
            tmux(server, "new-session", "-d", "-s", "sentinel", "-c", str(work), "exec cat", env=env)
        if second:
            tmux(server, "new-session", "-d", "-s", "second", "-c", str(work), "printf 'Second echo pane\\n'; exec cat", env=env)
        for name in extra_sessions:
            tmux(server, "new-session", "-d", "-s", name, "-c", str(work), "exec cat", env=env)
        process = subprocess.Popen(["moomux", "serve", "-socket", sock], env=env)
        try:
            yield server
        finally:
            process.terminate()
            process.wait(timeout=10)
    finally:
        tmux(server, "kill-server")


def quiet_detach():
    """Isolate daemon teardown from the GUI, Rust client, and terminal engine."""
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="mmx-") as directory:
        sock = str(Path(directory) / "core.sock")
        with real_core(directory, sock) as server:
            deadline = time.monotonic() + 10
            while not Path(sock).exists():
                if time.monotonic() > deadline:
                    raise RuntimeError("core did not start")
                time.sleep(0.05)
            tmux(server, "set-option", "-g", "status", "off")
            for run in range(1, 4):
                with socket.socket(socket.AF_UNIX) as client:
                    client.settimeout(5)
                    client.connect(sock)
                    args = {"id":"trial:echo", "cols":80, "rows":24}
                    client.sendall((json.dumps({"method":"Attach", "args":args}) + "\n").encode())
                    with client.makefile("rb", buffering=0) as raw:
                        assert json.loads(raw.readline())["result"]["ok"]
                    client.sendall(b"round trip")
                    client.settimeout(1)
                    try:
                        while client.recv(32768):
                            pass
                    except TimeoutError:
                        pass
                time.sleep(2)
                before = tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.strip()
                # Only the private cat pane, never a real agent.
                tmux(server, "send-keys", "-t", "trial", "Space")
                time.sleep(0.2)
                after = tmux(server, "list-clients", "-F", "#{client_pid}", capture_output=True, text=True).stdout.strip()
                print(f"Run {run}: after socket close: {before or 'none'}; after echo redraw: {after or 'none'}")


if __name__ == "__main__":
    quiet_detach()
