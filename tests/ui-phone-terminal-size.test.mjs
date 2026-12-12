import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { appUrl, launchBrowser, phoneUserAgents, touchscreen } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} terminal size: live menu and pinch, scroll and selection, persistence and stream bytes`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
    await page.addInitScript(() => {
      localStorage.setItem("host", "fixture");
      window.calls = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") args.snapshots.onmessage({ sessions: ["First", "Next"].map(id => ({ id, name: id, project: "Test" })),
          views: { First: { state: "working" }, Next: { state: "working" } } });
        if (method === "attach") {
          calls.push({ method, ...args.request });
          window.write = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
          return new Promise(() => {});
        }
        if (["detach", "resize", "keys"].includes(method)) calls.push({ method, ...args });
      } } };
    });
    // A file: URL does not guarantee stable localStorage across reloads.
    // Give this persistence test one origin and fulfill it from the built app.
    await page.route("http://phone.invalid/**", route => {
      const asset = new URL(route.request().url()).pathname.slice(1);
      return ["index.html", "app.js", "app.css"].includes(asset)
        ? route.fulfill({ path: fileURLToPath(new URL(asset, appUrl)) }) : route.abort();
    });
    await page.goto("http://phone.invalid/index.html");
    const button = name => page.getByRole("button", { name, exact: true });
    const size = page.getByLabel("Text Size", { exact: true });
    const options = () => size.locator("option").evaluateAll(nodes => nodes.map(n => Number(n.value)));
    const menu = () => button("More").tap();
    const close = () => page.locator("#manage-sheet").getByRole("button", { name: "Done", exact: true }).dispatchEvent("click"); // hidden on touch
    await button("First: working").tap();
    const first = await page.evaluate(() => calls.find(c => c.method === "attach"));
    await menu();
    assert.equal(await size.inputValue(), "11");
    assert.deepEqual(await options(), [8, 9, 10, 11, 12, 14, 16]);
    await size.selectOption("8");
    await close();
    await page.waitForFunction(cols => calls.some(c => c.method === "resize" && c.cols > cols), first.cols);
    const { send: touch } = await touchscreen(page);
    const points = span => [1, -1].map((sign, i) => ({ id: i + 1, x: 190 + sign * span / 2, y: 230 }));
    async function pinch(start, end) {
      await touch("touchStart", points(start));
      await touch("touchMove", points(end));
      await touch("touchEnd", []);
    }
    const saved = () => page.evaluate(() => localStorage.getItem("terminalFontSize"));
    await pinch(100, 40);
    assert.equal(await saved(), "6");
    await pinch(80, 300);
    assert.equal(await saved(), "24");
    await pinch(100, 142);
    assert.equal(await saved(), "24");
    await pinch(100, 65);
    assert.equal(await saved(), "21");
    await menu();
    assert.deepEqual(await options(), [8, 9, 10, 11, 12, 14, 16, 21]);
    assert.equal(await size.inputValue(), "21");
    if (process.env.FONT_SIZE_SHOT) await page.screenshot({ path: process.env.FONT_SIZE_SHOT });
    await close();
    await page.evaluate(() => write(Array.from({ length: 100 }, (_, i) => `fixture line ${i}\r\n`).join("")));
    const scroll = () => page.locator(".xterm-viewport").evaluate(el => el.scrollTop);
    await page.waitForFunction(() => document.querySelector(".xterm-viewport").scrollTop > 100);
    const bottom = await scroll();
    await touch("touchStart", [{ x: 90, y: 160 }]);
    for (let y = 175; y <= 265; y += 15) await touch("touchMove", [{ x: 90, y }]);
    await touch("touchEnd", []);
    assert.ok(await scroll() < bottom);
    assert.equal(await saved(), "21");
    // An active selection belongs to the reader. A two-touch start on it
    // must reach the surface uncancelled instead of becoming a font gesture.
    const row = await page.locator(".xterm-rows > div").nth(2).boundingBox();
    await page.mouse.move(row.x + 4, row.y + 7);
    await page.mouse.down();
    await page.mouse.move(row.x + 85, row.y + 7, { steps: 4 });
    await page.mouse.up();
    const highlight = ".xterm-selection div";
    await page.locator(highlight).first().waitFor();
    // xterm replaces the highlight on redraw. Find and measure the current
    // node in one browser call so a detached node cannot yield a null box.
    const selectionBox = () => page.evaluate(selector =>
      document.querySelector(selector)?.getBoundingClientRect().toJSON(), highlight);
    const before = await selectionBox();
    assert.ok(before?.width > 0 && before.height > 0);
    const allowed = await page.locator(".xterm-rows").evaluate(el => {
      const touches = [1, 2].map(identifier => new Touch({ identifier, target: el, clientX: identifier * 50 }));
      return el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches }));
    });
    assert.ok(allowed);
    assert.deepEqual(await selectionBox(), before);
    await page.keyboard.type("ok");
    const trace = await page.evaluate(() => calls);
    assert.deepEqual(trace.filter(c => c.method === "attach" || c.method === "detach"), [first]);
    assert.ok(trace.every(c => c.instance === first.instance));
    assert.deepEqual(trace.flatMap(c => c.data || []), [111, 107]);
    const grid = trace.filter(c => c.method === "resize").at(-1);
    assert.ok(grid.cols < first.cols && grid.rows < first.rows);
    await button("‹ Sessions").tap();
    await button("Next: working").tap();
    await menu();
    assert.equal(await size.inputValue(), "21");
    await page.reload();
    await button("First: working").tap();
    const restored = await page.evaluate(() => calls.find(c => c.method === "attach"));
    assert.deepEqual([restored.cols, restored.rows], [grid.cols, grid.rows]);
    t.diagnostic(`11 pt: ${first.cols}×${first.rows}; 21 pt: ${grid.cols}×${grid.rows}, including reload. Live input: 6f 6b.`);
  });
}
