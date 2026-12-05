import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

// A fresh install shows What's New first. The computer chooser, and the first-run QR scan
// with it, must follow once it closes (both were skipped while the notes sheet was up).
for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} first launch opens the chooser and the scanner after What's New`, async t => {
    const browser = await launchBrowser({ firstLaunch: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    await page.addInitScript(android => {
      window.scans = 0;
      if (android) {
        window.moomuxAndroidScanner = { postMessage() {
          scans++;
          queueMicrotask(() => this.onmessage({ data: JSON.stringify({ cancelled: true }) }));
        } };
        window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage({ data: "[]" })); } };
      }
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
        if (command === "take_pairing_links") return [];
        if (command === "scan_pairing_qr") { scans++; return null; }
      } } };
    }, platform === "Android");
    await gotoStoredApp(page);
    const notes = page.locator("#phone-notes");
    await notes.waitFor({ state: "visible" });
    assert.equal(await page.locator("#chooser").evaluate(el => el.open), false);
    assert.equal(await page.evaluate(() => scans), 0, "no camera behind What's New");
    await notes.evaluate(el => el.close());
    await page.waitForFunction(() => document.getElementById("chooser").open);
    await page.waitForFunction(() => scans === 1);
  });
}
