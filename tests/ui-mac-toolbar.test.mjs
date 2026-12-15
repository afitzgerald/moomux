import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("Mac unified toolbar leaves search and the first project at the Swift window offsets", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1496, height: 939 } });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);
  const box = selector => page.locator(selector).first().boundingBox();
  await page.locator("#sessions .row").first().waitFor();
  assert.equal((await box("#detail > header")).height, 52);
  // The list starts under the toolbar; Find shows the search field above it, at Swift's offsets, and Escape hides it.
  assert.ok(await page.locator("#search").isHidden());
  const top = (await box("#sessions")).y;
  await page.locator("#mac-sidebar-find").click();
  
  assert.equal((await box("#search")).y, 60);
  // The sidebar's menu (Sessions, Settings) sits between the search field and the list.
  const sidebarMenu = await box("#sidebar-nav");
  assert.equal(sidebarMenu.y, 98);
  assert.equal((await box("#sessions")).y, sidebarMenu.y + sidebarMenu.height);
  assert.ok(top < sidebarMenu.y + sidebarMenu.height);
  await page.keyboard.press("Escape");
  await page.locator("#search").waitFor({ state: "hidden" });
  // The sidebar icon row (find, toggle) shares the workspace toolbar's 8pt line.
  assert.equal((await box(".mac-sidebar-actions")).y, 8);
  assert.equal((await box(".mac-toolbar-actions")).y, 8);
  assert.equal(await page.locator("#new").evaluate(el => getComputedStyle(el).fontSize), "0px");
  assert.deepEqual(await page.locator("[data-tauri-drag-region]").evaluateAll(regions =>
    regions.map(region => [region.parentElement.tagName, region.getAttribute("data-tauri-drag-region")])),
    [["ASIDE", ""], ["SECTION", ""]]);
  const style = (selector, property) => page.locator(selector).first().evaluate(
    (element, property) => getComputedStyle(element)[property], property);
  assert.equal(await style("html", "overscrollBehavior"), "none");
  assert.equal(await style("#sessions", "overflowY"), "auto");
  assert.equal(await style("#sessions .row", "userSelect"), "none");
  assert.notEqual(await style("#search", "userSelect"), "none");
  assert.notEqual(await style("#file-content", "userSelect"), "none");
  const toggle = page.getByRole("button", { name: "Toggle session sidebar" });
  await toggle.click();
  assert.ok(await page.locator("#search").isHidden());
  // Collapsed, the sidebar is a rail; its icon row stays on the toolbar line.
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal((await toggle.boundingBox()).y, 9);
  await page.keyboard.press("Meta+f");
  assert.ok(await page.locator("#search").evaluate(el => el === document.activeElement));
  await page.getByRole("checkbox", { name: "Archived Only" }).check();
  assert.ok(await page.locator("#archived").isChecked());
  await page.setViewportSize({ width: 640, height: 760 });
  await toggle.waitFor({ state: "hidden" });
  assert.ok(await page.locator("aside > header #new").isVisible());
  const options = page.getByRole("button", { name: "Workspace options" });
  await options.click();
  const menu = page.locator("#mac-workspace-menu");
  assert.ok(await menu.locator("#computer").isVisible());
  const assertMenuPosition = async (width) => {
    const trigger = await options.boundingBox();
    const popover = await menu.boundingBox();
    const left = Math.max(8, Math.min(trigger.x + (trigger.width - popover.width) / 2, width - popover.width - 8));
    return Math.abs(popover.x - left) <= 1 && Math.abs(popover.y - trigger.y - trigger.height - 4) <= 1;
  };
  await page.waitForFunction(() => document.querySelector("#mac-workspace-menu").style.getPropertyValue("--toolbar-popover-left"));
  assert.ok(await assertMenuPosition(640));
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1000, height: 760 });
  await options.click();
  await page.waitForFunction(() => {
    const menu = document.querySelector("#mac-workspace-menu");
    return menu.getBoundingClientRect().left > 650;
  });
  assert.ok(await assertMenuPosition(1000));
  if (process.env.MAC_TOOLBAR_CAPTURE) await page.screenshot({ path: process.env.MAC_TOOLBAR_CAPTURE });
});

