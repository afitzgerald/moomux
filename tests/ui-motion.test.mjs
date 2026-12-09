import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, settled } from "./ui-browser.mjs";

// The suite defaults to reduced motion. These run both ways: with motion the menus animate and
// Reka unmounts them on animation end; with Reduce Motion the durations are 0s and nothing may stick.
for (const reducedMotion of ["no-preference", "reduce"]) {
  test(`iPhone (${reducedMotion} motion): drawer, list options and row menu open and close`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      reducedMotion, userAgent: "iPhone", viewport: { width: 393, height: 700 }, isMobile: true, hasTouch: true,
    });
    await page.addInitScript(() => {
      localStorage.setItem("host", "fixture");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          args.snapshots.onmessage({
            sessions: [{ id: "0", name: "Session 0", project: "Workspace" }],
            views: { 0: { state: "working" } },
          });
          return new Promise(() => {});
        }
        if (method === "session_action") return args.action.method === "Config" ? { cfg: { projects: {} } } : {};
      } } };
    });
    await gotoStoredApp(page, { csp: true });
    const html = page.locator("html");
    assert.equal(await html.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), reducedMotion === "reduce");
    assert.equal(await html.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chrome-duration").trim()),
      reducedMotion === "reduce" ? "0s" : ".18s");

    // Phone drawer: its translate transition has a 0s duration under Reduce Motion.
    const drawer = page.locator("#chooser");
    await drawer.evaluate(d => d.showModal());
    await settled(drawer);
    assert.equal(await drawer.evaluate(d => d.open), true);
    await page.keyboard.press("Escape");
    await settled(drawer);
    assert.equal(await drawer.evaluate(d => d.open), false);

    // List options popover with the shared Refresh button.
    const options = page.getByRole("button", { name: "List options" });
    const refresh = page.getByRole("button", { name: "Refresh Sessions", exact: true });
    await options.tap();
    await refresh.waitFor();
    await settled(page.locator("#phone-list-options"));
    assert.ok((await refresh.boundingBox()).height >= 44);
    await options.tap();
    await refresh.waitFor({ state: "hidden" });

    // Row menu: scales in, and Reka unmounts it once the close animation ends.
    const menu = page.getByRole("menu", { name: "Actions for Session 0", exact: true });
    await page.getByRole("button", { name: "Actions for Session 0", exact: true }).tap();
    await menu.waitFor();
    await settled(menu);
    assert.ok((await menu.getByRole("menuitem", { name: "Pin" }).boundingBox()).height >= 44);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  });
}
