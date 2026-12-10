import assert from "node:assert/strict";
import { revealPhoneRowActions } from "./ui-phone-row-details.mjs";
import { test } from "node:test";
import { appUrl, launchBrowser, textStyleSize } from "./ui-browser.mjs";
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
  // An engine with Apple's text styles (WebKit) sizes the list from them; Chromium uses the px fallback.
  const appleStyles = await page.evaluate(() => CSS.supports("font", "-apple-system-body"));
  assert.equal(await size("#computer"), await textStyleSize(page, "headline", 17));
  assert.equal(await size("#search"), await textStyleSize(page, "body", 17));
  assert.equal(await size("#sessions h2 button"), await textStyleSize(page, "footnote", 13));
  assert.equal(await size("#sessions .row .name"), await textStyleSize(page, "body", 17));
  assert.equal(await size("#sessions .row-badge"), await textStyleSize(page, "caption2", 11));

  const name = row.locator(".name");
  const badge = row.locator(".row-badge").first();
  const initial = await name.boundingBox();
  const initialBadge = await badge.boundingBox();
  assert.ok(initialBadge.y >= initial.y && initialBadge.y < initial.y + initial.height);

  await page.setViewportSize({ width: 320, height: 568 });
  // The largest accessibility size (53px body). Chromium takes it through the relative fallback. Apple's text
  // styles follow the system Text Size, which a page cannot raise (Playwright's WebKit keeps the macOS sizes),
  // so WebKit stands in with the AX5 sizes of the row's styles (body 53px, caption2 34px).
  if (appleStyles) await page.addStyleTag({ content: `:root { font-size: 53px }
    .ios .phone-list :is(#sessions, #sessions .row .name) { font-size: 53px } .ios .phone-list #sessions .row-badge { font-size: 34px !important }` });
  else await page.evaluate(() => { document.documentElement.style.fontSize = `${53 * 14 / 17}px`; });
  const enlarged = await name.boundingBox();
  assert.ok(enlarged.width >= 2 * 53, JSON.stringify(enlarged));
  assert.ok((await badge.boundingBox()).y >= enlarged.y + enlarged.height);
  const actions = await revealPhoneRowActions(page, "Compare terminal renderers");
  const details = await actions.getByRole("button", { name: "Details" }).boundingBox();
  assert.ok(details.width >= 44 && details.x + details.width <= 320);
  assert.ok(await page.locator("#computer").evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
});