test("Mac attached terminal actions share the toolbar and remain keyboard-accessible at narrow widths", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1496, height: 939 } });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);

  const detail = page.locator("#detail");
  const info = page.getByRole("button", { name: "Info", exact: true });
  const detach = page.getByRole("button", { name: "Detach from tmux", exact: true });
  const terminal = page.locator("#terminal");
  await page.locator("#sessions .row").first().click();
  await terminal.getByText("Moomux terminal trial", { exact: true }).waitFor();
  const screen = terminal.locator(".xterm-screen");
  const [paneBox, screenBox] = await Promise.all([terminal.boundingBox(), screen.boundingBox()]);
  assert.equal(screenBox.x - paneBox.x, 8, "first terminal column clears the pane edge by its padding");
  if (process.env.MAC_TERMINAL_CAPTURE) await page.screenshot({ path: process.env.MAC_TERMINAL_CAPTURE });
  const actionIds = group => group.locator("button:visible").evaluateAll(buttons => buttons.map(button => button.id));
  const workspace = page.getByRole("group", { name: "Workspace actions" });
  assert.deepEqual(await actionIds(workspace), ["mac-workspace-options", "new", "mac-refresh", "desktop-changes-open", "detach", "terminal-info", "view-toggle"]);
  const platter = await workspace.boundingBox();
  assert.equal(platter.y, 8);
  assert.equal(platter.height, 36);
  assert.equal(platter.x + platter.width, 1488);
  for (const control of [info, detach, page.getByRole("button", { name: "Changes", exact: true })]) {
    assert.equal(await control.evaluate(button => getComputedStyle(button).fontSize), "0px");
    assert.match(await control.evaluate(button => getComputedStyle(button, "::before").maskImage), /data:image\/svg/);
  }

  await page.evaluate(() => {
    window.originalTerminal = document.querySelector(".xterm");
    window.refreshDemo = sessions => { sessions[1].name = "Refreshed session"; };
  });
  await workspace.getByRole("button", { name: "Refresh" }).click();
  await page.getByText("Refreshed session", {exact:true}).waitFor();
  await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea"));
  await page.keyboard.type("k");
  assert.deepEqual(await page.evaluate(() => ({
    same: document.querySelector(".xterm") === window.originalTerminal,
    selected: document.querySelector(".row[aria-current=true]").dataset.sessionId,
    attach: calls.filter(call => call.method === "attach").length,
    watch: calls.filter(call => call.method === "watch").length,
    detach: calls.filter(call => call.method === "detach").length,
    refresh: calls.filter(call => call.method === "refresh_watch").length,
    key: calls.find(call => call.method === "keys")?.data[0],
  })), {same:true, selected:"0", attach:1, watch:1, detach:0, refresh:1, key:107});

  await page.keyboard.press("Meta+i");
  assert.equal(await info.getAttribute("aria-expanded"), "true");
  assert.ok(await detail.locator("#placeholder").isVisible());
  await page.keyboard.press("Meta+i");
  assert.equal(await info.getAttribute("aria-expanded"), "false");

  await info.focus();
  await page.setViewportSize({ width: 360, height: 760 });
  const narrowActions = detail.locator("header > .mac-toolbar-terminal-actions");
  await narrowActions.waitFor();
  assert.deepEqual(await actionIds(narrowActions), ["desktop-changes-open", "detach", "terminal-info", "view-toggle"]);
  assert.ok(await info.evaluate(button => button === document.activeElement));
  const narrowInfo = await info.boundingBox();
  assert.ok(narrowInfo.x + narrowInfo.width <= 360);
  await page.keyboard.press("Space");
  assert.equal(await info.getAttribute("aria-expanded"), "true");
  await detach.focus();
  await page.keyboard.press("Enter");
  await terminal.waitFor({ state: "hidden" });
  assert.deepEqual(await actionIds(narrowActions), ["desktop-changes-open"]);
  await page.setViewportSize({ width: 1496, height: 939 });
  await page.locator('.row[data-session-id="0"]').click();
  assert.ok(await terminal.isHidden());
  const traffic = () => page.evaluate(() => calls
    .filter(call => ["attach", "detach", "KillTmux", "DeleteSession", "EnsureTmux"].includes(call.method))
    .map(call => call.method));
  assert.deepEqual(await traffic(), ["attach", "detach"]);
  await page.locator("#attach").click();
  await terminal.getByText("Moomux terminal trial", { exact: true }).waitFor();
  assert.deepEqual(await traffic(), ["attach", "detach", "attach"]);
});

test("other desktop platforms share the toolbar with their own title bar", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Linux" });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);
  await page.locator("#sessions .row").first().waitFor();
  await page.locator("#detail > header #new").waitFor();
  assert.ok(await page.locator("#detail > header #archived").isVisible());
  assert.equal(await page.locator("[data-tauri-drag-region]").count(), 0);
  await page.locator("#mac-toggle-sidebar").click();
  // Collapsing keeps a rail of icons; without the Mac's window controls it starts at the top.
  assert.ok(await page.locator("#sessions").isHidden());
  assert.ok((await page.locator("#mac-toggle-sidebar").boundingBox()).y < 40);
  assert.ok(await page.locator("#detail > header").evaluate(el => getComputedStyle(el).paddingInlineStart === "4px"));
  await page.setViewportSize({ width: 560, height: 700 });
  await page.locator("aside > header #new").waitFor();
  await page.locator("#sessions .row").first().click();
  await page.locator("#detail > header #mac-workspace-options").click();
  await page.locator("#manage").waitFor();
});
