import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

async function openTerminal(t, userAgent, phone) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, hasTouch: phone, isMobile: phone,
    viewport: { width: phone ? 393 : 1000, height: 852 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(phone => {
    if (!phone) window.moomuxDesktop = {};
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
  }, phone);
  await page.goto(appUrl);
  if (phone) {
    await page.getByRole("button", { name: "Trial: working" }).tap();
  } else {
    await page.locator('#sessions .row[data-session-id="0"]').dblclick();
    await page.locator(".xterm-screen").waitFor();
    await page.setViewportSize({ width: 600, height: 852 });
  }
  return page;
}

for (const [platform, userAgent] of phoneUserAgents) test(`${platform} terminal keys repeat on hold and stop on release, drag-off, and cancellation`, async t => {
  const page = await openTerminal(t, userAgent, true);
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
  async function down(button) {
    const r = await button.boundingBox();
    const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    return point;
  }
  const end = type => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [] });
  const bytes = () => page.evaluate(() => String.fromCharCode(...sent));
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  await down(arrow("Up"));
  assert.equal(await bytes(), "\x1b[A");
  await page.clock.runFor(399);
  assert.equal(await bytes(), "\x1b[A");
  await page.clock.runFor(80); // First two repeat ticks at 400 and 475 ms.
  await end("touchEnd");
  await page.clock.runFor(500);
  assert.equal(await bytes(), "\x1b[A".repeat(3));

  await page.evaluate(() => output("\x1b[?1h"));
  await page.clock.runFor(100);
  await down(arrow("Left"));
  await page.clock.runFor(405);
  await end("touchCancel");
  await page.clock.runFor(500);
  assert.equal(await bytes(), "\x1b[A".repeat(3) + "\x1bOD".repeat(2));
  // A button activated without a pointer (keyboard/assistive tech) is a single press.
  await arrow("Right").evaluate(button => button.click());
  await page.keyboard.type("z");
  assert.equal(await bytes(), "\x1b[A".repeat(3) + "\x1bOD".repeat(2) + "\x1bOCz");
  for (const [name, byte] of [["Backspace", "\x7f"], ["Clear Line", "\x15"], ["Return", "\r"]]) {
    const before = await bytes();
    const { x, y } = await down(pad.getByRole("button", { name, exact: true }));
    await page.clock.runFor(405);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 150 }] });
    await page.clock.runFor(500);
    await end("touchEnd");
    assert.equal(await bytes(), before + byte.repeat(2));
  }
  for (const [name, byte] of [["Send Escape", "\x1b"], ["Send Tab", "\t"]]) {
    const button = page.getByRole("button", { name, exact: true });
    const before = await bytes();
    await down(button);
    await end("touchEnd");
    assert.equal(await bytes(), before + byte);
    await down(button);
    await page.clock.runFor(399);
    assert.equal(await bytes(), before + byte);
    await page.clock.runFor(80);
    await end("touchEnd");
    await page.clock.runFor(500);
    assert.equal(await bytes(), before + byte.repeat(3));
  }
  const beforeSwipe = await bytes();
  const { x, y } = await down(page.getByRole("button", { name: "Send Tab", exact: true }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 80, y }] });
  await page.clock.runFor(500);
  await end("touchEnd");
  assert.equal(await bytes(), beforeSwipe);
});

for (const [platform, userAgent] of [["Mac", "Macintosh"], ["Windows", "Windows NT"], ["Ubuntu", "Linux"]]) {
  test(`${platform} terminal key buttons repeat without an extra key on release`, async t => {
    const page = await openTerminal(t, userAgent, false);
    const bytes = () => page.evaluate(() => String.fromCharCode(...sent));
    await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
    for (const [key, sequence] of [["Backspace", "\x7f"], ["ArrowUp", "\x1b[A"], ["Tab", "\t"], ["Escape", "\x1b"]]) {
      const button = page.locator(`.terminal-keybar button[data-key="${key}"]`);
      const rect = await button.boundingBox();
      const before = await bytes();
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.mouse.down();
      assert.equal(await bytes(), before + sequence);
      await page.clock.runFor(480);
      await page.mouse.up();
      await page.clock.runFor(500);
      assert.equal(await bytes(), before + sequence.repeat(3));
    }
  });
}
