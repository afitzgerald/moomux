import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

// The collapsed sidebar is a rail of icons on every desktop (docs/platform-parity.md): glass-controls'
// compact sidebar, which shows the full list over the workspace while the pointer rests on it.
// The phones show the list as its own screen, so they have no sidebar to collapse.
const desktops = [
  { name: "Mac", ua: "Macintosh", controlsOverRail: true },
  { name: "Windows", ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", controlsOverRail: false },
  { name: "Ubuntu", ua: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", controlsOverRail: false },
];

async function open(t, ua, { collapsed = false, width = 1200, storage = {} } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: ua, viewport: { width, height: 760 } });
  await page.addInitScript(({ collapsed, storage }) => {
    window.moomuxNativeMacMenus = false;
    if (collapsed) localStorage.setItem("sidebarCollapsed", "true");
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
  }, { collapsed, storage });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);
  return page;
}

for (const { name, ua, controlsOverRail } of desktops) {
  test(`${name}: collapsing the sidebar leaves a rail of icons`, async t => {
    const page = await open(t, ua);
    await page.locator("#sessions .row").first().waitFor();
    const toggle = page.getByRole("button", { name: "Toggle session sidebar" });
    const fullWidth = (await page.locator("main > aside").boundingBox()).width;
    await toggle.click();

    // The width animates, then settles at the rail.
    await page.waitForFunction(full => document.querySelector("main > aside").getBoundingClientRect().width < full / 2, fullWidth);
    await page.waitForFunction(() => !document.documentElement.classList.contains("sidebar-animating"));
    for (const hidden of ["#sessions", "aside > footer", "#search"]) assert.ok(await page.locator(hidden).isHidden(), hidden);
    // Expand, find and settings: icons in one column, nothing else.
    const boxes = await page.locator("main > aside button:visible").evaluateAll(list => list
      .map(b => ({ name: b.getAttribute("aria-label") || b.title, ...b.getBoundingClientRect().toJSON() }))
      .sort((a, b) => a.y - b.y).map(({ name, x, y, width }) => ({ name, x, y, w: width })));
    assert.deepEqual(boxes.map(box => box.name), ["Toggle session sidebar", "Find a session", "Settings"]);
    const aside = await page.locator("main > aside").boundingBox();
    assert.ok(aside.width <= 60);
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].y >= boxes[i - 1].y + boxes[i - 1].w - 1);
    for (const box of boxes) assert.ok(Math.abs(box.x + box.w / 2 - (aside.x + aside.width / 2)) <= 1);
    // Clear of the Mac's window controls; other desktops start at the top.
    assert.equal((await toggle.boundingBox()).y >= 40, controlsOverRail);
    // The window controls reach past the rail, so the header beside it starts clear of them.
    if (controlsOverRail) assert.ok((await page.locator("#detail > header > :visible").first().boundingBox()).x >= 86);

    // Find opens the full sidebar on its search field.
    await page.getByRole("button", { name: "Find a session" }).click();
    await page.locator("#sessions .row").first().waitFor();
    assert.ok(await page.locator("#search").evaluate(el => el === document.activeElement));
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  });

  test(`${name}: the sidebar's icon row finds, opens settings, and remembers the rail`, async t => {
    const page = await open(t, ua, { collapsed: true });
    // The rail survives a relaunch.
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    assert.ok(await page.locator("#sessions").isHidden());
    await page.locator("#mac-toggle-sidebar").click();
    await page.locator("#sessions .row").first().waitFor();
    // Toggling is not a preference change.
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarCollapsed")), "true");

    const actions = page.getByRole("group", { name: "Sidebar actions" });
    // Find shows the search field, which hides again once empty and left.
    const search = page.locator("#search");
    assert.ok(await search.isHidden());
    await actions.getByRole("button", { name: "Find a session" }).click();
    assert.ok(await search.evaluate(el => el === document.activeElement));
    assert.equal(await actions.getByRole("button", { name: "Find a session" }).getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    await actions.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("dialog", { name: "Settings", exact: true }).waitFor();

    // Connected: a dot, then the computer and the session count.
    const status = page.locator("aside > footer #status");
    assert.match(await status.innerText(), /5 sessions/);
    assert.notEqual(await status.evaluate(el => getComputedStyle(el, "::before").backgroundColor), "rgba(0, 0, 0, 0)");
  });

  test(`${name}: resting the pointer on the rail shows the full list over the workspace`, async t => {
    const page = await open(t, ua, { collapsed: true });
    const aside = page.locator("main > aside");
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    assert.equal(await aside.getAttribute("data-compact"), "");
    const workspace = await page.locator("#detail").boundingBox();
    const rail = await aside.boundingBox();

    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2);
    await page.locator("main > aside[data-shelf]").waitFor();
    await page.locator("#sessions .row").first().waitFor();
    // The shelf is the full sidebar's width, over the workspace, which stays where it was.
    const shelf = await aside.boundingBox();
    assert.ok(shelf.width >= 240, JSON.stringify(shelf));
    assert.deepEqual(await page.locator("#detail").boundingBox(), workspace);
    assert.equal(await aside.evaluate(el => document.elementFromPoint(el.getBoundingClientRect().right - 20, 300).closest("aside") === el), true);
    // The toggle still says the sidebar is collapsed: the shelf is a peek.
    assert.equal(await page.locator("#mac-toggle-sidebar").getAttribute("aria-expanded"), "false");

    await page.mouse.move(workspace.x + workspace.width - 40, workspace.y + workspace.height / 2);
    await page.locator("main > aside:not([data-shelf])").waitFor();
    assert.ok(await page.locator("#sessions").isHidden());

    // Escape closes it too; expanding drops it for good.
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2);
    await page.locator("main > aside[data-shelf]").waitFor();
    await page.locator("#sessions .row").first().focus();
    await page.keyboard.press("Escape");
    await page.locator("main > aside:not([data-shelf])").waitFor();
  });

  test(`${name}: Settings picks icons or the full list, the hover and its delay`, async t => {
    const page = await open(t, ua, { storage: { sidebarShelfDelay: "600" } });
    await page.locator("#sessions .row").first().waitFor();
    await page.getByRole("group", { name: "Sidebar actions" }).getByRole("button", { name: "Settings" }).click();
    const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
    await sheet.getByRole("button", { name: "Appearance" }).click();
    const group = sheet.getByRole("group", { name: "Sidebar", exact: true });
    const hover = group.getByRole("checkbox", { name: "Show the Full List on Hover" });
    const delay = group.getByRole("combobox", { name: "Hover Delay" });
    // The full list: hover and delay apply only to icons.
    assert.ok(await group.getByRole("radio", { name: "Full List" }).isChecked());
    assert.ok(await hover.isDisabled() && await delay.isDisabled());
    assert.equal(await delay.inputValue(), "600");

    await group.getByText("Icons", { exact: true }).click();
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarCollapsed")), "true");
    assert.ok(await hover.isChecked() && await hover.isEnabled() && await delay.isEnabled());
    await delay.selectOption("0");
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarShelfDelay")), "0");
    await hover.uncheck();
    assert.ok(await delay.isDisabled());
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarShelf")), "false");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });

    // Hover off: the rail stays a rail.
    const rail = await page.locator("main > aside").boundingBox();
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2);
    await page.waitForTimeout(300);
    assert.equal(await page.locator("main > aside[data-shelf]").count(), 0);
  });

  test(`${name}: a narrow window keeps its own header and no rail`, async t => {
    const page = await open(t, ua, { collapsed: true, width: 600 });
    await page.locator("#sessions .row").first().waitFor();
    assert.ok(await page.locator(".mac-sidebar-actions").isHidden());
  });
}

for (const [name, ua] of phoneUserAgents) {
  test(`${name}: the session list is its own screen, with no rail`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent: ua, viewport: { width: 402, height: 874 }, hasTouch: true });
    await page.addInitScript(() => localStorage.setItem("sidebarCollapsed", "true"));
    await installDemoBrowser(page);
    await page.goto(appUrl);
    await page.locator("#sessions .row").first().waitFor();
    assert.equal(await page.locator(".mac-sidebar-actions").count(), 0);
  });
}
