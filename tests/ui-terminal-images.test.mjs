import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// A 12×12 red Sixel block: two six-pixel bands of twelve full columns.
const sixel = "\x1bPq#0;2;100;0;0#0!12~-#0!12~\x1b\\";
// A 40×40 red PNG as an iTerm2 inline image. The addon needs size= (bytes), as imgcat sends.
const iip = "\x1b]1337;File=size=297;inline=1;width=10:iVBORw0KGgoAAAANSUhEUgAAACgAAAAoAQMAAAC2MCouAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAADUExURf8AABniCTcAAAAHdElNRQfqDAIEMgIQhSpPAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTAyVDA0OjUwOjAyKzAwOjAwzm/zWwAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0wMlQwNDo1MDowMiswMDowML8yS+cAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMDJUMDQ6NTA6MDIrMDA6MDDoJ2o4AAAADElEQVQI12NgGFkAAADwAAHXt5aiAAAAAElFTkSuQmCC\x07";

for (const [kind, image] of [["Sixel", sixel], ["iTerm2", iip]]) for (const phone of [false, true]) test(`${phone ? "iPhone" : "Mac"} xterm.js draws inline ${kind} images`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage(phone
    ? { userAgent: "iPhone", viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }
    : { userAgent: "Macintosh", viewport: { width: 1060, height: 800 } });
  await page.addInitScript(([phone, sixel]) => {
    window.moomuxDesktop = !phone;
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", project: "Test", name: "Images" }], views: { 7: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        // A real attach answers after a round trip to tmux. The addon compiles its Sixel decoder
        // asynchronously when the pane opens and drops Sixel data that arrives before it is ready;
        // WebKit finishes that compile later than Chromium, so bytes sent synchronously lose the image.
        setTimeout(() => args.bytes.onmessage(new TextEncoder().encode(`before\r\n${sixel}\r\nafter`).buffer), 50);
        return new Promise(() => {});
      }
      if (method === "session_action") return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
    } } };
  }, [phone, image]);
  // Under the app's real CSP: the Sixel decoder is WebAssembly and needs 'wasm-unsafe-eval'.
  await gotoStoredApp(page, { csp: true });
  const row = page.getByRole("button", { name: "Images: working" });
  await (phone ? row.tap() : row.click());
  await page.locator(".xterm-rows").getByText("after").waitFor();
  // The addon draws onto its own canvas layer above the text.
  const red = await page.waitForFunction(() => {
    const layer = document.querySelector("canvas.xterm-image-layer");
    if (!layer?.width) return false;
    const { data } = layer.getContext("2d").getImageData(0, 0, layer.width, layer.height);
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 50 && data[i + 3] > 200) return true;
    return false;
  }, null, { timeout: 5000 });
  assert.ok(await red.jsonValue());
});
