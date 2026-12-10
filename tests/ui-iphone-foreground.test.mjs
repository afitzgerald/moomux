import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { appUrl, chromiumOnly } from "./ui-browser.mjs";

async function exercise(t, delivery) {
  // Default focus emulation makes background tabs report document.hidden=false.
  const server = await chromium.launchServer({
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" }),
    args: ["--remote-debugging-port=0"],
  });
  t.after(() => server.close());
  const profile = server.process().spawnargs.find(s => s.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
  const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
  const context = browser.contexts()[0];
  const page = await context.newPage();
  await page.setViewportSize({ width: 393, height: 852 });
  await (await context.newCDPSession(page)).send("Emulation.setUserAgentOverride", { userAgent: "iPhone" });
  await page.addInitScript(() => {
    localStorage.setItem("host", "disposable");
    // New notes would open a sheet over the list.
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        window.publish = state => args.snapshots.onmessage({
          sessions: [{ id: "1", name: "Selected", project: "Test" }], views: { 1: { state } },
        });
        publish("working");
      }
      if (method === "attach") {
        calls.push(["attach", args.request.instance]);
        return new Promise(() => {});
      }
      if (method === "keys") {
        calls.push(["keys", args.instance, ...args.data]);
        return new Promise(resolve => { window.finishKey = resolve; });
      }
      if (method === "detach") calls.push(["detach", args.instance]);
      if (method === "session_action") calls.push(["action", args.action.method]);
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Selected: working" }).click();
  await page.keyboard.type("ab"); // The bridge has 'a'; 'b' is queued.
  await page.waitForFunction(() => !!window.finishKey);
  const other = await context.newPage();
  await other.bringToFront();
  assert.ok(await page.evaluate(() => document.hidden));
  if (delivery === "while hidden") await page.evaluate(() => publish("parked"));
  await page.bringToFront();
  assert.equal(await page.evaluate(() => document.visibilityState), "visible");
  if (delivery === "on return") await page.evaluate(() => publish("parked"));
  await page.evaluate(() => finishKey());
  await page.keyboard.type("c");
  // The session ended under the terminal, so its screen closes back to the list.
  await page.getByRole("button", { name: "Selected: parked" }).click();
  assert.equal(await page.locator("#heading").innerText(), "Selected");
  assert.ok(await page.getByRole("button", { name: "Resume session", exact: true }).isVisible());
  assert.equal(await page.locator(".xterm").count(), 0);
  const calls = await page.evaluate(() => window.calls.filter(([method, action]) =>
    method !== "action" || action !== "WorktreeStatus"));
  const instance = calls.find(([method]) => method === "attach")[1];
  assert.deepEqual(calls, [
    ["action", "Config"], ["attach", instance], ["action", "GhosttyConfig"],
    ["keys", instance, 97], ["detach", instance],
  ]);
}

for (const delivery of ["while hidden", "on return"]) {
  test(`iPhone: parked Watch delivered ${delivery} discards queued input without revival`,
    { skip: chromiumOnly("a hidden page: Playwright's WebKit keeps every page visible") }, t => exercise(t, delivery));
}
