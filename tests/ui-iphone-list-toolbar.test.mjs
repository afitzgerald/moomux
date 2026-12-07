import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("iPhone list: bottom search and leading filter disclosure respect the safe area and keyboard focus", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, colorScheme: "light" });
  await installDemoBrowser(page, { projectEmoji: { Moomux: "🐮" } });
  // Emoji are off by default; this test drives the switch from on.
  await page.addInitScript(() => localStorage.getItem("showProjectEmoji") ?? localStorage.setItem("showProjectEmoji", "true"));
  await gotoStoredApp(page);
  const first = page.locator('#sessions [data-session-id="0"]');
  await first.waitFor();
  const glyph = page.locator("#sessions .project-emoji").filter({ hasText: "🐮" });
  await glyph.waitFor();
  const dir = process.env.PHONE_TOOLBAR_EVIDENCE;
  if (dir) await page.screenshot({ path: `${dir}/after.png` });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 62, bottom: 34 } });
  const search = page.getByRole("searchbox");
  const options = page.getByRole("button", { name: "List options" });
  const computer = page.getByRole("button", { name: "Choose computer", exact: true }).first();
  const create = page.getByRole("button", { name: "New session", exact: true });
  const [left, middle, right, field, row] = await Promise.all([options, computer, create, search, first].map(el => el.boundingBox()));
  assert.ok(left.x + left.width <= middle.x && middle.x + middle.width <= right.x);
  assert.ok(Math.abs(middle.x + middle.width / 2 - 201) <= 1);
  assert.ok(left.y >= 62 && Math.abs(row.y - 168) <= 2, `first row at ${row.y}`);
  assert.ok(Math.abs(field.y - 797) <= 2 && Math.abs(field.y + field.height - 847) <= 2,
    `search spans ${field.y}–${field.y + field.height}`);
  assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor),
    await page.locator(".phone-list").evaluate(el => getComputedStyle(el).backgroundColor));
  const groups = page.locator("#sessions .phone-list-groups");
  assert.equal(await groups.count(), 1);
  const bands = groups.locator(":scope > .folder-action-header");
  assert.equal(await bands.count(), 2);
  const [firstBand, nextBand, last] = await Promise.all([
    bands.first().boundingBox(), bands.last().boundingBox(),
    page.locator('#sessions [data-session-id="2"]').boundingBox(),
  ]);
  assert.equal(firstBand.y + firstBand.height, row.y);
  assert.equal(last.y + last.height, nextBand.y);
  // The band must not be a positioned layer: WebKit draws that over the scroll indicator.
  assert.deepEqual(await bands.first().evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.position, style.isolation, getComputedStyle(el, "::before").content];
  }), ["rgb(229, 229, 234)", "static", "auto", "none"]);
  assert.ok([left, middle, right, field].every(r => r.height >= 44 && r.width >= 44));
  if (dir) await page.screenshot({ path: `${dir}/safe.png` });
  const archived = page.getByRole("checkbox", { name: "Archived Only" });
  assert.equal(await archived.count(), 0);
  await options.focus();
  await page.keyboard.press("Enter");
  await archived.waitFor();
  const filterMenu = await page.getByRole("group", { name: "List filters" }).boundingBox();
  assert.ok(Math.abs(filterMenu.y - (left.y + left.height)) <= 1, `menu opens below List options at ${filterMenu.y}`);
  assert.equal(filterMenu.x, left.x);
  assert.equal(filterMenu.width, 252);
  assert.ok(await page.getByRole("checkbox", { name: "Group by Folder" }).isDisabled());
  if (dir) await page.screenshot({ path: `${dir}/options.png` });
  const emoji = page.getByRole("checkbox", { name: "Show Project Emoji" });
  const settings = page.getByRole("button", { name: "Settings…", exact: true });
  const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
  assert.ok(await emoji.isHidden());
  await settings.click();
  assert.ok(await emoji.isChecked());
  await emoji.uncheck();
  await glyph.waitFor({ state: "hidden" });
  await sheet.getByRole("button", { name: "Done" }).click();
  assert.ok(await options.evaluate(el => document.activeElement === el));
  await page.reload();
  await first.waitFor();
  await options.click();
  await settings.click();
  assert.equal(await emoji.isChecked(), false);
  await emoji.check();
  await glyph.waitFor();
  await sheet.getByRole("button", { name: "Done" }).click();
  await options.click();
  await archived.check();
  await archived.waitFor({ state: "hidden" });
  assert.ok(await options.evaluate(el => document.activeElement === el));
  await search.fill("Compare");
  await first.waitFor();
  await search.clear();
  await page.locator('#sessions [data-session-id="4"]').waitFor();
});

for (const [label, userAgent] of phoneUserAgents) {
  test(`${label} list: project bands leave the scroll indicator visible`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 402, height: 874 }, colorScheme: "dark" });
    await installDemoBrowser(page);
    await gotoStoredApp(page);
    const band = page.locator("#sessions .phone-list-groups > .folder-action-header").first();
    await band.waitFor();
    // A positioned or isolated band is a layer WebKit draws over the scroll indicator.
    assert.deepEqual(await band.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.position, style.isolation, getComputedStyle(el, "::before").content];
    }), ["rgb(44, 44, 46)", "static", "auto", "none"]);
  });
}
