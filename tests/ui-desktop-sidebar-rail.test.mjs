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

// The Shelf is the default collapsed style; the Rail tests ask for the Rail.
async function open(t, ua, { collapsed = false, width = 1200, storage = {}, latest } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: ua, viewport: { width, height: 760 } });
  await page.addInitScript(({ collapsed, storage }) => {
    window.moomuxNativeMacMenus = false;
    if (collapsed) localStorage.setItem("sidebarCollapsed", "true");
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
  }, { collapsed, storage });
  await installDemoBrowser(page, { desktop: true });
  // A newer release on GitHub, for the update notice.
  if (latest) await page.route("https://api.github.com/repos/afitzgerald/moomux/releases/latest", route =>
    route.fulfill({ json: { tag_name: latest }, headers: { "access-control-allow-origin": "*" } }));
  await page.goto(appUrl);
  return page;
}

for (const { name, ua, controlsOverRail } of desktops) {
  test(`${name}: collapsing the sidebar leaves an edge strip, and its icons move beside the workspace title`, async t => {
    const page = await open(t, ua);
    await page.locator("#sessions .row").first().waitFor();
    const toggle = page.getByRole("button", { name: "Toggle session sidebar" });
    const fullWidth = (await page.locator("main > aside").boundingBox()).width;
    await toggle.click();

    // The width drops to an edge strip a few points wide.
    await page.waitForFunction(full => document.querySelector("main > aside").getBoundingClientRect().width < full, fullWidth);
    assert.ok((await page.locator("main > aside").boundingBox()).width <= 8);
    for (const hidden of ["#sessions", "aside > footer", "#search", "aside > header", ".selected-session"]) assert.ok(await page.locator(hidden).isHidden(), hidden);
    // Find and expand move beside the workspace title, right of the divider, on the same 8pt line.
    const actions = page.locator("#detail > header > .mac-sidebar-actions");
    assert.equal(await actions.count(), 1);
    assert.deepEqual(await actions.getByRole("button").evaluateAll(list => list.map(b => b.getAttribute("aria-label"))),
      ["Find a session", "Toggle session sidebar"]);
    const box = await actions.boundingBox();
    assert.equal(box.y, 8);
    assert.ok(box.x >= (await page.locator("main > aside").boundingBox()).width);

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
    // Settings lives in the workspace menu, not the icon row.
    assert.equal(await actions.getByRole("button", { name: "Settings" }).count(), 0);
    await page.getByRole("button", { name: "Workspace options" }).click();
    await page.locator("#settings").click();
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
    // The toolbar does not change: the icon row stays beside the title and the shelf opens below it.
    assert.equal(await page.locator("#detail > header > .mac-sidebar-actions").count(), 1);
    assert.ok(shelf.y >= 52, JSON.stringify(shelf));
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

  test(`${name}: Settings picks the shelf or the full list`, async t => {
    const page = await open(t, ua);
    await page.locator("#sessions .row").first().waitFor();
    await page.getByRole("button", { name: "Workspace options" }).click();
    await page.locator("#settings").click();
    const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
    await sheet.getByRole("button", { name: "Appearance" }).click();
    const group = sheet.getByRole("group", { name: "Sidebar", exact: true });
    assert.ok(await group.getByRole("radio", { name: "Full List" }).isChecked());
    assert.equal(await group.getByRole("checkbox").count(), 0);

    await group.getByText("Shelf", { exact: true }).click();
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarCollapsed")), "true");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  });

  test(`${name}: the sidebar's menu has Sessions and Settings`, async t => {
    const page = await open(t, ua);
    await page.locator("#sessions .row").first().waitFor();
    const menu = page.getByRole("navigation", { name: "Sidebar" });
    assert.deepEqual(await menu.getByRole("button").evaluateAll(list => list.map(b => b.textContent.trim())), ["Sessions", "Settings"]);
    assert.equal(await menu.getByRole("button", { name: "Sessions" }).getAttribute("aria-current"), "page");
    // The menu sits above the list, which keeps the rest of the sidebar.
    const menuBox = await menu.boundingBox(), listBox = await page.locator("#sessions").boundingBox();
    assert.ok(menuBox.height < 90 && listBox.y >= menuBox.y + menuBox.height, `${menuBox.height} ${listBox.y}`);
    await menu.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("dialog", { name: "Settings", exact: true }).waitFor();
  });

  test(`${name}: the Rail keeps collapse, find, Sessions, Settings and a status button, and opens no shelf`, async t => {
    const page = await open(t, ua, { collapsed: true, storage: { sidebarRail: "true" } });
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    const aside = page.locator("main > aside");
    assert.equal(Math.round((await aside.boundingBox()).width), 52);
    for (const hidden of ["#sessions", "#status"]) assert.ok(await page.locator(hidden).isHidden(), hidden);
    // Collapse and find stay in the rail, above Sessions and Settings.
    assert.deepEqual(await page.locator("main > aside > header > .mac-sidebar-actions").getByRole("button").evaluateAll(list =>
      list.map(b => b.getAttribute("aria-label"))), ["Find a session", "Toggle session sidebar"]);
    const menu = page.getByRole("navigation", { name: "Sidebar" });
    const ys = [];
    for (const label of ["Toggle session sidebar", "Find a session", "Sessions", "Settings"]) {
      const box = await page.getByRole("button", { name: label, exact: true }).boundingBox();
      ys.push(box.y);
      assert.ok(box.width <= 34 && box.x >= 0 && box.x + box.width <= 52, label);
    }
    assert.deepEqual(ys, [...ys].sort((a, b) => a - b), "top to bottom");
    // The workspace sits beside the rail, not under it.
    assert.ok((await page.locator("#detail").boundingBox()).x >= 52);

    // Resting the pointer on the rail opens no shelf.
    const box = await aside.boundingBox();
    await page.mouse.move(box.x + 20, box.y + 300);
    await page.waitForTimeout(400);
    assert.equal(await aside.getAttribute("data-shelf"), null);

    // The ? shows the status line in a popover.
    const status = page.getByRole("button", { name: "Status" });
    const statusBox = await status.boundingBox();
    assert.ok(statusBox.y + statusBox.height > 700, "at the bottom");
    await status.click();
    const pop = page.locator("#sidebar-status-pop");
    await pop.getByText(/sessions/).waitFor();
    // It opens beside the rail, so it covers no rail button. The toggle event places it a moment after it opens.
    await pop.evaluate(el => new Promise(done => { const check = () => el.getBoundingClientRect().left >= 52 ? done() : requestAnimationFrame(check); check(); }));

    // Settings opens the sheet; Sessions opens the full list.
    await page.keyboard.press("Escape");
    await menu.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("dialog", { name: "Settings", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Settings", exact: true }).waitFor({ state: "hidden" });
    await menu.getByRole("button", { name: "Sessions" }).click();
    await page.locator("#mac-toggle-sidebar[aria-expanded=true]").waitFor();
    await page.locator("#sessions .row").first().waitFor();
  });

  test(`${name}: with Open the List on Hover, resting on the Rail shows the full list and keeps collapse in place`, async t => {
    const page = await open(t, ua, { collapsed: true, storage: { sidebarRail: "true" } });
    await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
    // Settings shows the switch only for the Rail, and it is off by default.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
    await sheet.getByRole("button", { name: "Appearance" }).click();
    const hover = sheet.getByRole("checkbox", { name: "Open the List on Hover" });
    assert.ok(!(await hover.isChecked()));
    await hover.check();
    assert.equal(await page.evaluate(() => localStorage.getItem("sidebarRailHover")), "true");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });

    const aside = page.locator("main > aside");
    const toggle = page.locator("#mac-toggle-sidebar");
    const before = await toggle.boundingBox();
    await page.mouse.move(26, 400);
    await page.locator("main > aside[data-shelf]").waitFor();
    assert.ok((await aside.boundingBox()).width >= 240);
    await page.locator("#sessions .row").first().waitFor();
    assert.ok(await page.locator("#sidebar-nav .sidebar-nav-label").first().evaluate(el => el.getBoundingClientRect().width > 20));
    assert.ok(await page.locator("#status").isVisible());
    // The button under the pointer stays where it was; the workspace does not move.
    const after = await toggle.boundingBox();
    assert.ok(Math.abs(after.x - before.x) <= 1 && after.y === before.y, `${JSON.stringify(before)} ${JSON.stringify(after)}`);
    assert.ok((await page.locator("#detail").boundingBox()).x >= 52);
    await page.mouse.move(900, 400);
    await page.locator("main > aside:not([data-shelf])").waitFor();
    assert.equal(Math.round((await aside.boundingBox()).width), 52);
  });

  test(`${name}: the Rail shows an update button under the ? only while an update exists`, async t => {
    const plain = await open(t, ua, { collapsed: true, storage: { sidebarRail: "true" } });
    await plain.locator("#sidebar-status-button").waitFor();
    await plain.waitForTimeout(300);
    assert.equal(await plain.locator("#sidebar-update-button").count(), 0);

    const page = await open(t, ua, { collapsed: true, storage: { sidebarRail: "true" }, latest: "v99.0.0" });
    const update = page.getByRole("button", { name: "Update available" });
    await update.waitFor();
    const [status, box] = [await page.locator("#sidebar-status-button").boundingBox(), await update.boundingBox()];
    assert.ok(box.y >= status.y + status.height && Math.abs(box.x - status.x) <= 1, "under the ?");
    assert.ok(box.x + box.width <= 52);
    await update.click();
    const pop = page.locator("#sidebar-update-pop");
    await pop.getByText(/→ 99\.0\.0/).waitFor();
    await pop.evaluate(el => new Promise(done => { const check = () => el.getBoundingClientRect().left >= 52 ? done() : requestAnimationFrame(check); check(); }));
    assert.equal(await pop.locator("a").getAttribute("href"), "https://github.com/afitzgerald/moomux/releases/tag/" +
      (ua === "Macintosh" ? "v99.0.0" : "desktop-v99.0.0"));
    // The expanded sidebar keeps its own notice, so the button goes.
    await page.keyboard.press("Escape");
    await page.locator("#mac-toggle-sidebar").click();
    await page.locator("#mac-app-update summary").waitFor();
    assert.ok(await update.isHidden());
  });

  test(`${name}: Settings picks the Rail, and the sidebar toggle collapses to it`, async t => {
    const page = await open(t, ua);
    await page.locator("#sessions .row").first().waitFor();
    await page.getByRole("button", { name: "Workspace options" }).click();
    await page.locator("#settings").click();
    const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
    await sheet.getByRole("button", { name: "Appearance" }).click();
    await sheet.getByRole("group", { name: "Sidebar", exact: true }).getByText("Rail", { exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem("sidebarCollapsed"), localStorage.getItem("sidebarRail")]), ["true", "true"]);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Status" }).waitFor();
    await page.getByRole("button", { name: "Toggle session sidebar" }).click();
    await page.locator("#sessions .row").first().waitFor();
    await page.getByRole("button", { name: "Toggle session sidebar" }).click();
    await page.getByRole("button", { name: "Status" }).waitFor();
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

test("the selected session shows in a centred toolbar pill with its state", async t => {
  const page = await open(t, "Macintosh");
  await page.locator("#sessions .row").first().waitFor();
  assert.equal(await page.locator(".mac-session-pill").count(), 0);
  await page.locator("#sessions .row[data-session-id]").first().click();
  const name = await page.locator("#sessions .row[aria-current=true][data-session-id] .name").innerText();
  const pill = page.locator("#detail > header > .mac-session-pill");
  assert.equal(await pill.locator(".mac-session-pill-name").innerText(), name);
  assert.ok(await pill.locator(".agent-state").isVisible());
  // The ticket and pull request of the row come along; its changes and unpushed marks stay in the list.
  const marks = row => row.locator(".row-badge").evaluateAll(list => list.map(b => b.getAttribute("aria-label") || b.title));
  const rowMarks = await marks(page.locator("#sessions .row[aria-current=true][data-session-id]"));
  const pillMarks = await marks(pill);
  assert.ok(pillMarks.length > 0 && pillMarks.every(mark => rowMarks.includes(mark)));
  assert.ok(rowMarks.some(mark => /Uncommitted|Unpushed/.test(mark)), "the row shows its changes");
  assert.ok(!pillMarks.some(mark => /Uncommitted|Unpushed|Protected|Archived/.test(mark)), pillMarks.join());
  // Centred in the free space: between the title's mascot and the first group on the right.
  const free = await page.evaluate(() => {
    const header = document.querySelector("#detail > header");
    const edges = [...header.children].filter(el => !el.hidden && el.getClientRects().length && !el.classList.contains("mac-session-pill"))
      .map(el => el.getBoundingClientRect());
    const mid = header.getBoundingClientRect().x + header.getBoundingClientRect().width / 2;
    return { left: Math.max(...edges.filter(r => r.right <= mid).map(r => r.right)), right: Math.min(...edges.filter(r => r.left >= mid).map(r => r.left)) };
  });
  const at = await pill.boundingBox();
  assert.ok(Math.abs(at.x + at.width / 2 - (free.left + free.right) / 2) <= 1, JSON.stringify({ at, free }));
});

test("Find toggles the find box, and closing it clears the search", async t => {
  const page = await open(t, "Macintosh");
  await page.locator("#sessions .row").first().waitFor();
  const find = page.getByRole("button", { name: "Find a session" });
  await find.click();
  await page.locator("#search").waitFor();
  await page.locator("#search").fill("zzz");
  await find.click();
  await page.locator("#search").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#search").inputValue(), "");
  assert.equal(await find.getAttribute("aria-expanded"), "false");
  await page.locator("#sessions .row").first().waitFor();
});

test("a pointer leaving the window across the sidebar's edge opens the shelf, and the next move elsewhere closes it", async t => {
  const page = await open(t, "Macintosh", { collapsed: true });
  await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
  await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { clientX: -1, clientY: 300 })));
  await page.locator("main > aside[data-shelf]").waitFor();
  await page.locator("#sessions .row").first().waitFor();
  const workspace = await page.locator("#detail").boundingBox();
  await page.mouse.move(workspace.x + workspace.width - 40, workspace.y + workspace.height / 2);
  await page.locator("main > aside:not([data-shelf])").waitFor();
  // Leaving across any other edge does nothing.
  await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { clientX: 600, clientY: -1 })));
  await page.waitForTimeout(200);
  assert.equal(await page.locator("main > aside[data-shelf]").count(), 0);
});

