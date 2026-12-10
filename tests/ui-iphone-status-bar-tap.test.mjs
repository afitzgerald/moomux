import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// phone_navigation.m turns an iOS status-bar tap into a `statusbartap` event.
test("iPhone status-bar tap scrolls the pane under the screen centre to the top", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "take_pairing_links") return [];
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
    } } };
  });
  await page.goto(appUrl);
  await page.evaluate(async () => {
    const pane = Object.assign(document.createElement("div"), { id: "fixture-pane" });
    pane.style.cssText = "position:fixed;inset:0;z-index:999;overflow:auto";
    const tall = document.createElement("p");
    tall.style.height = "3000px";
    pane.append(tall);
    document.body.append(pane);
    // A real pane has been on screen before the tap. WebKit never runs a smooth scroll on a
    // scroller that has not been rendered yet.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    pane.scrollTop = 1200;
  });
  assert.equal(await page.evaluate(() => document.getElementById("fixture-pane").scrollTop), 1200);
  await page.evaluate(() => dispatchEvent(new Event("statusbartap")));
  await page.waitForFunction(() => document.getElementById("fixture-pane").scrollTop === 0);
});
