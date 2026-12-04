import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Resize the window and wait for the page's own resize event, which can land
// several frames after Playwright returns.
async function resizeTo(page, height) {
  const seen = page.evaluate(h => new Promise(done => {
    const check = () => innerHeight === h ? done() : addEventListener("resize", check, { once: true });
    addEventListener("resize", check, { once: true });
    setTimeout(done, 1500); // never hang the suite if the event was coalesced away
  }), height);
  await page.setViewportSize({ width: 412, height });
  await seen;
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

async function openTerminal(t) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "disposable");
    window.received = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "0", project: "Test", name: "Input" }],
        views: { "0": { state: "needs-input" } },
      });
      if (method === "attach") return new Promise(() => {});
      if (method === "keys") window.received.push(...args.data);
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Input: needs-input" }).tap();
  await page.locator(".xterm-helper-textarea").waitFor({state:"attached"});
  return page;
}

test("Android xterm sends Gboard's burst of non-composing 229 edits exactly once", async t => {
  const page = await openTerminal(t);
  await page.locator(".xterm-helper-textarea").evaluate(el => {
    // Same DOM sequence as Gboard, with no opportunity for a timer between edits.
    const key = { key: "Unidentified", keyCode: 229, bubbles: true, composed: true };
    for (const data of "amber ") {
      const input = { data, inputType: "insertText", bubbles: true, composed: true };
      el.dispatchEvent(new KeyboardEvent("keydown", key));
      el.dispatchEvent(new InputEvent("beforeinput", input));
      el.setRangeText(data, el.selectionStart, el.selectionEnd, "end");
      el.dispatchEvent(new InputEvent("input", input));
      el.dispatchEvent(new KeyboardEvent("keyup", key));
    }
  });
  // Flush xterm's deferred textarea reads before comparing all bytes.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.deepEqual(await page.evaluate(() => window.received), [...Buffer.from("amber ")]);
});

test("Android xterm preserves hardware keys, shortcuts, paste and committed composition", async t => {
  const page = await openTerminal(t);
  const cdp = await page.context().newCDPSession(page);
  await page.keyboard.type("amberamber");
  for (const text of ["c", "ca", "caf", "café"]) {
    await cdp.send("Input.imeSetComposition", {
      text, selectionStart: text.length, selectionEnd: text.length,
    });
  }
  await cdp.send("Input.insertText", { text: "café" });
  // xterm reads the committed text in a timer. A person cannot press Enter inside that window.
  await page.waitForFunction(() => window.received.length >= 15);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.received.includes(13));
  await page.keyboard.press("Control+c");
  await page.locator(".xterm-helper-textarea").evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "pasted");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await page.evaluate(() => window.received), [...Buffer.from("amberambercafé\r\x03pasted")]);
});

test("Android reopens the keyboard on the next tap after it was swiped away", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  await page.evaluate(() => {
    window.refocused = 0;
    const el = document.querySelector(".xterm-helper-textarea");
    el.addEventListener("blur", () => { window.blurred = true; });
    el.addEventListener("focus", () => { if (window.blurred) window.refocused++; window.blurred = false; });
  });
  const tap = () => page.evaluate(() => {
    const target = document.querySelector(".xterm-screen");
    const box = target.getBoundingClientRect();
    const touch = new Touch({ identifier: 1, target, clientX: box.left + 40, clientY: box.top + 40 });
    target.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch], changedTouches: [touch] }));
    target.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch] }));
  });
  // A tap while the keyboard is still up changes nothing.
  await tap();
  assert.equal(await page.evaluate(() => refocused), 0);
  // The keyboard goes away: the window grows back while the textarea keeps focus.
  await resizeTo(page, 500);
  await resizeTo(page, 915);
  assert.ok(await textarea.evaluate(el => el === document.activeElement));
  await tap();
  await page.waitForFunction(() => refocused === 1);
  assert.ok(await textarea.evaluate(el => el === document.activeElement));
  // Hide Keyboard (inputmode="none") is respected: no refocus.
  await page.evaluate(() => document.querySelector(".xterm-helper-textarea").setAttribute("inputmode", "none"));
  await resizeTo(page, 500);
  await resizeTo(page, 915);
  await tap();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => refocused), 1);
});

test("Android keyboard button shows Show Keyboard after a swipe-down and reopens it", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const button = page.locator('button[data-key="Keyboard"]');
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
  await resizeTo(page, 500);
  await resizeTo(page, 915);
  await page.waitForFunction(() => document.querySelector('button[data-key="Keyboard"]').getAttribute("aria-label") === "Show Keyboard");
  await page.evaluate(() => {
    window.refocused = 0;
    const el = document.querySelector(".xterm-helper-textarea");
    el.addEventListener("blur", () => { window.blurred = true; });
    el.addEventListener("focus", () => { if (window.blurred) refocused++; window.blurred = false; });
  });
  await button.tap();
  await page.waitForFunction(() => refocused === 1);
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
  // It reopened the system keyboard; the app's own Hide (inputmode) was not touched.
  assert.notEqual(await textarea.getAttribute("inputmode"), "none");
});