test("a mouse heading for the edge within the shelf's width opens the shelf; one heading away does not", async t => {
  const page = await open(t, "Macintosh", { collapsed: true });
  await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
  const aside = page.locator("main > aside");
  // Moving away from the edge, or toward it from beyond the shelf's width, leaves it shut.
  await page.mouse.move(100, 300);
  await page.mouse.move(250, 300, { steps: 6 });
  await page.mouse.move(700, 300, { steps: 6 });
  await page.mouse.move(600, 300, { steps: 6 });
  await page.waitForTimeout(150);
  assert.equal(await aside.getAttribute("data-shelf"), null);
  // Heading for it within the width opens it. Leaving it by the far side closes it again.
  await page.mouse.move(280, 300, { steps: 6 });
  await aside.locator("xpath=self::*[@data-shelf]").waitFor();
  await page.locator("#sessions .row").first().waitFor();
  await page.mouse.move(900, 300, { steps: 6 });
  await page.locator("main > aside:not([data-shelf])").waitFor();
  // A held button is a drag, not a visit.
  await page.mouse.move(280, 400);
  await page.mouse.down();
  await page.mouse.move(100, 400, { steps: 6 });
  await page.mouse.up();
  assert.equal(await aside.getAttribute("data-shelf"), null);
});

test("with the native Mac menu, the toolbar drops Show Archived, Group by Folder and Detach, which the menu has", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1200, height: 760 } });
  await page.addInitScript(() => { window.moomuxNativeMacMenus = true; });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);
  await page.locator("#sessions .row").first().waitFor();
  for (const id of ["#archived", "#folder-first"]) assert.ok(await page.locator(id).isHidden(), id);
  // The buttons stay in the page for the menu to click; Detach is shown only to prove CSS hides it.
  assert.equal(await page.locator("#detach").evaluate(el => { el.hidden = false; return getComputedStyle(el).display; }), "none");
});

