import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("iPhone floating pad arrows repeat on hold, stop on cancellation, and respect cursor mode", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", hasTouch: true, isMobile: true,
    viewport: { width: 393, height: 852 } });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture");
    window.sent = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "0", name: "Trial", project: "Test" }], views: { 0: { state: "working" } },
      });
      if (method === "attach") {
        window.output = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
        return new Promise(() => {});
      }
      if (method === "keys") sent.push(...args.data);
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Trial: working" }).tap();
  const cdp = await page.context().newCDPSession(page);
  // Headless Chromium has no WebGL. Stand in for the WebGL renderer's
  // transparent link-layer canvas, which sits above the screen at z-index 2.
  await page.locator("#terminal .xterm-screen").evaluate(screen => {
    const canvas = document.createElement("canvas");
    canvas.className = "xterm-link-layer";
    canvas.style.cssText = "position: absolute; inset: 0; width: 100%; height: 100%; z-index: 2";
    screen.append(canvas);
  });
  await page.getByRole("button", { name: "Arrow Pad", exact: true }).tap();
  const pad = page.getByRole("group", { name: "Terminal arrow pad" });
  const arrow = direction => pad.getByRole("button", { name: `${direction} Arrow`, exact: true });
  async function down(direction) {
    const r = await arrow(direction).boundingBox();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }],
    });
  }
  const end = type => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [] });
  const bytes = () => page.evaluate(() => String.fromCharCode(...sent));
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  await down("Up");
  assert.equal(await bytes(), "\x1b[A");
  await page.clock.runFor(600);
  assert.equal(await bytes(), "\x1b[A");
  await page.clock.runFor(245); // First two repeat ticks at 720 and 840 ms.
  await end("touchEnd");
  await page.clock.runFor(500);
  assert.equal(await bytes(), "\x1b[A".repeat(3));

  await page.evaluate(() => output("\x1b[?1h"));
  await page.clock.runFor(100);
  await down("Left");
  await page.clock.runFor(725);
  await end("touchCancel");
  await page.clock.runFor(500);
  assert.equal(await bytes(), "\x1b[A".repeat(3) + "\x1bOD".repeat(2));
  // A button activated without a pointer (keyboard/assistive tech) is a single press.
  await arrow("Right").evaluate(button => button.click());
  await page.keyboard.type("z");
  assert.equal(await bytes(), "\x1b[A".repeat(3) + "\x1bOD".repeat(2) + "\x1bOCz");
  for (const name of ["Backspace", "Clear Line", "Return"]) {
    await pad.getByRole("button", { name, exact: true }).evaluate(el => el.click());
  }
  assert.ok((await bytes()).endsWith("z\x7f\x15\r"));
});
