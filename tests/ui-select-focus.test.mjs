import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("Mac: a select picked with the mouse drops its focus ring until the next key press", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1040, height: 840 } });
  await installDemoBrowser(page, { desktop: true });
  await gotoStoredApp(page);
  await page.locator("#sessions .row").first().waitFor();
  await page.evaluate(() => document.querySelector("#settings-sheet, main").insertAdjacentHTML("beforeend",
    '<select id="pick"><option>One</option><option>Two</option></select>'));
  const pick = page.locator("#pick");
  const ring = () => pick.evaluate(el => [el.matches(":focus-visible"), getComputedStyle(el).outlineStyle]);
  // Keyboard focus keeps :focus-visible in Chromium too, so the CSS is what decides the ring.
  await pick.focus();
  await page.keyboard.press("Shift");
  assert.notEqual((await ring())[1], "none");
  await pick.dispatchEvent("pointerdown");
  assert.deepEqual(await ring(), [true, "none"]);
  await page.keyboard.press("Shift");
  assert.notEqual((await ring())[1], "none");
});
