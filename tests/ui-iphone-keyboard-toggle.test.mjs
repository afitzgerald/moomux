import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// iPhone only: the toggle reads the keyboard from UIKit (window.webkit) and focus. Android reads the visual viewport;
// "Android keyboard button" in ui-android-input.test.mjs asserts that path and the same Return bytes.
test("iPhone keyboard toggle: single taps change only input mode; double taps send one unmodified Return", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({ sessions: [{ id: "s", name: "Keys", project: "Test" }], views: { s: { state: "needs-input" } } });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        calls.push([method, args.request.instance]);
        return new Promise(() => {});
      }
      if (method === "keys" || method === "detach") calls.push([method, args.instance, args.data]);
    } } };
  });
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Keys: needs-input").tap();
  assert.equal(await button("Hide Keyboard").count(), 1);
  const input = page.locator(".xterm-helper-textarea");
  const doubleTap = () => page.locator('button[data-key="Keyboard"]').evaluate(b => { b.click(); b.click(); });
  const original = await input.getAttribute("inputmode");
  await button("Hide Keyboard").tap();
  await button("Show Keyboard").waitFor();
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").getAttribute("inputmode") === "none");
  assert.ok(await input.evaluate(el => el === document.activeElement));
  await button("Show Keyboard").tap();
  await button("Hide Keyboard").waitFor();
  assert.equal(await input.getAttribute("inputmode"), original);
  // UIKit can dismiss a keyboard while the DOM textarea still has focus.
  await page.evaluate(() => {
    for (const height of [500, 852]) {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
      visualViewport.dispatchEvent(new Event("resize"));
    }
    window.webkit = { messageHandlers: { moomuxTerminalAccessory: {
      postMessage({ restoreAttachmentFocus: token }) {
        window.dispatchEvent(new CustomEvent("moomux-attachment-focus", { detail: token }));
        window.requestedKeyboard = true;
      },
    } } };
  });
  await button("Show Keyboard").tap();
  await page.waitForFunction(() => window.requestedKeyboard);
  assert.ok(await input.evaluate(el => el === document.activeElement));
  assert.equal(await input.getAttribute("inputmode"), original);
  const instance = await page.evaluate(() => calls[0][1]);
  const trace = [["attach", instance]];
  assert.deepEqual(await page.evaluate(() => calls), trace);
  await button("Alt").tap();
  await doubleTap(); // both taps inside the 300 ms window, even under load
  await page.keyboard.type("x");
  trace.push(["keys", instance, [13]], ["keys", instance, [120]]);
  await button("Hide Keyboard").tap();
  await button("Show Keyboard").waitFor();
  await doubleTap();
  await page.waitForTimeout(350);
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").getAttribute("inputmode") === "none");
  trace.push(["keys", instance, [13]]);
  assert.deepEqual(await page.evaluate(() => calls), trace);
  if (process.env.KEYBOARD_TOGGLE_SHOT) await page.screenshot({ path: process.env.KEYBOARD_TOGGLE_SHOT });
  await button("Show Keyboard").focus();
  await page.keyboard.press("Shift+Enter");
  trace.push(["keys", instance, [13]]);
  assert.deepEqual(await page.evaluate(() => calls), trace);
});
