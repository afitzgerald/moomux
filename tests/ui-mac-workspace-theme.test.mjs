import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

for (const colorScheme of ["light", "dark"]) {
  test(`Mac workspace and settings remain readable in ${colorScheme} appearance`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ colorScheme, userAgent: "Macintosh", viewport: { width: 1050, height: 720 } });
    await installDemoBrowser(page, { desktop: true });
    await page.goto(appUrl);
    await page.getByRole("heading", {name:"No session selected", exact:true}).waitFor();
    assert.equal(await page.locator("#title").textContent(), "Moomux");
    assert.ok(await page.locator("#description").isHidden());
    const plate = await page.locator("#heading").evaluate(el => {
      const style = getComputedStyle(el, "::before");
      return [style.width, style.height, style.marginBottom];
    });
    assert.deepEqual(plate, ["220px", "220px", "20px"]);
    await page.locator('.row[data-session-id="0"]').click();
    await page.locator("#detach").click();
    await page.getByText("2 files changed, 2 commits unpushed", { exact: true }).waitFor();
    const capture = async surface => {
      if (process.env.MAC_THEME_CAPTURE) await page.screenshot({ path: `${process.env.MAC_THEME_CAPTURE}/${surface}-${colorScheme}.png` });
    };
    const selected = page.locator(".row[aria-current=true]");
    assert.ok(await selected.evaluate(el => getComputedStyle(el, "::before").backgroundColor !== "rgba(0, 0, 0, 0)"));
    assert.deepEqual(await page.locator("#mac-inspector-actions > button:not([hidden])").allTextContents(),
      ["Attach", "Tags", "Edit", "Review", "Diff Tool"]);
    assert.ok(await page.locator("#inspector-diff-tool").isDisabled());
    await capture("workspace");
    // The status footer stays: a connected dot, the computer and the session count.
    assert.match(await page.locator("aside > footer #status").innerText(), /5 sessions/);
    await page.getByRole("button", {name:"Workspace options"}).click();
    await page.locator("#settings").click();
    const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
    const categories = sheet.getByRole("navigation", { name: "Settings categories" });
    assert.equal(await categories.getByRole("button", { name: "Projects" }).getAttribute("aria-current"), "true");
    await sheet.getByRole("group", { name: "Projects on this core", exact: true }).waitFor();
    const project = sheet.locator("#settings-project");
    assert.match(await project.innerText(), /Moomux/);
    assert.equal(await sheet.getByRole("button", { name: "Edit project…" }).isDisabled(), true);
    const first = project.getByRole("radio", { name: "Moomux", exact: true });
    await first.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    assert.ok(await project.getByRole("radio", { name: "MergeRight", exact: true }).isChecked());
    assert.ok(!await sheet.getByRole("button", { name: "Move project up" }).isDisabled());
    assert.ok(await sheet.getByRole("button", { name: "Move project down" }).isDisabled());
    assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth));
    await capture("settings");
    await categories.getByRole("button", { name: "Appearance" }).click();
    assert.ok(await project.isHidden());
    assert.ok(await sheet.getByRole("group", { name: "Text size", exact: true }).isVisible());
    await capture("appearance");
    await categories.getByRole("button", { name: "General" }).click();
    await capture("general");
    await categories.getByRole("button", { name: "Terminal" }).click();
    assert.equal(await sheet.getByRole("combobox", { name: "Terminal renderer" }).inputValue(), "web");
    assert.ok(await sheet.getByRole("group", { name: "Ghostty configuration" }).isHidden());
    await sheet.getByRole("button", { name: "Done" }).click();
    assert.ok(await selected.isVisible());
  });
}
