import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("Mac: reconnect keeps the selected remote session and discards stale keyboard input", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 900, height: 780 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.example");
    window.attaches = [];
    window.input = [];
    let reconnect = false;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        const sessions = ["Other", "Selected"].map(id => ({ id, name: id, project: "Test" }));
        args.snapshots.onmessage({
          sessions: reconnect ? sessions.reverse() : sessions,
          views: { Selected: { state: "working" }, Other: { state: "working" } },
        });
        reconnect = true;
        return new Promise((_, reject) => { window.disconnect = reject; });
      }
      if (command === "attach") {
        window.attaches.push(args.request);
        return new Promise(() => {});
      }
      if (command === "keys") {
        const text = new TextDecoder().decode(Uint8Array.from(args.data));
        window.input.push([args.instance, text]);
        if (text === "a") return new Promise(resolve => { window.releaseKey = resolve; });
      }
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Selected: working" }).click();
  const instance = await page.evaluate(() => window.attaches[0].instance);
  await page.keyboard.type("ab");
  await page.waitForFunction(() => Boolean(window.releaseKey));
  await page.evaluate(() => window.disconnect("fixture disconnected"));
  await page.locator("#status").getByText(/disconnected/).waitFor();
  await page.keyboard.type("c");
  await page.locator("#status").getByText(/2 sessions/).waitFor({state:"attached"});
  await page.evaluate(() => window.releaseKey());
  await page.keyboard.type("d");
  await page.waitForFunction(() => window.input.some(([, text]) => text === "d"));
  assert.equal(await page.locator("#title").innerText(), "Selected");
  assert.deepEqual(await page.evaluate(() => window.attaches.map(a => a.id)), ["Selected"]);
  assert.deepEqual(await page.evaluate(() => window.input), [[instance, "a"], [instance, "d"]]);
});
