import assert from "node:assert/strict";
import test from "node:test";
import { androidUserAgent, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// MainActivity asks window.moomuxAndroidBack() on system Back. It closes the top
// sheet (true) and leaves everything else to the WebView history (false).
test("Android Back closes the top sheet, honours a busy sheet, then falls through", async t => {
  // An updated install: What's New is the sheet that is up at launch.
  const browser = await launchBrowser({ updated: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: androidUserAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  await page.addInitScript(() => {
    window.moomuxAndroidScanner = { postMessage() {
      queueMicrotask(() => this.onmessage({ data: JSON.stringify({ cancelled: true }) }));
    } };
    window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage({ data: "[]" })); } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      if (command === "take_pairing_links") return [];
      return null;
    } } };
  });
  await gotoStoredApp(page);
  const notes = page.locator("#phone-notes");
  await notes.waitFor({ state: "visible" });
  const back = () => page.evaluate(() => window.moomuxAndroidBack());
  const isOpen = id => page.evaluate(id => document.getElementById(id).open, id);

  // An open menu closes first and leaves the sheet under it open.
  await page.evaluate(() => {
    const menu = Object.assign(document.createElement("div"), { id: "back-menu", popover: "auto" });
    document.getElementById("phone-notes").append(menu);
    menu.showPopover();
  });
  assert.equal(await back(), true, "Back is handled while a menu is open");
  assert.equal(await page.evaluate(() => document.getElementById("back-menu").matches(":popover-open")), false, "Back closes the menu");
  assert.equal(await isOpen("phone-notes"), true, "the sheet under the menu stays open");

  await page.evaluate(() => { document.getElementById("phone-notes").oncancel = e => e.preventDefault(); });
  assert.equal(await back(), true, "Back is handled while a busy sheet refuses to close");
  assert.equal(await isOpen("phone-notes"), true, "a busy sheet stays open");

  await page.evaluate(() => { document.getElementById("phone-notes").oncancel = null; });
  assert.equal(await back(), true);
  assert.equal(await isOpen("phone-notes"), false, "Back closes What's New");

  // The first-run chooser follows; Back closes it too, until nothing is open.
  await page.waitForFunction(() => document.getElementById("chooser").open);
  assert.equal(await back(), true);
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  assert.equal(await back(), false, "nothing open: Back goes to the WebView history");
});
