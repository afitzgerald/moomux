import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("the desktop Refresh button keeps the workspace handler and its busy guard under CSP", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 760 } });
  await installDemoBrowser(page, { desktop: true });
  await page.addInitScript(() => {
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) {
      window.sessionMenuState = state;
    } } } };
  });
  await gotoStoredApp(page, { csp: true });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const pilot = refresh.and(page.locator("[data-pilot-toolbar-refresh]"));
  await pilot.waitFor();
  await page.locator("#sessions .row").first().waitFor();
  assert.equal((await pilot.boundingBox()).width, 36);
  const header = page.locator("#detail > header");
  assert.equal(await header.getAttribute("data-tauri-drag-region"), "");
  await pilot.focus();
  await page.keyboard.press("Shift+Tab");
  assert.ok(await pilot.evaluate(button => button !== document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await pilot.evaluate(button => button === document.activeElement));
  assert.equal(await pilot.evaluate(button => getComputedStyle(button).outlineStyle), "solid");
  if (process.env.TOOLBAR_REFRESH_CAPTURE) await page.screenshot({ path: process.env.TOOLBAR_REFRESH_CAPTURE });
  await page.evaluate(() => {
    window.refreshDemo = sessions => {
      delete window.refreshDemo;
      const button = document.getElementById("mac-refresh");
      window.busyDuringRefresh = button.getAttribute("aria-busy");
      button.click();
      sessions[1].name = "Refreshed session";
    };
  });
  await page.keyboard.press("Space");
  await page.getByText("Refreshed session", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => calls.filter(({ method }) => method === "refresh_watch").length), 1);
  assert.equal(await page.evaluate(() => window.busyDuringRefresh), "true");
  await refresh.and(page.locator(":not([aria-busy])")).waitFor();
  await page.setViewportSize({ width: 640, height: 760 });
  await page.locator("aside > header").getByRole("button", { name: "Refresh" }).waitFor();
  await pilot.click();
  await page.waitForFunction(() => calls.filter(({ method }) => method === "refresh_watch").length === 2);
  await page.waitForFunction(() => window.sessionMenuState?.actions.refresh);
  assert.ok(await page.evaluate(() => moomuxSessionCommand("refresh", sessionMenuState.revision)));
  await page.waitForFunction(() => calls.filter(({ method }) => method === "refresh_watch").length === 3);
  await page.evaluate(() => localStorage.setItem("toolbar-refresh-pilot", "off"));
  await page.reload();
  await pilot.waitFor(); // Preferences from the trial no longer switch the renderer.
  await refresh.click();
  await page.waitForFunction(() => calls.filter(({ method }) => method === "refresh_watch").length === 1);
});
