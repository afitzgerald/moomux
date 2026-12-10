import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, engine, launchBrowser } from "./ui-browser.mjs";

// Android shrinks only the visual viewport for its keyboard; the window keeps its height.
// The page gets a stand-in visualViewport (installed in openTerminal) to drive that.
async function keyboardTo(page, height) {
  await page.evaluate(h => {
    visualViewport.height = h;
    visualViewport.dispatchEvent(new Event("resize"));
  }, height);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

// Two taps' touch events in one task: separate Playwright taps can land past a double-tap
// window (300 ms on the keyboard button, 500 ms for selection) on a busy CI runner.
function doubleTap(page, x, y) {
  return page.evaluate(([x, y]) => {
    for (const identifier of [1, 2]) {
      // Look up the target per tap: a refocus between taps can redraw the row under the finger.
      const target = document.elementFromPoint(x, y);
      const touch = new Touch({ identifier, target, clientX: x, clientY: y });
      const init = { bubbles: true, cancelable: true, composed: true };
      target.dispatchEvent(new TouchEvent("touchstart", { ...init, touches: [touch], targetTouches: [touch], changedTouches: [touch] }));
      target.dispatchEvent(new TouchEvent("touchend", { ...init, touches: [], targetTouches: [], changedTouches: [touch] }));
    }
  }, [x, y]);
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
    const viewport = Object.assign(new EventTarget(), { height: 915, width: 412, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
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
  await page.keyboard.type("amberamber");
  // Only CDP drives a real IME composition (Input.imeSetComposition). Page-made composition events
  // would skip the browser's own textarea edits, so WebKit commits the same text without composing.
  if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    for (const text of ["c", "ca", "caf", "café"]) {
      await cdp.send("Input.imeSetComposition", {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
    }
  }
  await page.keyboard.insertText("café");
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
  // The keyboard opens (Android shrinks the visual viewport); a tap while it is up changes nothing.
  await keyboardTo(page, 500);
  await tap();
  assert.equal(await page.evaluate(() => refocused), 0);
  // The keyboard goes away: the viewport grows back while the textarea keeps focus.
  await keyboardTo(page, 915);
  assert.ok(await textarea.evaluate(el => el === document.activeElement));
  await tap();
  await page.waitForFunction(() => refocused === 1);
  assert.ok(await textarea.evaluate(el => el === document.activeElement));
  // Hide Keyboard (inputmode="none") is respected: no refocus.
  await page.evaluate(() => document.querySelector(".xterm-helper-textarea").setAttribute("inputmode", "none"));
  await keyboardTo(page, 500);
  await keyboardTo(page, 915);
  await tap();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => refocused), 1);
});

test("Android keyboard button shows Show Keyboard after a swipe-down and reopens it", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const button = page.locator('button[data-key="Keyboard"]');
  await keyboardTo(page, 500);
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
  await keyboardTo(page, 915);
  await page.waitForFunction(() => document.querySelector('button[data-key="Keyboard"]').getAttribute("aria-label") === "Show Keyboard");
  await page.evaluate(() => {
    window.refocused = 0;
    const el = document.querySelector(".xterm-helper-textarea");
    el.addEventListener("blur", () => { window.blurred = true; });
    el.addEventListener("focus", () => { if (window.blurred) refocused++; window.blurred = false; });
  });
  await button.tap();
  await page.waitForFunction(() => refocused === 1);
  await keyboardTo(page, 500);
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
  // It reopened the system keyboard; the app's own Hide (inputmode) was not touched.
  assert.notEqual(await textarea.getAttribute("inputmode"), "none");
});

// Android leaves the keyboard closed for the focus an attach gives the terminal. The button used
// to read that as "up", so a tap showed the keyboard and then hid it 300 ms later.
test("Android keyboard button opens a keyboard that an attach left closed", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const button = page.locator('button[data-key="Keyboard"]');
  assert.equal(await button.getAttribute("aria-label"), "Show Keyboard");
  await page.evaluate(() => {
    window.blurs = 0;
    document.querySelector(".xterm-helper-textarea").addEventListener("blur", () => blurs++);
  });
  await button.tap();
  await page.waitForFunction(() => blurs === 1); // reopen: blur, then focus
  assert.notEqual(await textarea.getAttribute("inputmode"), "none");

  // The touch itself can start the keyboard; once it is up, the timer must not blur it away.
  await keyboardTo(page, 915);
  // Raise it from the tap's own touchend, after the button read it as closed: a separate call
  // after the tap can land past the button's 300 ms timer on a busy runner.
  await page.evaluate(() => {
    blurs = 0;
    addEventListener("touchend", () => {
      visualViewport.height = 500;
      visualViewport.dispatchEvent(new Event("resize"));
    }, { once: true });
  });
  await button.tap();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => blurs), 0);
  assert.notEqual(await textarea.getAttribute("inputmode"), "none");
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
});

test("Android keyboard button hides an open keyboard, and a double tap sends Return", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const button = page.locator('button[data-key="Keyboard"]');
  await keyboardTo(page, 500);
  assert.equal(await button.getAttribute("aria-label"), "Hide Keyboard");
  await button.tap();
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").getAttribute("inputmode") === "none");
  assert.equal(await button.getAttribute("aria-label"), "Show Keyboard");

  // Show it again, then double-tap: Return, and the keyboard stays.
  await button.tap();
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").getAttribute("inputmode") !== "none");
  await keyboardTo(page, 500);
  const box = await button.boundingBox();
  await doubleTap(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.received.includes(13));
  await page.waitForTimeout(400);
  assert.notEqual(await textarea.getAttribute("inputmode"), "none");
});

test("Android Paste reads the clipboard through the app, not navigator.clipboard", async t => {
  const page = await openTerminal(t);
  await page.locator(".xterm-helper-textarea").focus();
  await page.evaluate(() => {
    navigator.clipboard.readText = () => Promise.reject(Error("WebView refuses clipboard reads"));
    window.moomuxAndroidPaste = {
      postMessage(data) { if (data === "read") queueMicrotask(() => this.onmessage({ data: "from android" })); },
    };
  });
  await page.getByRole("button", { name: "Paste" }).tap();
  await page.waitForFunction(() => window.received.length >= 12);
  assert.equal(Buffer.from(await page.evaluate(() => window.received)).toString(), "from android");
  assert.ok(await page.locator(".keybar-feedback").isHidden());
});

// Counterpart of ui-iphone-keyboard-toggle, which reads the keyboard through UIKit and `window.webkit`.
// Android reads the visual viewport, so the same Return rules are asserted against that.
test("Android keyboard button: single taps send no input; a double tap or Shift+Enter sends one unmodified Return", async t => {
  const page = await openTerminal(t);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const button = page.locator('button[data-key="Keyboard"]');
  await keyboardTo(page, 500);
  await page.getByRole("button", { name: "Alt", exact: true }).tap();
  const box = await button.boundingBox();
  await doubleTap(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.received.length === 1);
  await page.keyboard.type("x");
  // The double tap cleared the armed Alt: a plain x follows the Return.
  assert.deepEqual(await page.evaluate(() => window.received), [13, 120]);
  await button.tap();
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").getAttribute("inputmode") === "none");
  assert.deepEqual(await page.evaluate(() => window.received), [13, 120], "a single tap changes only the input mode");
  await button.focus();
  await page.keyboard.press("Shift+Enter");
  assert.deepEqual(await page.evaluate(() => window.received), [13, 120, 13]);
});
