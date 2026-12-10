import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { appUrl, engine, launchBrowser, touchscreen } from "./ui-browser.mjs";

test("iPhone terminal and key bar fit the visual viewport through keyboard and rotation changes", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "disposable");
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "0", project: "Test", name: "Geometry" }], views: { 0: { state: "needs-input" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        window.writeTerminal = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
        calls.push({ method, ...args.request });
        return new Promise(() => {});
      }
      if (["resize", "keys", "detach"].includes(method)) calls.push({ method, ...args });
    } } };
  });
  // Like the terminal-size test, use a stable origin for the reload check.
  // file: storage across navigations is browser-specific.
  const assets = new Map();
  for (const [name, contentType] of [["index.html", "text/html"], ["app.js", "text/javascript"], ["app.css", "text/css"]]) {
    assets.set("/" + name, { contentType, body: await readFile(new URL(name, appUrl)) });
  }
  await page.route("http://phone.invalid/**", route => {
    const asset = assets.get(new URL(route.request().url()).pathname);
    return asset ? route.fulfill(asset) : route.abort();
  });
  await page.goto("http://phone.invalid/index.html");
  await page.getByRole("button", { name: "Geometry: needs-input" }).tap();
  const touch = await touchscreen(page);
  // Safe-area insets need Chromium's DevTools override; WebKit has none, so its insets stay 0
  // and the safe-area numbers below are checked in Chromium only.
  const cdp = engine === "chromium" && await page.context().newCDPSession(page);
  const safeArea = params => cdp && cdp.send("Emulation.setSafeAreaInsetsOverride", params);
  const homeIndicator = cdp ? 34 : 0;
  await safeArea({ insets: { bottom: 34 } });
  let expected = "";
  async function check(height, marker, bottomInset) {
    const result = await page.evaluate(async height => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
      visualViewport.dispatchEvent(new Event("resize"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const surface = document.querySelector(".terminal-surface").getBoundingClientRect();
      const bar = document.querySelector(".terminal-keybar").getBoundingClientRect();
      const buttons = [...document.querySelectorAll(".terminal-keybar button")];
      return {
        focused: document.activeElement === document.querySelector(".xterm-helper-textarea"),
        oneRow: buttons.every(button => {
          const r = button.getBoundingClientRect();
          return r.top === bar.top + 1 && r.bottom === bar.bottom - 1 && r.width >= 44;
        }),
        accessoryFits: bar.height === 51 && bar.top >= surface.bottom && bar.bottom <= height,
        bottomGap: height - bar.bottom,
        keyboardHittable: buttons.at(-1).contains(document.elementFromPoint(bar.right - 28, bar.top + 25)),
        grid: calls.filter(c => c.method === "attach" || c.method === "resize").at(-1),
      };
    }, height);
    assert.ok(result.focused);
    assert.ok(result.oneRow && result.accessoryFits && result.keyboardHittable, JSON.stringify(result));
    if (bottomInset !== undefined) assert.equal(result.bottomGap, bottomInset);
    await page.getByRole("button", { name: "Send Escape" }).tap();
    await page.keyboard.type(marker);
    expected += "\x1b" + marker;
    assert.deepEqual(await page.evaluate(() => calls.flatMap(c => c.data || [])), [...Buffer.from(expected)]);
    return result.grid;
  }
  const portrait = await check(852, "a", homeIndicator);
  // A cold background launch can measure before WebKit has a visible viewport.
  // The CSS fallback must survive that reading, and resume may not send resize.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 0 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  assert.ok((await page.locator("main").boundingBox()).height >= 852);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 852 });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--viewport-height")), "852px");
  const row = page.locator(".keybar-modifiers");
  const keyboard = page.getByRole("button", { name: "Hide Keyboard" });
  const pinned = await keyboard.boundingBox();
  const rowBox = await row.boundingBox();
  const pan = (type, x) => touch.send(type, x === undefined ? [] : [{ x: rowBox.x + x, y: rowBox.y + 25 }]);
  // The row pans natively. WebKit's synthetic touches have no default action (and mobile WebKit
  // has no wheel), so there check that no listener cancels the pan, then scroll the row directly.
  await page.evaluate(() => {
    window.cancelledPan = [];
    for (const type of ["touchstart", "touchmove"]) addEventListener(type, e => { if (e.defaultPrevented) cancelledPan.push(type); });
  });
  await pan("touchStart", 250);
  for (const x of [220, 190, 150]) await pan("touchMove", x);
  await pan("touchEnd");
  assert.deepEqual(await page.evaluate(() => cancelledPan), []);
  if (engine === "webkit") await row.evaluate(el => { el.scrollLeft = 100; });
  await page.waitForFunction(() => document.querySelector(".keybar-modifiers").scrollLeft > 0);
  assert.deepEqual(await keyboard.boundingBox(), pinned);
  assert.deepEqual(await page.evaluate(() => calls.flatMap(c => c.data || [])), [...Buffer.from(expected)]);
  await row.evaluate(el => { el.scrollLeft = 0; });
  const toggle = page.getByRole("button", { name: "Arrow Pad", exact: true });
  const pad = page.getByRole("group", { name: "Terminal arrow pad" });
  const grip = pad.getByRole("button", { name: "Move Arrow Pad" });
  // Measure in the pane's layout coordinates. Protocol bounding boxes can
  // contain compositor roundoff after rotation, and page chrome may move.
  const placement = () => pad.evaluate(el => {
    const box = el.getBoundingClientRect();
    const host = el.offsetParent.getBoundingClientRect();
    return { dx: box.left - host.left - (host.width - box.width) / 2,
      dy: box.bottom - host.bottom + 12, width: box.width, height: box.height };
  });
  await toggle.tap();
  const initial = await placement();
  assert.deepEqual([initial.dx, initial.dy], [0, 0]);
  assert.deepEqual([initial.width, initial.height], [196, 220]);
  const up = await pad.getByRole("button", { name: "Up Arrow" }).boundingBox();
  const backspace = await pad.getByRole("button", { name: "Backspace" }).boundingBox();
  const down = await pad.getByRole("button", { name: "Down Arrow" }).boundingBox();
  assert.deepEqual([up.width, up.height, up.x - backspace.x, down.y - up.y], [60, 60, 68, 136]);
  const handle = await grip.boundingBox();
  await page.mouse.move(handle.x + 30, handle.y + 8);
  await page.mouse.down();
  await page.mouse.move(handle.x - 45, handle.y - 280, { steps: 6 });
  await page.mouse.up();
  const moved = await pad.boundingBox();
  const dragged = await placement();
  assert.ok(dragged.dx < -60 && dragged.dy < -200);
  await toggle.tap();
  await toggle.tap();
  assert.deepEqual(await placement(), dragged);
  // Scroll from an empty lower corner of the cluster: the pad has no
  // full-surface gesture listener and its empty grid cells do not hit-test.
  await page.evaluate(() => writeTerminal(Array.from({ length: 130 }, (_, i) => `line ${i}\r\n`).join("")));
  const viewport = page.locator(".xterm-viewport");
  await page.waitForFunction(() => document.querySelector(".xterm-viewport").scrollTop > 100);
  const scroll = await viewport.evaluate(el => el.scrollTop);
  const corner = { x: moved.x + 12, y: moved.y + moved.height - 20 };
  assert.ok(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest(".terminal-surface"), corner));
  await touch.send("touchStart", [corner]);
  for (let dy = 15; dy <= 105; dy += 15) {
    await touch.send("touchMove", [{ x: corner.x, y: corner.y + dy }]);
  }
  await touch.send("touchEnd", []);
  await page.waitForFunction(previous => document.querySelector(".xterm-viewport").scrollTop < previous, scroll);
  if (process.env.ARROW_PAD_SHOT) await page.screenshot({ path: process.env.ARROW_PAD_SHOT });
  const typing = await check(525, "b", 8);
  assert.equal(typing.cols, portrait.cols);
  assert.ok(typing.rows > 0 && typing.rows < portrait.rows);
  await page.setViewportSize({ width: 852, height: 393 });
  const rotated = await check(190, "c");
  const confined = await pad.boundingBox();
  const host = await page.locator("#terminal").boundingBox();
  assert.ok(confined.x >= host.x && confined.y >= host.y &&
    confined.x + confined.width <= host.x + host.width + 1 && confined.y + confined.height <= host.y + host.height + 1);
  const expanded = await check(393, "d");
  assert.ok(!await page.locator("main > aside").isVisible());
  assert.ok(await page.locator("#back").isVisible());
  assert.equal(expanded.cols, rotated.cols);
  assert.ok(rotated.cols > typing.cols && rotated.rows > 0 && rotated.rows < expanded.rows);
  // Installed iPhone 17 Pro: the keyboard and its accessory bar left a
  // 154pt visual viewport, including the bottom safe area. The unobscured
  // pane is smaller than the distance to the first software keyboard key.
  await page.setViewportSize({ width: 874, height: 402 });
  await safeArea({
    insets: { left: 62, right: 62, bottom: 21, top: 0 },
  });
  const compact = await check(154, "f", 8);
  assert.ok(compact.rows > 0);
  const bar = page.locator(".terminal-keybar");
  assert.ok(await bar.evaluate(el => el.getBoundingClientRect().bottom <=
    document.querySelector("#detail").getBoundingClientRect().bottom));
  assert.ok(await page.locator("#back").isVisible());
  await bar.getByRole("button", { name: "Alt", exact: true }).tap();
  await pad.getByRole("button", { name: "Right Arrow" }).tap();
  expected += "\x1b[1;3C";
  assert.deepEqual(await page.evaluate(() => calls.flatMap(c => c.data || [])), [...Buffer.from(expected)]);
  // On the physical 18 Pro, rotating with the keyboard up can retain the
  // portrait status inset. Model that with the measured 222 pt viewport.
  await safeArea({
    insets: { left: 62, right: 62, bottom: 21, top: 62 },
  });
  await check(222, "g", 8);
  const landscapeTerminal = await page.locator("#terminal").boundingBox();
  assert.ok(landscapeTerminal.y <= 78 && landscapeTerminal.height >= 84, JSON.stringify(landscapeTerminal));
  const landscapeRow = await pad.getByRole("button", { name: "Down Arrow" }).boundingBox();
  for (const tile of await pad.locator("button:not(.arrow-pad-grip)").all()) {
    const bounds = await tile.boundingBox();
    assert.ok(bounds.y === landscapeRow.y && bounds.y >= landscapeTerminal.y &&
      bounds.y + bounds.height <= landscapeTerminal.y + landscapeTerminal.height + 1 &&
      bounds.width >= 44 && bounds.height >= 44, JSON.stringify(bounds));
  }
  await pad.getByRole("button", { name: "Down Arrow" }).tap();
  assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
  await page.keyboard.type("h");
  expected += "\x1b[Bh";
  assert.deepEqual(await page.evaluate(() => calls.flatMap(c => c.data || [])), [...Buffer.from(expected)]);
  await safeArea({ insets: { bottom: 34 } });
  await page.setViewportSize({ width: 393, height: 852 });
  const restored = await check(852, "e", homeIndicator);
  assert.deepEqual(await placement(), dragged);
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal((await placement()).dx, dragged.dx + 16);
  await page.keyboard.press("Enter");
  assert.deepEqual(await placement(), initial);
  // The restored portrait viewport above models a dismissed keyboard. Bring
  // the docked viewport back before exercising Hide Keyboard with the pad open.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 525 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.getByRole("button", { name: "Hide Keyboard" }).tap();
  await pad.waitFor({ state: "hidden" });
  assert.deepEqual([restored.cols, restored.rows], [portrait.cols, portrait.rows]);
  assert.ok(await page.evaluate(() => calls.every(c => c.instance === calls[0].instance && c.method !== "detach")));
  await toggle.tap();
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  const saved = await placement();
  const savedOffset = [saved.dx, saved.dy];
  const readOffset = () => page.evaluate(() => JSON.parse(localStorage.getItem("arrowPadOffset")));
  assert.ok(savedOffset[0] > 0, "the reload must restore a non-default position");
  assert.deepEqual(await readOffset(), savedOffset, "keyboard move saved relative to bottom center");
  await page.reload();
  assert.deepEqual(await readOffset(), savedOffset, "same-origin reload retained the offset");
  await page.getByRole("button", { name: "Geometry: needs-input" }).tap();
  await toggle.tap();
  assert.deepEqual(await placement(), saved);
});
