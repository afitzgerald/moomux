"""Wire-level coverage for the interactive demo's Git fixtures."""
import asyncio
import base64
import json
import unittest

from demo_core import RECONNECT_PATH, RECONNECT_TEXT, line, serve


class DemoGitTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.server = await asyncio.start_server(serve, "127.0.0.1", 0)
        self.port = self.server.sockets[0].getsockname()[1]

    async def asyncTearDown(self):
        self.server.close()
        await self.server.wait_closed()

    async def rpc(self, method, **args):
        reader, writer = await asyncio.open_connection("127.0.0.1", self.port)
        writer.write(line({"method": method, "args": args}))
        await writer.drain()
        reply = json.loads(await reader.readline())
        writer.close()
        await writer.wait_closed()
        return reply if method == "Watch" else reply["result"]

    async def test_watch_and_git_calls_agree(self):
        snapshot = await self.rpc("Watch")
        sessions = (await self.rpc("Sessions"))["sessions"]
        self.assertEqual(snapshot["sessions"], sessions)
        flags = set()
        for session in sessions:
            sid = session["id"]
            view = snapshot["views"][sid]
            status = await self.rpc("WorktreeStatus", id=sid)
            summary = await self.rpc("ChangeSummary", id=sid)
            diff = await self.rpc("Diff", id=sid)
            self.assertTrue(session["branch"])
            self.assertEqual(diff["base"], "main")
            self.assertTrue(view["git_ok"] and status["ok"] and diff["ok"] and summary["ok"])
            self.assertEqual((status["dirty"], status["unpushed"]), (view["dirty"], view["unpushed"]))
            self.assertEqual((bool(summary["files"]), bool(summary["commits"])),
                             (view["dirty"], view["unpushed"]))
            flags.add((view["dirty"], view["unpushed"]))
            self.assertEqual(summary["files"], len(diff["uncommitted"]))
            paths = [s[6:] for s in diff["patch"].splitlines() if s.startswith("+++ b/")]
            self.assertTrue(set(diff["uncommitted"]).issubset(paths))
            for path in paths:
                before = await self.rpc("ReadBaseFile", id=sid, path=path, commit=diff["commit"])
                after = await self.rpc("ReadFile", id=sid, path=session["worktree_path"] + "/" + path)
                for prefix, reply in [("-", before), ("+", after)]:
                    text = base64.b64decode(reply["data"]).decode()
                    self.assertIn(prefix + text.splitlines()[0] + "\n", diff["patch"])
        self.assertEqual(len(flags), 4)
        self.assertEqual(sessions[0]["ticket"], "DEMO-42")
        self.assertTrue(sessions[0]["pr"])
        self.assertEqual(snapshot["views"]["0"]["pr"]["state"], "OPEN")

    async def test_parked_smoke_contract(self):
        diff = await self.rpc("Diff", id="2")
        self.assertEqual(diff["patch"], "--- a/reconnect.txt\n+++ b/reconnect.txt\n@@ -1 +1 @@\n-offline\n+restored\n")
        file = await self.rpc("ReadFile", id="2", path=RECONNECT_PATH)
        self.assertEqual(base64.b64decode(file["data"]).decode(), RECONNECT_TEXT)
