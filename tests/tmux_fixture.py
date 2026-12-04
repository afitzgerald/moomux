"""A real PTY attached to a private tmux server, for the Mac smoke test."""
import asyncio
import fcntl
import os
import pty
import struct
import subprocess
import termios


def tmux(socket, *args, **kwargs):
    env = dict(kwargs.pop("env", os.environ), TERM="xterm-256color")
    env.pop("TMUX", None)
    env.pop("TMUX_PANE", None)
    return subprocess.run(["tmux", "-S", socket, *args], env=env, check=True, **kwargs)


def start(socket, cwd=None, env=None):
    # cat echoes input; nothing typed in this test is interpreted as a command.
    directory = ["-c", str(cwd)] if cwd else []
    tmux(socket, "-f", "/dev/null", "new-session", "-d", "-s", "trial", *directory,
         "printf 'Disposable echo pane (real tmux)\\n'; exec cat", env=env or os.environ)


def resize(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


async def attach(socket, reader, writer, token, sizes, cols, rows):
    master, slave = pty.openpty()
    loop = asyncio.get_running_loop()
    process = None
    try:
        resize(master, cols, rows)
        env = {k: v for k, v in os.environ.items() if k not in ("TMUX", "TMUX_PANE")}
        env["TERM"] = "xterm-256color"
        process = await asyncio.create_subprocess_exec(
            "tmux", "-S", socket, "attach-session", "-t", "=trial",
            stdin=slave, stdout=slave, stderr=slave, env=env, start_new_session=True,
            # Acquire the slave after setsid so TIOCSWINSZ notifies this client.
            preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0))
        os.close(slave)
        slave = None
        sizes[token] = master

        async def output():
            while True:
                ready = loop.create_future()
                loop.add_reader(master, lambda: None if ready.done() else ready.set_result(None))
                try:
                    await ready
                finally:
                    loop.remove_reader(master)
                data = os.read(master, 16384)
                if not data:
                    return
                writer.write(data)
                await writer.drain()

        async def input_bytes():
            while data := await reader.read(16384):
                view = memoryview(data)
                while view:
                    view = view[os.write(master, view):]
        tasks = [asyncio.create_task(output()), asyncio.create_task(input_bytes())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    finally:
        sizes.pop(token, None)
        os.close(master)
        if slave is not None:
            os.close(slave)
        if process is not None:
            await process.wait()
