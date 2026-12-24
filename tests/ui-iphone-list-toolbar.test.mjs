import assert from "node:assert/strict";
import test from "node:test";
import { engine, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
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
  // Safe-area insets come from CDP Emulation.setSafeAreaInsetsOverride; WebKit has no override, so
  // there the inset-dependent positions are not checked and the rest of the toolbar is.
  const safeArea = engine === "chromium";
  if (safeArea) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 62, bottom: 34 } });
  }
  const search = page.getByRole("searchbox");
  const options = page.getByRole("button", { name: "List options" });
  const computer = page.getByRole("button", { name: "Choose computer", exact: true }).first();
  const create = page.getByRole("button", { name: "New session", exact: true });
  const [left, middle, right, field, row] = await Promise.all([options, computer, create, search, first].map(el => el.boundingBox()));
  assert.ok(left.x + left.width <= middle.x && middle.x + middle.width <= right.x);
  assert.ok(Math.abs(middle.x + middle.width / 2 - 201) <= 1);
  if (safeArea) {
    assert.ok(left.y >= 62 && Math.abs(row.y - 168) <= 2, `first row at ${row.y}`);
    // glass-controls --search-height: 44px, bottom edge unchanged.
    assert.ok(Math.abs(field.y - 803) <= 2 && Math.abs(field.y + field.height - 847) <= 2,
      `search spans ${field.y}–${field.y + field.height}`);
  }
  assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor),
    await page.locator(".phone-list").evaluate(el => getComputedStyle(el).backgroundColor));
  const groups = page.locator("#sessions .phone-list-groups");
  assert.equal(await groups.count(), 1);
  assert.equal(await groups.evaluate(el => getComputedStyle(el).borderTopLeftRadius), "26px"); // --grouped-radius
  const bands = groups.locator(":scope > .folder-action-header");
  assert.equal(await bands.count(), 2);
  const [firstBand, nextBand, last] = await Promise.all([
    bands.first().boundingBox(), bands.last().boundingBox(),
    page.locator('#sessions [data-session-id="2"]').boundingBox(),
  ]);
  assert.equal(firstBand.y + firstBand.height, row.y);
  // The next band's 2px transparent step overlaps the row, so its painted top meets the row.
  assert.equal(last.y + last.height, nextBand.y + 2);
  // The band must not be a positioned layer: WebKit draws that over the scroll indicator.
  assert.deepEqual(await bands.first().evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.position, style.isolation, getComputedStyle(el, "::before").content,
      style.borderTopLeftRadius, style.borderBottomLeftRadius];
  }), ["rgb(229, 229, 234)", "static", "auto", "none", "12px", "0px"]);
  assert.ok([left, middle, right, field].every(r => r.height >= 44 && r.width >= 44));
  if (dir) await page.screenshot({ path: `${dir}/safe.png` });
  const archived = page.getByRole("checkbox", { name: "Archived Only" });
  assert.equal(await archived.count(), 0);
  await options.focus();
  await page.keyboard.press("Enter");
  await archived.waitFor();
  const filterMenu = await page.getByRole("group", { name: "List options", exact: true }).boundingBox();
  assert.ok(Math.abs(filterMenu.y - (left.y + left.height)) <= 1, `menu opens below List options at ${filterMenu.y}`);
  assert.equal(filterMenu.x, left.x);
  assert.equal(filterMenu.width, 250);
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
    // The list is iOS's base level: black behind #1c1c1e rows, one step below the band, so the band stands apart.
    const color = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await color(page.locator("#sessions .session-with-details").first()), "rgb(28, 28, 30)");
    assert.equal(await color(page.locator(".phone-list")), "rgb(0, 0, 0)");
  });

  test(`${label} list: a folded project band sits on the page, not on the rows' card colour`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const sessions = [{ id: "1", name: "Fix checkout", project: "Store" }, { id: "2", name: "Write guide", project: "Docs" }];
    const cfg = { projects: { Store: { collapsed: true } }, order: ["Store", "Docs"] };
    const page = await browser.newPage({ userAgent, viewport: { width: 402, height: 874 }, colorScheme: "light" });
    await page.exposeFunction("coreAction", ({ method }) => ({ Config: { cfg }, Themes: { themes: [] }, AgentOptions: { agents: [] } })[method] ?? {});
    await page.addInitScript(sessions => {
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          args.snapshots.onmessage({ sessions, views: {} });
          return new Promise(() => {});
        }
        if (method === "session_action") return window.coreAction(args.action);
      } } };
    }, sessions);
    await gotoStoredApp(page);
    const folded = page.locator('#sessions .phone-list-groups > .folder-action-header:has([aria-expanded="false"])');
    await folded.waitFor();
    await page.locator("#sessions .row").waitFor();
    // The colour on screen at a point: the first painted background under it.
    const paintAt = (x, y) => page.evaluate(([x, y]) => {
      for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
        const bg = getComputedStyle(el).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)") return bg;
      }
    }, [x, y]);
    const [band, row] = await Promise.all([folded.boundingBox(), page.locator("#sessions .row").boundingBox()]);
    // Mid-list, outside the folded band's rounded bottom corner: the page, not white.
    assert.equal(await paintAt(band.x + 1, band.y + band.height - 1),
      await page.locator(".phone-list").evaluate(el => getComputedStyle(el).backgroundColor));
    assert.equal(await paintAt(row.x + row.width / 2, row.y + row.height / 2), "rgb(255, 255, 255)");
    // An open band under a folded one keeps the same 2px step of page between them, not flush.
    const open = page.locator('#sessions .phone-list-groups > .folder-action-header:has([aria-expanded="true"])');
    const painted = locator => locator.evaluate(el => {
      const box = el.getBoundingClientRect(), style = getComputedStyle(el);
      return { top: box.top + parseFloat(style.borderTopWidth), bottom: box.bottom - parseFloat(style.borderBottomWidth) };
    });
    assert.equal(Math.round((await painted(open)).top - (await painted(folded)).bottom), 2);
  });
}

