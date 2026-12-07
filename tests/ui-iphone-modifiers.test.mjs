import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} keybar: sticky modifiers show the keyboard, plain and bracketed clipboard text`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    await page.addInitScript(android => {
      localStorage.setItem("host", "fixture.invalid");
      window.bytes = [];
      window.clip = "a b";
      // Android's WebView refuses page clipboard reads: MainActivity answers through this bridge, which cannot deny.
      if (android) window.moomuxAndroidPaste = {
        postMessage(data) { if (data === "read") Promise.resolve(window.clip).then(text => this.onmessage({ data: text })); },
      };
      else Object.defineProperty(navigator, "clipboard", { value: { readText: async () => {
        if (window.denied) throw Error("denied");
        return window.clip;
      } } });
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") args.snapshots.onmessage({ sessions: [{ id: "s", name: "Keys", project: "Test" }], views: { s: { state: "needs-input" } } });
        if (method === "take_pairing_links") return [];
        if (method === "attach") {
          window.output = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
          return new Promise(() => {});
        }
        if (method === "keys") bytes.push(...args.data);
      } } };
    }, platform === "Android");
    // The page clock lets the double tap below land inside the 300 ms lock window on a slow runner.
    await page.clock.install();
    await page.goto(appUrl);
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Keys: needs-input").tap();
    const tap = name => button(name).tap();
    assert.equal(await button("Ctrl").count(), 1);
    const input = page.locator(".xterm-helper-textarea");
    const keyboard = page.locator('button[data-key="Keyboard"]');
    const originalMode = await input.getAttribute("inputmode");
    const keyboardTo = height => page.evaluate(height => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
      visualViewport.dispatchEvent(new Event("resize"));
    }, height);
    await keyboardTo(500);
    await keyboard.tap();
    await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").inputMode === "none");
    await keyboardTo(852);
    await page.evaluate(android => {
      window.keyboardRequests = 0;
      if (android) {
        document.querySelector(".xterm-helper-textarea").addEventListener("focus", () => keyboardRequests++);
      } else {
        window.webkit = { messageHandlers: { moomuxTerminalAccessory: {
          postMessage({ restoreAttachmentFocus: token }) {
            keyboardRequests++;
            window.dispatchEvent(new CustomEvent("moomux-attachment-focus", { detail: token }));
          },
        } } };
      }
    }, platform === "Android");
    await tap("Ctrl");
    assert.equal(await button("Ctrl").getAttribute("data-state"), "armed");
    assert.equal(await input.getAttribute("inputmode"), originalMode);
    assert.equal(await page.evaluate(() => keyboardRequests), 1);
    assert.ok(await input.evaluate(el => el === document.activeElement));
    if (process.env.MODIFIER_SHOT) await page.screenshot({ path: process.env.MODIFIER_SHOT });
    await page.keyboard.type("cx");
    // A system dismissal leaves the textarea focused with its normal input mode.
    await keyboardTo(500);
    await keyboardTo(852);
    await tap("Alt");
    assert.equal(await page.evaluate(() => keyboardRequests), 2);
    await page.keyboard.insertText("é");
    // A double tap locks. Two Playwright taps can be over 300 ms apart under load, so pause time.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await tap("Ctrl");
    await keyboardTo(500);
    await keyboardTo(852);
    const beforeLock = await page.evaluate(() => keyboardRequests);
    await tap("Ctrl");
    assert.equal(await button("Ctrl").getAttribute("data-state"), "locked");
    assert.equal(await page.evaluate(() => keyboardRequests), beforeLock + 1);
    await page.clock.resume();
    await page.keyboard.type("ad");
    const beforeUnlock = await page.evaluate(() => keyboardRequests);
    await tap("Ctrl");
    assert.equal(await button("Ctrl").getAttribute("data-state"), "inactive");
    assert.equal(await page.evaluate(() => keyboardRequests), beforeUnlock);
    await page.keyboard.type("q");
    await tap("Alt");
    await tap("Ctrl");
    await tap("Arrow Pad");
    await tap("Left Arrow");
    await tap("Arrow Pad");
    await tap("Ctrl");
    await tap("Paste");
    // Ghostty's paste encoder replaces these controls, but leaves others
    // (including tab, BEL and form feed) alone. Exercise both newline forms.
    const filtered = "\x00\x08\x05\x04\x1b\x7f\x03\x1c\x15\x1a\x11\x13\x17\x16\x12\x0f";
    const suffix = "\t\x07\x0c界";
    const clipboardText = `a\nb\r\nc\rd${filtered}${suffix}`;
    await page.evaluate(text => { clip = text; output("\x1b[?2004hREADY"); }, clipboardText);
    await page.locator(".xterm-rows").getByText("READY").waitFor();
    await tap("Paste");
    await page.keyboard.type("z");
    const spaces = " ".repeat(filtered.length);
    const bracketed = `\x1b[200~a\nb\r\nc\rd${spaces}${suffix}\x1b[201~`;
    const expected = `\x03x\x1bé\x01\x04q\x1b[1;7Da b${bracketed}z`;
    assert.deepEqual(await page.evaluate(() => bytes), [...Buffer.from(expected)]);
    // Clipboard permission can outlive a terminal mode change. Use the
    // destination's current mode when the read completes.
    await page.evaluate(() => { clip = new Promise(resolve => { window.finish = resolve; }); });
    await tap("Paste");
    await page.evaluate(() => output("\r\n\x1b[?2004lPLAIN"));
    await page.locator(".xterm-rows").getByText("PLAIN").waitFor();
    await page.evaluate(text => finish(text), clipboardText);
    await page.waitForFunction(n => bytes.length > n, Buffer.byteLength(expected));
    assert.deepEqual(await page.evaluate(() => bytes), [...Buffer.from(`${expected}a\rb\rc\rd${spaces}${suffix}`)]);
    assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
    await tap("Alt");
    // Beyond Swift's 300 ms lock window the second tap disarms instead.
    await new Promise(resolve => setTimeout(resolve, 330));
    await tap("Alt");
    assert.equal(await button("Alt").getAttribute("aria-pressed"), "false");
    if (platform === "iPhone") { // The Android bridge has no refusal to report.
      const afterTyping = await page.evaluate(() => bytes.slice());
      await page.evaluate(() => { window.denied = true; });
      await tap("Ctrl");
      await tap("Paste");
      await page.getByText("Clipboard unavailable.", { exact: false }).waitFor();
      assert.equal(await button("Ctrl").getAttribute("aria-pressed"), "false");
      assert.deepEqual(await page.evaluate(() => bytes), afterTyping);
      await page.evaluate(() => { window.denied = false; });
    }
    await page.evaluate(() => { clip = new Promise(resolve => { window.finish = resolve; }); });
    await tap("Paste");
    await tap("‹ Sessions");
    await tap("Keys: needs-input");
    const before = await page.evaluate(() => bytes.slice());
    await page.evaluate(() => { finish("stale"); return new Promise(resolve => requestAnimationFrame(resolve)); });
    assert.deepEqual(await page.evaluate(() => bytes), before);
  });
}
