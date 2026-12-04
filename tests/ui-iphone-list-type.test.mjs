import assert from "node:assert/strict";
import { revealPhoneRowActions } from "./ui-phone-row-details.mjs";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("iPhone list preserves the name, badge and Details targets at narrow accessibility sizes", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", isMobile: true, viewport: { width: 402, height: 874 } });
  await installDemoBrowser(page);
  await page.addInitScript(() => localStorage.setItem("computer-name:127.0.0.1:52661", "Demo Mac"));
  await page.goto(appUrl);
  const row = page.locator('#sessions .row[data-session-id="0"]');
  await row.waitFor();
  const size = selector => page.locator(selector).first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.equal(await size("#computer"), 17);
  assert.equal(await size("#search"), 17);
  assert.equal(await size("#sessions h2 button"), 13);
  assert.equal(await size("#sessions .row .name"), 17);
  assert.equal(await size("#sessions .row-badge"), 11);

  const name = row.locator(".name");
  const badge = row.locator(".row-badge").first();
  const initial = await name.boundingBox();
  const initialBadge = await badge.boundingBox();
  assert.ok(initialBadge.y >= initial.y && initialBadge.y < initial.y + initial.height);

  await page.setViewportSize({ width: 320, height: 568 });
  // Chrome exercises the relative fallback; WebKit uses Apple's text styles.
  await page.evaluate(() => { document.documentElement.style.fontSize = `${53 * 14 / 17}px`; });
  const enlarged = await name.boundingBox();
  assert.ok(enlarged.width >= 2 * 53, JSON.stringify(enlarged));
  assert.ok((await badge.boundingBox()).y >= enlarged.y + enlarged.height);
  const actions = await revealPhoneRowActions(page, "Compare terminal renderers");
  const details = await actions.getByRole("button", { name: "Details" }).boundingBox();
  assert.ok(details.width >= 44 && details.x + details.width <= 320);
  assert.ok(await page.locator("#computer").evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
});