test("right-clicking a session in the shelf keeps the shelf open while its menu is, and closes it after", async t => {
  const page = await open(t, "Macintosh", { collapsed: true });
  await page.locator("#mac-toggle-sidebar[aria-expanded=false]").waitFor();
  const aside = page.locator("main > aside");
  const edge = await aside.boundingBox();
  await page.mouse.move(edge.x + 2, edge.y + 300);
  await aside.locator("xpath=self::*[@data-shelf]").waitFor();
  await page.locator("#sessions .row").first().click({ button: "right" });
  const menu = page.getByRole("menu");
  await menu.waitFor();
  // Reach the menu, which sits outside the sidebar.
  const box = await menu.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 12, { steps: 8 });
  await page.waitForTimeout(500);
  assert.equal(await aside.getAttribute("data-shelf"), "");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await page.mouse.move(900, 300, { steps: 6 });
  await page.locator("main > aside:not([data-shelf])").waitFor();
});

test("with no session selected, the toolbar's buttons sit at the right edge, with or without room for the usage pills", async t => {
  for (const width of [1000, 1900]) {
    const page = await open(t, "Macintosh", { width });
    await page.locator("#sessions .row").first().waitFor();
    const gap = await page.evaluate(() => {
      const header = document.querySelector("#detail > header").getBoundingClientRect();
      const actions = document.querySelector("#detail > header > .mac-toolbar-actions").getBoundingClientRect();
      return header.right - actions.right;
    });
    assert.ok(gap <= 12, `${width}: ${gap}`);
  }
});

