import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

async function exercise(t, delivery) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 } });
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
  // Headless engines keep tabs visible, so deliver the background transition explicitly.
  await page.evaluate(delivery => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    if (delivery === "while hidden") publish("parked");
    delete document.visibilityState;
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    if (delivery === "on return") publish("parked");
  }, delivery);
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
    ["action", "Config"], ["attach", instance],
    ["keys", instance, 97], ["detach", instance],
  ]);
}

for (const delivery of ["while hidden", "on return"]) {
  test(`iPhone: parked Watch delivered ${delivery} discards queued input without revival`, t => exercise(t, delivery));
}
