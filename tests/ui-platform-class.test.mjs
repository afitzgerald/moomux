import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// The layout class must be on <html> before app.js runs: Android paints the parsed page first.
test("phone and desktop layout classes are set before app.js runs", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const [userAgent, desktop, expected] of [
    ["Mozilla/5.0 (Linux; Android 14) Mobile", false, ["ios"]],
    ["Mozilla/5.0 (iPhone)", false, ["ios"]],
    ["Mozilla/5.0 (Macintosh)", true, ["mac-settings", "mac-desktop"]],
  ]) {
    const page = await browser.newPage({ userAgent });
    if (desktop) await page.addInitScript(() => { window.moomuxDesktop = true; });
    await page.route(/\/app\.js$/, route => route.abort());
    await page.goto(appUrl);
    const classes = await page.evaluate(() => [...document.documentElement.classList]);
    assert.deepEqual(classes.sort(), expected.sort(), userAgent);
    await page.close();
  }
});
