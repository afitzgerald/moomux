import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

// Chrome has no system text styles, so this stands in for the largest accessibility size: the root text and the
// Dynamic Type tokens grow as WebKit's -apple-system-body makes them grow (53px body, 2.59rem hit target).
for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} list: at the largest text size the bar controls stop at 66px and the menu widens with its text`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 402, height: 874 } });
    await installDemoBrowser(page);
    await gotoStoredApp(page);
    await page.locator("#sessions .row").first().waitFor();
    await page.evaluate(() => {
      const root = document.documentElement.style;
      root.fontSize = "53px";
      for (const token of ["--chrome-hit-target", "--search-height"]) root.setProperty(token, "max(44px, 2.59rem)");
      document.body.style.fontSize = "calc(14rem / 17)";
      // WebKit gives the list header (and so its menu) Apple's body style, which a page cannot enlarge.
      if (CSS.supports("font", "-apple-system-body")) document.querySelector(".phone-list > header").style.fontSize = "53px";
    });
    for (const name of ["List options", "New session"]) {
      const box = await page.getByRole("button", { name, exact: true }).boundingBox();
      assert.ok(box.width === 66 && box.height === 66, `${name}: ${JSON.stringify(box)}`);
    }
    // The field's minimum stops at 66px; its own text can still make it taller, so the text never overflows.
    const search = page.getByRole("searchbox");
    assert.equal(await search.evaluate(el => getComputedStyle(el).minHeight), "66px");
    assert.ok(await search.evaluate(el => el.scrollHeight <= el.clientHeight));
    await page.getByRole("button", { name: "List options" }).click();
    const menu = page.getByRole("group", { name: "List options", exact: true });
    const { width } = await menu.boundingBox();
    assert.ok(width > 250 && width <= 402 * .9 + 1, `menu width ${width}`);
    // No row is wider than the menu: words wrap inside it instead of running past its edge.
    assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth));
  });
}
