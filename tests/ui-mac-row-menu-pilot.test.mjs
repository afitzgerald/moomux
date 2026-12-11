import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { engine, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("Moomux glass menu restores focus, reports native occlusions and handles reduced transparency under CSP", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", colorScheme: "dark",
    viewport: { width: 1100, height: 900 } });
  page.setDefaultTimeout(8000);
  // Start from glass whatever the host's accessibility settings: a CI Mac with Reduce Transparency
  // or Increase Contrast on would otherwise draw the solid fallback from the start.
  // Playwright's emulateMedia has no prefers-reduced-transparency, so Chromium sets it over CDP.
  // WebKit has no such media feature at all; it reaches the same solid fallback (glass-controls
  // tokens.css) through prefers-contrast: more.
  const solidQuery = engine === "webkit" ? "(prefers-contrast: more)" : "(prefers-reduced-transparency: reduce)";
  const cdp = engine === "chromium" && await page.context().newCDPSession(page);
  const media = solid => cdp ? cdp.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" },
    { name: "prefers-contrast", value: "no-preference" },
    { name: "forced-colors", value: "none" },
  ] }) : page.emulateMedia({ contrast: solid ? "more" : "no-preference", forcedColors: "none" });
  await media(false);
  const captureDir = process.env.MAC_ROW_MENU_CAPTURE_DIR;
  async function capture(name) {
    if (captureDir) await page.screenshot({ path: join(captureDir, `${name}.png`), animations: "disabled" });
  }
  const fixture = demoBrowserFixture({ desktop: true });
  fixture.sessions[1].ticket = "https://example.invalid/SCROLLBACK-1";
  await page.addInitScript(fixture => {
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("macTerminalRenderer", "native");
    localStorage.setItem("row-menu-pilot", "off");
    window.moomuxDesktop = true;
    window.nativeEvents = [];
    window.webkit = { messageHandlers: {
      moomuxSessionMenu: { postMessage(state) { window.nativeMenuState = state; } },
      moomuxGhostty: { postMessage(message) {
      nativeEvents.push(message);
      if (message.op === "open") queueMicrotask(() => window.dispatchEvent(new CustomEvent("ghostty-input", {
        detail: { instance: message.instance, data: { cols: 80, rows: 24 } },
      })));
    } } } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        window.replaceTarget = () => {
          fixture.sessions.find(session => session.id === "0").id = "replacement";
          fixture.views.replacement = fixture.views["0"];
          delete fixture.views["0"];
          args.snapshots.onmessage(structuredClone(fixture));
        };
        args.snapshots.onmessage(structuredClone(fixture));
        return new Promise(() => {});
      }
      if (method === "attach") return new Promise(() => {});
      if (method === "session_action" && args.action.method === "Config") {
        return { cfg: { projects: { Moomux: {}, MergeRight: {} } } };
      }
    } } };
  }, fixture);
  await gotoStoredApp(page, { csp: true });
  const row = id => page.locator(`#sessions [data-session-id="${id}"]`);
  await row("1").click();
  await page.waitForFunction(() => nativeEvents.some(message => message.op === "open"));
  await page.waitForFunction(() => window.nativeMenuState?.actions.refresh);
  const liveRevision = await page.evaluate(() => nativeMenuState.revision);
  const rowBox = await row("0").boundingBox();
  await row("0").click({ button: "right", position: { x: rowBox.width - 30, y: rowBox.height / 2 } });

  const main = page.getByRole("menu", { name: /^Actions for/ });
  const folder = main.getByRole("menuitem", { name: "Folder", exact: true });
  const submenu = page.getByRole("menu", { name: "Folder", exact: true });
  await folder.hover();
  await submenu.waitFor();
  await page.waitForFunction(() => !Object.keys(nativeMenuState.actions).length);
  assert.equal(await page.evaluate(revision => moomuxSessionCommand("refresh", revision), liveRevision), false);

  const occlusion = async (count, width) => {
    await page.waitForFunction(([count, width]) => {
      const last = nativeEvents.filter(event => event.op === "occlusion").at(-1);
      return last?.rects.length === count && last.viewportWidth === width;
    }, [count, width]);
    return page.evaluate(() => nativeEvents.filter(event => event.op === "occlusion").at(-1));
  };
  const boxes = await occlusion(2, 1100);
  assert.equal(boxes.instance, await page.evaluate(() => nativeEvents.find(event => event.op === "open").instance));
  for (const [index, menu] of [main, submenu].entries()) {
    const actual = await menu.boundingBox();
    const sent = boxes.rects[index];
    for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(actual[key] - sent[key]) < 1, key);
  }
  await page.setViewportSize({ width: 1150, height: 900 });
  await occlusion(2, 1150);
  await folder.hover();

  const style = () => main.evaluate((el, solidQuery) => ({
    // Opaque: no alpha component in rgba() or color(... / a).
    opaque: !/rgba\(|\/\s*0?\.\d/.test(getComputedStyle(el).backgroundColor),
    filter: getComputedStyle(el).backdropFilter,
    solid: matchMedia(solidQuery).matches,
  }), solidQuery);
  assert.match((await style()).filter, /blur/);
  assert.match(await submenu.evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
  await capture("moomux-glass");
  await media(true);
  assert.deepEqual(await style(), { opaque: true, filter: "none", solid: true });
  await capture("moomux-reduced");

  // Hover opens Folder without moving focus into the submenu.
  assert.equal(await submenu.evaluate(el => el.contains(document.activeElement)), false);
  await page.keyboard.press("Escape");
  await submenu.waitFor({ state: "hidden" });
  assert.equal(await folder.evaluate(el => el === document.activeElement), true);
  await occlusion(1, 1150);
  await capture("moomux-folder-focus");
  await page.keyboard.press("Escape");
  await main.waitFor({ state: "hidden" });
  assert.equal(await row("0").evaluate(el => el === document.activeElement), true);
  await occlusion(0, 1150);
  await page.waitForFunction(() => nativeMenuState.actions.refresh);

  await row("0").press("Shift+F10");
  await folder.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.activeElement.closest('[role="menu"][aria-labelledby]'));
  await page.keyboard.press("Escape");
  await submenu.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement.textContent.trim() === "Folder");
  await occlusion(1, 1150);
  await page.keyboard.press("Tab");
  await main.waitFor({ state: "hidden" });
  await occlusion(0, 1150);

  await row("0").press("ContextMenu");
  await folder.focus();
  await page.keyboard.press("ArrowRight");
  await submenu.waitFor();
  await occlusion(2, 1150);

  await page.evaluate(() => replaceTarget());
  await main.waitFor({ state: "hidden" });
  await submenu.waitFor({ state: "hidden" });
  await occlusion(0, 1150);
  // The find box hides until Find opens it, so focus goes to Find.
  assert.equal(await page.evaluate(() => document.activeElement.id), "mac-sidebar-find");

  // The attached Inspector uses the same menu and native pane bridge.
  await page.getByRole("button", { name: "Info", exact: true }).click();
  const link = page.locator("#mac-inspector-fields .inspector-link").first();
  await link.press("Shift+F10");
  const copyMenu = page.getByRole("menu", { name: "Link actions" });
  await copyMenu.waitFor();
  const inspectorOcclusion = await occlusion(1, 1150);
  assert.equal(inspectorOcclusion.instance, boxes.instance);
  assert.ok(inspectorOcclusion.rects[0].cornerRadius > 0);
  await row("2").evaluate(button => button.click()); // navigation without an outside pointer event
  await copyMenu.waitFor({ state: "hidden" });
  assert.equal((await occlusion(0, 1150)).instance, boxes.instance);
  assert.ok(await page.locator("#detail.attached-info").isHidden());
});
