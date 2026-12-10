import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// The layout class must be on <html> before the page first shows content: Android paints the parsed page first.
// Vue renders the whole page, so the classes must be there when #app first gets a child.
test("phone and desktop layout classes are set before the page renders", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const [userAgent, desktop, expected, chromeType] of [
    ["Mozilla/5.0 (Linux; Android 14) Mobile", false, ["ios", "android"], undefined],
    ["Mozilla/5.0 (iPhone)", false, ["ios"], "dynamic"],
    ["Mozilla/5.0 (Macintosh)", true, ["mac-settings", "mac-desktop", "glass-selects"], undefined],
  ]) {
    const page = await browser.newPage({ userAgent });
    await page.addInitScript(desktop => {
      if (desktop) window.moomuxDesktop = true;
      document.addEventListener("DOMContentLoaded", () => {
        const app = document.getElementById("app");
        const record = () => {
          window.classesAtFirstRender ??= [...document.documentElement.classList];
          window.chromeTypeAtFirstRender ??= document.documentElement.dataset.chromeType ?? "none";
        };
        if (app.firstChild) record();
        else new MutationObserver(record).observe(app, { childList: true });
      });
    }, desktop);
    await page.goto(appUrl);
    await page.waitForFunction(() => window.classesAtFirstRender);
    // Settings also sets its appearance classes while rendering; only the layout classes matter here.
    const classes = (await page.evaluate(() => window.classesAtFirstRender)).filter(name => name !== "hide-project-emoji");
    assert.deepEqual(classes.sort(), expected.sort(), userAgent);
    // iOS chrome follows Dynamic Type from the first paint; the Mac and Android keep fixed sizes.
    assert.equal(await page.evaluate(() => window.chromeTypeAtFirstRender), chromeType ?? "none", userAgent);
    await page.close();
  }
});
