import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("phone header keeps its quip beside the tools and Session details keeps Back reachable", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", isMobile: true, hasTouch: true });
  await installDemoBrowser(page);
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  const capture = async name => {
    const dir = process.env.PHONE_HEADER_CAPTURE;
    if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
  };
  await page.setViewportSize({ width: 320, height: 568 });
  await openPhoneRowDetails(page, "Compare terminal renderers");
  await capture("header-detail");
  const attach = button("Attach terminal");
  assert.equal(await attach.innerText(), "Attach");
  await attach.tap();
  await page.locator(".xterm-rows span").first().waitFor();
  for (const [name, width, font] of [["narrow", 320, 17], ["large", 390, 34]]) {
    await page.setViewportSize({ width, height: name === "large" ? 740 : 568 });
    await page.evaluate(size => document.documentElement.style.fontSize = `${size}px`, font);
    const quip = await page.locator("#selected-quip span").boundingBox();
    assert.ok(quip.width > 0 && quip.height > 0);
    for (const label of ["‹ Sessions", "View Changes", "More"]) {
      const el = page.locator("#detail > header").getByRole("button", { name: label, exact: true });
      const box = await el.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= width, label);
      assert.ok(quip.y < box.y + box.height && box.y < quip.y + quip.height, `${label} separated from quip`);
      await el.tap({ trial: true }); // Not obscured by a neighboring control.
    }
    await capture(`header-${name}`);
    await button("More").tap();
    for (const label of ["Choose Computer", "Detach from tmux"]) {
      assert.ok(await page.locator("#manage-sheet").getByRole("button", { name: label, exact: true }).isVisible());
    }
    await capture(`actions-${name}`);
    await button("Details").tap();
    const sheet = page.locator("#placeholder");
    assert.match(await sheet.innerText(), /Branch\s+terminal\/render-trial/);
    const back = button("Back to terminal");
    const box = await back.boundingBox();
    assert.ok(box.height >= 44 && box.y >= 0 && box.y + box.height <= page.viewportSize().height);
    assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth));
    await capture(`details-${name}`);
    await back.tap();
  }
  await button("More").tap();
  await page.getByRole("group", { name: "Terminal", exact: true })
    .getByRole("button", { name: "Detach from tmux" }).tap();
  await attach.waitFor();
  await button("‹ Sessions").tap();
  // A live row tap now attaches; open Details to reach the detached destination.
  await openPhoneRowDetails(page, "Compare terminal renderers");
  await attach.waitFor();
  const traffic = () => page.evaluate(() => calls
    .filter(call => ["attach", "detach", "KillTmux", "DeleteSession", "EnsureTmux"].includes(call.method))
    .map(call => call.method));
  assert.deepEqual(await traffic(), ["attach", "detach"]);
  await attach.tap();
  await page.locator(".xterm-rows span").first().waitFor();
  assert.deepEqual(await traffic(), ["attach", "detach", "attach"]);
});