test("a project's chevron is centred over its sessions' status icons", async t => {
  const page = await open(t, "Macintosh", { width: 1300 });
  await page.locator("#sessions .row").first().waitFor();
  const [chevron, icon] = await page.evaluate(() => {
    const h = document.querySelector("#sessions > .folder-action-header .list-disclosure");
    const style = getComputedStyle(h, "::before");
    const x = h.getBoundingClientRect().x + parseFloat(style.marginLeft) + parseFloat(style.width) / 2;
    const r = document.querySelector("#sessions .row .agent-state").getBoundingClientRect();
    return [x, r.x + r.width / 2];
  });
  assert.ok(Math.abs(chevron - icon) <= 1.5, `${chevron} vs ${icon}`);
});

test("with the shelf closed, the workspace reaches the window edge, with no gap beside the toolbar", async t => {
  const page = await open(t, "Macintosh", { width: 1000, collapsed: true });
  await page.locator("#detail > header").waitFor();
  assert.equal(await page.locator("#detail").evaluate(el => el.getBoundingClientRect().x), 0);
  // The empty state's cow stays in the middle of the window.
  const cow = await page.locator("#placeholder #heading").first().evaluate(el => { const r = el.getBoundingClientRect(); return r.x + r.width / 2; });
  assert.ok(Math.abs(cow - 500) <= 6, String(cow));
});

test("with no session selected, the cow and name sit in the middle of the toolbar's free space", async t => {
  const page = await open(t, "Macintosh", { collapsed: true });
  await page.locator("#detail > header #title").waitFor();
  const [left, mid, right] = await page.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    const t = box("#detail > header > #title"), a = box("#detail > header > .mac-sidebar-actions"), r = box("#detail > header > .mac-toolbar-actions");
    return [a.right, t.x + t.width / 2, r.x];
  });
  assert.ok(Math.abs(mid - (left + right) / 2) <= 8, `${left} ${mid} ${right}`);
});