test("iPhone sheets over the list keep the elevated grouped level", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, colorScheme: "dark" });
  await installDemoBrowser(page);
  await gotoStoredApp(page);
  await page.locator("#sessions .row").first().waitFor();
  await page.locator("#phone-settings").evaluate(d => d.showModal());
  assert.equal(await page.locator("#phone-settings").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(28, 28, 30)");
});

test("iPhone list: an identical Watch snapshot does not re-render the list", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 } });
  await installDemoBrowser(page);
  // A re-render restores the scroll offset, so count the writes to the list's scrollTop.
  await page.addInitScript(() => {
    window.scrollWrites = 0;
    const own = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(Element.prototype, "scrollTop", { ...own, set(value) {
      if (this.id === "sessions") window.scrollWrites++;
      own.set.call(this, value);
    } });
  });
  await gotoStoredApp(page);
  await page.locator('#sessions [data-session-id="0"]').waitFor();
  const writes = () => page.evaluate(() => window.scrollWrites);
  const before = await writes();
  await page.evaluate(() => window.__TAURI__.core.invoke("refresh_watch", {}));
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 200)));
  assert.equal(await writes(), before, "the same snapshot leaves the list alone");
  // Control: a real change does re-render, so the counter can fire.
  await page.getByRole("searchbox").fill("Compare");
  await page.waitForFunction(count => window.scrollWrites > count, before);
});

// iOS pans the page to the focused search field and shrinks the visual viewport; app.js reports both
// (--viewport-top, --viewport-height, .docked-keyboard). The list must follow the visible area, not stay above it.
test("iPhone list follows the visible area while the keyboard is up for search", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 } });
  await installDemoBrowser(page);
  await gotoStoredApp(page);
  await page.locator("#sessions .row").first().waitFor();
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--viewport-height", "500px");
    root.style.setProperty("--viewport-top", "336px");
    root.classList.add("docked-keyboard");
  });
  const main = await page.locator("main").evaluate(el => [getComputedStyle(el).position, el.getBoundingClientRect().top, el.getBoundingClientRect().height]);
  assert.deepEqual(main, ["fixed", 336, 500]);
  const search = await page.getByRole("searchbox").boundingBox();
  assert.ok(search.y + search.height <= 836 && search.y > 336, `search at ${search.y}`);
});

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} list: no row stays highlighted after a touch or after leaving a session`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
    await installDemoBrowser(page);
    await gotoStoredApp(page);
    const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
    const colors = id => row(id).evaluate(el => [el.parentElement, el].map(node => getComputedStyle(node).backgroundColor));
    await row(1).waitFor();
    assert.ok(await page.evaluate(() => matchMedia("(hover: none)").matches));
    const plain = await colors(1);
    assert.deepEqual(await colors(0), plain);

    // Touch engines keep :hover on the last element touched, as after a scroll.
    await row(0).hover();
    assert.ok(await row(0).evaluate(el => el.matches(":hover")));
    assert.deepEqual(await colors(0), plain, "the last touched row is not highlighted");

    await row(1).tap();
    await page.locator("#back").tap();
    await row(1).waitFor();
    assert.equal(await row(1).getAttribute("aria-current"), "true");
    assert.deepEqual(await colors(1), plain, "the session just left is not highlighted");

    // Beside an open session (landscape, tablet), the highlight still marks it.
    await page.setViewportSize({ width: 852, height: 393 });
    assert.notDeepEqual(await colors(1), await colors(0));
  });
}
