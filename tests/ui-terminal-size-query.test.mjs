import assert from "node:assert/strict";
import test from "node:test";
import { androidUserAgent, appUrl, launchBrowser } from "./ui-browser.mjs";

const phone = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
const desktop = { viewport: { width: 1060, height: 800 } };
const profiles = [
  ["iPhone", { userAgent: "iPhone", ...phone }],
  ["Android", { userAgent: androidUserAgent, ...phone }],
  ["Mac", { userAgent: "Macintosh", ...desktop }],
  ["Windows", { userAgent: "Windows NT 10.0", ...desktop }],
  ["Ubuntu", { userAgent: "X11; Linux x86_64", ...desktop }],
];

// After a resize tmux asks for the size in characters (CSI 18 t) and in pixels (CSI 14 t). It
// already has the character size from the PTY, and a phone's answer can arrive after a newer
// resize. tmux then draws for the old height, and scrolling repeats and mixes rows.
for (const [name, options] of profiles) test(`${name}: the terminal reports its size to tmux in pixels only`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  await page.addInitScript(isDesktop => {
    window.moomuxDesktop = isDesktop;
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    window.keys = "";
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", project: "Test", name: "Size" }], views: { 7: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        // tmux's order. The cursor report (CSI 6 n) comes last, so its answer marks the end.
        setTimeout(() => args.bytes.onmessage(new TextEncoder().encode("\x1b[18t\x1b[14t\x1b[6n").buffer), 50);
        return new Promise(() => {});
      }
      if (method === "keys") window.keys += new TextDecoder().decode(new Uint8Array(args.data));
      if (method === "session_action") return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
    } } };
  }, !options.isMobile);
  await page.goto(appUrl);
  const row = page.getByRole("button", { name: "Size: working" });
  await (options.isMobile ? row.tap() : row.click());
  await page.waitForFunction(() => /\x1b\[\d+;\d+R/.test(window.keys));
  const keys = await page.evaluate(() => window.keys);
  assert.match(keys, /\x1b\[4;\d+;\d+t/, "tmux needs the pixel size for Sixel images");
  assert.doesNotMatch(keys, /\x1b\[8;/, "a late character size makes tmux draw for the wrong height");
});
