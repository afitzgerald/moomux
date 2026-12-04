import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// `bytes` sets the terminal up: tmux's mouse mode, or a full-screen app.
async function phonePane(t, bytes) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  await page.addInitScript(bytes => {
    localStorage.setItem("host", "fixture.invalid");
    window.keys = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", project: "Test", name: "Scroll" }], views: { 7: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") { args.bytes.onmessage(new TextEncoder().encode(bytes).buffer); return new Promise(() => {}); }
      if (method === "keys") keys.push(new TextDecoder().decode(new Uint8Array(args.data)));
      if (method === "session_action") return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
    } } };
  }, bytes);
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Scroll: working" }).tap();
  await page.locator(".xterm-screen").waitFor();
  return page;
}

// One finger from y0 to y1 in small steps, as WebKit delivers a drag.
const drag = (page, y0, y1) => page.evaluate(([y0, y1]) => {
  const target = document.querySelector(".xterm-screen");
  const box = target.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const touch = y => new Touch({ identifier: 1, target, clientX: x, clientY: y });
  const fire = (type, y) => target.dispatchEvent(new TouchEvent(type, {
    bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
  }));
  fire("touchstart", y0);
  for (let i = 1; i <= 10; i++) fire("touchmove", y0 + (y1 - y0) * i / 10);
  fire("touchend", y1);
}, [y0, y1]);

test("iPhone: dragging down in tmux mouse mode sends wheel-up to tmux, not a page scroll", async t => {
  const page = await phonePane(t, "\x1b[?1000h\x1b[?1006hready");
  await page.locator(".xterm-rows").getByText("ready").waitFor();
  await drag(page, 300, 600);
  await page.waitForFunction(() => keys.join("").includes("\x1b[<64;"));
  assert.ok(!(await page.evaluate(() => keys.join(""))).includes("\x1b[<65;"), "no wheel-down for a downward drag");
  assert.equal(await page.evaluate(() => scrollY + document.scrollingElement.scrollTop), 0);
});

test("iPhone: dragging in a full-screen app without mouse reporting sends no keys", async t => {
  const page = await phonePane(t, "\x1b[?1049hfull screen");
  await page.locator(".xterm-rows").getByText("full screen").waitFor();
  await drag(page, 600, 300);
  await drag(page, 300, 600);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => keys.join("")), "");
});
