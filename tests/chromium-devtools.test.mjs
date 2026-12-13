import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { waitForDevToolsPort } from "./chromium-devtools.mjs";

async function profile(t) {
  const path = await mkdtemp(join(tmpdir(), "moomux-devtools-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return {
    child: { spawnargs: [`--user-data-dir=${path}`], exitCode: null, signalCode: null },
    file: join(path, "DevToolsActivePort"),
  };
}

test("waits for the complete DevTools port after a missing or partial file", async t => {
  const { child, file } = await profile(t);
  const contents = ["43", "43210\n/devtools/browser/fixture"];
  const port = await waitForDevToolsPort(child, {
    pause: async () => {
      assert.ok(contents.length, "browser port was never recognized");
      await writeFile(file, contents.shift());
    },
  });
  assert.equal(port, 43210);
  assert.deepEqual(contents, []);
});

test("reports unrelated file errors and Chromium exit", async t => {
  const { child, file } = await profile(t);
  await mkdir(file);
  await assert.rejects(waitForDevToolsPort(child), { code: "EISDIR" });
  await rm(file, { recursive: true });
  child.exitCode = 7;
  await assert.rejects(waitForDevToolsPort(child), /Chromium exited.*7/);
});

test("reports a timeout when Chromium never publishes its port", async t => {
  const { child } = await profile(t);
  await assert.rejects(waitForDevToolsPort(child, { timeout: 0 }), /Timed out.*DevToolsActivePort/);
});
