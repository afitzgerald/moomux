"""Private Unix socket proxy for the reconnect smoke test."""
import asyncio
from concurrent.futures import Future
from copy import deepcopy
import json
from pathlib import Path
import socket
import threading
import time


async def relay(reader, writer=None):
    while data := await reader.read(65536):
        if writer is not None:
            writer.write(data)
            await writer.drain()


class ReconnectProxy:
    def __init__(self, front_socket, core_socket):
        self.front_socket = Path(front_socket)
        self.core_socket = str(core_socket)
        self._lock = threading.Lock()
        self._methods = []
        self._captures = []
        self._attach = None
        self._resume = None
        self._sent_snapshot = False

    @property
    def methods(self) -> list[str]:
        with self._lock:
            return self._methods.copy()

    @property
    def captures(self):
        with self._lock:
            return deepcopy(self._captures)

    def __enter__(self):
        ready = Future()
        self._thread = threading.Thread(target=self._run, args=(ready,), daemon=True)
        self._thread.start()
        ready.result(timeout=5)
        return self

    def _run(self, ready):
        async def serve(listener):
            self._loop = asyncio.get_running_loop()
            self._stop = asyncio.Event()
            server = await asyncio.start_unix_server(self._forward, sock=listener)
            ready.set_result(None)
            try:
                await self._stop.wait()
            finally:
                server.close()
                # asyncio.run cancels the remaining connection handlers on exit.

        try:
            with socket.socket(socket.AF_UNIX) as listener:
                listener.bind(str(self.front_socket))
                try:
                    self.front_socket.chmod(0o600)
                    asyncio.run(serve(listener))
                finally:
                    self.front_socket.unlink(missing_ok=True)
        except Exception as exc:
            if ready.done():
                raise
            ready.set_exception(exc)

    def __exit__(self, *_):
        self._loop.call_soon_threadsafe(self._stop.set)
        self._thread.join(timeout=5)
        if self._thread.is_alive():
            raise TimeoutError("reconnect proxy did not stop")

    def interrupt(self, *, hold_reconnect=False) -> float:
        """Drop the current Attach on both sockets; return its monotonic cut time."""
        async def disconnect():
            if self._attach is None:
                raise RuntimeError("no active Attach to interrupt")
            timestamp = time.monotonic()
            if hold_reconnect:
                self._resume = asyncio.Event()
            for writer in self._attach:
                writer.transport.abort()
            self._attach = None
            return timestamp

        return asyncio.run_coroutine_threadsafe(disconnect(), self._loop).result(timeout=5)

    def resume_attach(self):
        """Release the ACK for the next Attach after an explicitly held reconnect."""
        self._loop.call_soon_threadsafe(self._resume.set)

    @staticmethod
    def _as_working(snapshot):
        value = json.loads(snapshot)
        for view in (value.get("views") or {}).values():
            if view.get("state") == "unknown":
                view["state"] = "working"
        return json.dumps(value).encode() + b"\n"

    async def _forward(self, front_reader, front):
        core = None
        pair = None
        pumps = []
        try:
            request = await front_reader.readline()
            if not request:
                return
            method = json.loads(request)["method"]
            with self._lock:
                self._methods.append(method)
            core_reader, core = await asyncio.open_unix_connection(
                self.core_socket, limit=16 * 1024 * 1024
            )
            core.write(request)
            await core.drain()

            if method not in ("Attach", "AttachExisting", "Watch"):
                core.write_eof()
                response = await core_reader.read()
                if method == "Capture" and response:
                    envelope = json.loads(response)
                    with self._lock:
                        self._captures.append(envelope)
                front.write(response)
                await front.drain()
                return

            first = await core_reader.readline()
            if not first:
                return
            if method in ("Attach", "AttachExisting"):
                if self._resume is not None:
                    await self._resume.wait()
                    self._resume = None
                pair = (front, core)
                self._attach = pair
                front.write(first)
                output = front
            else:
                if not self._sent_snapshot:
                    # A tmux session with no agent is "unknown" to a real core, and the app offers
                    # Kill tmux only for a working, background, done or needs-input session.
                    first = self._as_working(first)
                    front.write(first)
                    self._sent_snapshot = True
                output = None  # Consume all later Watch updates without publishing them.
            await front.drain()
            pumps = [
                asyncio.create_task(relay(core_reader, output)),
                asyncio.create_task(relay(front_reader, core)),
            ]
            await asyncio.wait(pumps, return_when=asyncio.FIRST_COMPLETED)
        except OSError:
            pass  # Either peer may disappear during a reconnect.
        finally:
            if pair is self._attach:
                self._attach = None
            for task in pumps:
                task.cancel()
            if core is not None:
                core.close()
            front.close()
            await asyncio.gather(*pumps, return_exceptions=True)
