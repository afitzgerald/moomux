import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser, revealSearch, textStyleSize } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function sessionPage(t, platform, appearance = false) {
  const page = await browser.newPage({ userAgent: platform, viewport: { width: 920, height: 620 } });
  t.after(() => page.close());
  await page.addInitScript(({ desktop, appearance }) => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "fixture.example");
    if (localStorage.getItem("showProjectEmoji") === null) localStorage.setItem("showProjectEmoji", "true");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "take_pairing_links") return [];
      if (appearance && command === "list_font_families") return ["Menlo", "Helvetica Neue"];
      if (appearance && command === "session_action" && args.action.method === "Config") {
        return { cfg: { order: ["Store", "Docs", "Plain"], projects: { Store: { emoji: "🛒" }, Docs: {}, Plain: {} } },
          project_emoji: { Store: "🌵", Docs: "📚" } };
      }
      if (command === "watch") {
        args.snapshots.onmessage({
          sessions: [
            ...["Checkout release", "Fix keyboard focus"].map((name, i) => ({ id: String(i), project: "Store", name })),
            ...(appearance ? ["Docs", "Plain"].map(project => ({ id: project, project, name: project })) : []),
          ],
          views: { 0: { state: "parked" }, 1: { state: "parked" } },
          ...(appearance ? { folder_rows: [
            { kind: "session", id: "0", project: "Store", folder: "Docs" },
            { kind: "session", id: "1", project: "Store", folder: "Docs" },
            { kind: "session", id: "Docs", project: "Docs" },
            { kind: "session", id: "Plain", project: "Plain" },
          ] } : {}),
        });
        return new Promise(() => {});
      }
    } } };
  }, { desktop: platform !== "iPhone", appearance });
  await gotoStoredApp(page);
  await page.getByRole("button", { name: "Checkout release: parked" }).click();
  return page;
}

for (const [name, platform, shortcut] of [
  ["Mac", "Macintosh", "Meta+f"],
  ["Windows", "Windows", "Control+f"],
  ["Ubuntu", "Linux", "Control+f"],
]) {
  test(`${name} Find Session focuses the sidebar and filters as you type`, async t => {
    const page = await sessionPage(t, platform);
    const search = page.getByRole("searchbox");
    await page.keyboard.press(shortcut);
    assert.ok(await search.evaluate(el => el === document.activeElement));
    await page.keyboard.type("keyboard");
    assert.deepEqual(await page.locator("#sessions .name").allTextContents(), ["Fix keyboard focus"]);

    // Find can arrive before the resize notification. In a narrow window it must
    // reveal the filtered list instead of toggling the wide search box closed.
    await page.setViewportSize({ width: 560, height: 620 });
    await page.keyboard.press(shortcut);
    assert.ok(await search.isVisible());
    assert.ok(await search.evaluate(el => el === document.activeElement));
    assert.equal(await search.inputValue(), "keyboard");
    assert.deepEqual(await page.locator("#sessions .name").allTextContents(), ["Fix keyboard focus"]);
  });
}

test("Mac Find Session leaves other shortcuts and modal input alone", async t => {
  const page = await sessionPage(t, "Macintosh");
  const computer = page.locator("#mac-workspace-options");
  await computer.focus();
  for (const key of ["f", "Control+f", "Meta+Shift+f", "Meta+Alt+f", "Meta+Control+f"]) {
    await page.keyboard.press(key);
    assert.ok(await computer.evaluate(el => el === document.activeElement), key);
  }
  await computer.click();
  await page.locator("#computer").click();
  const host = page.locator("#host");
  await host.focus();
  await page.keyboard.press("Meta+f");
  await page.keyboard.type("studio");
  assert.ok(await host.evaluate(el => el === document.activeElement));
  assert.ok((await host.inputValue()).includes("studio"));
});

test("Mac list appearance persists; Command-F filters on the chosen side", async t => {
  const page = await sessionPage(t, "Macintosh", true);
  const settings = page.getByRole("button", { name: "Settings…" });
  const sheet = page.getByRole("dialog", { name: "Settings" });
  const side = sheet.getByRole("radiogroup", { name: "Side" });
  const size = sheet.locator("#list-font-size-value");
  const increase = sheet.getByRole("button", { name: "Increase text size" });
  const decrease = sheet.getByRole("button", { name: "Decrease text size" });
  const font = sheet.getByLabel("Font", { exact: true });
  const emoji = sheet.getByLabel("Show Project Emoji", { exact: true });
  const headings = page.locator("#sessions h2");
  const textOffset = heading => heading.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents((el.querySelector("button") || el).lastChild);
    return range.getBoundingClientRect().left - el.getBoundingClientRect().left;
  });
  const row = page.getByRole("button", { name: "Fix keyboard focus: parked" });
  const sidebar = page.locator("aside");
  const evidence = process.env.MAC_APPEARANCE_EVIDENCE;
  assert.equal((await sidebar.boundingBox()).x, 0);
  assert.deepEqual(await headings.locator(".project-emoji").allTextContents(), ["🛒", "📚"]);
  assert.ok(await textOffset(headings.first()) > await textOffset(headings.last()));
  assert.equal(await headings.last().locator(".project-emoji").count(), 0);
  const search = page.getByRole("searchbox");
  await revealSearch(page);
  await search.focus();
  await page.locator("#mac-workspace-options").click();
  await settings.click();
  await sheet.getByRole("button", {name:"Appearance", exact:true}).click();
  assert.ok(await side.getByRole("radio", { name: "Left" }).isChecked());
  assert.equal(await size.textContent(), "13");
  assert.equal(await font.inputValue(), "");
  assert.ok(await emoji.isChecked());
  await font.selectOption("Menlo");
  await emoji.uncheck();
  for (let point = 13; point > 9; point--) await decrease.click();
  assert.ok(await decrease.isDisabled());
  assert.equal(await row.evaluate(el => getComputedStyle(el).fontSize), "9px");
  for (let point = 9; point < 24; point++) await increase.click();
  assert.ok(await increase.isDisabled());
  await side.getByText("Right", { exact: true }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.waitForFunction(() => document.activeElement === document.getElementById("mac-workspace-options"));
  assert.equal(await textOffset(headings.first()), await textOffset(headings.last()));
  await page.reload();
  assert.ok((await sidebar.boundingBox()).x >= (await page.locator("#detail").boundingBox()).width);
  assert.equal(await row.evaluate(el => getComputedStyle(el).fontSize), "24px");
  assert.match(await row.evaluate(el => getComputedStyle(el).fontFamily), /Menlo/);
  assert.equal(await textOffset(headings.first()), await textOffset(headings.last()));
  assert.equal(await page.locator("#sessions h2").first().evaluate(el => getComputedStyle(el).fontSize), "22px");
  await page.locator("#mac-workspace-options").click();
  await settings.click();
  await sheet.getByRole("button", {name:"Appearance", exact:true}).click();
  assert.ok(await side.getByRole("radio", { name: "Right" }).isChecked());
  assert.equal(await size.textContent(), "24");
  assert.equal(await font.inputValue(), "Menlo");
  assert.equal(await emoji.isChecked(), false);
  await emoji.check();
  if (evidence) await page.screenshot({ path: `${evidence}/settings.png` });
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.keyboard.press("Meta+f");
  assert.ok(await page.getByRole("searchbox").evaluate(el => el === document.activeElement));
  await page.keyboard.type("keyboard");
  assert.deepEqual(await page.locator("#sessions .name").allTextContents(), ["Fix keyboard focus"]);
  assert.equal(await headings.locator(".project-emoji").textContent(), "🛒");
  if (evidence) await page.screenshot({ path: `${evidence}/right.png` });
  assert.ok(await search.evaluate(el => el === document.activeElement), "search remains focused before Settings");
  await page.locator("#mac-workspace-options").click();
  await settings.click();
  await sheet.getByRole("button", {name:"Appearance", exact:true}).click();
  await sheet.waitFor();
  await side.getByText("Left", { exact: true }).click();
  await sheet.getByLabel("Projects in Folders").check();
  await side.getByRole("radio", { name: "Left" }).focus();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement === document.getElementById("mac-workspace-options"));
  assert.equal((await sidebar.boundingBox()).x, 0);
  await search.clear();
  await page.getByLabel("Group by Folder").check();
  assert.equal(await headings.first().textContent(), "Docs"); // Folder with the same name as a project.
  assert.equal(await page.locator("#sessions h3 .project-emoji").textContent(), "🛒");
  assert.deepEqual(await headings.locator(".project-emoji").allTextContents(), ["📚"]);
});

test("iPhone portrait keeps its full-width session list and has no appearance controls", async t => {
  const page = await sessionPage(t, "iPhone");
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole("button", { name: "‹ Sessions" }).click();
  const bounds = await page.locator("aside").boundingBox();
  assert.equal(bounds.x, 0);
  assert.equal(bounds.width, 393);
  assert.ok(await page.locator("#settings").isHidden());
  // Rows use the body text style where the engine has Apple's text styles (WebKit: 17px on iPhone, the macOS
  // size in Playwright's WebKit), otherwise the 17px fallback.
  const rowSize = await page.locator("#sessions .row").first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.equal(rowSize, await textStyleSize(page, "body", 17));
  if (process.env.MAC_APPEARANCE_EVIDENCE) {
    await page.screenshot({ path: `${process.env.MAC_APPEARANCE_EVIDENCE}/iphone.png` });
  }
});

for (const platform of ["Windows", "Linux", "iPhone"]) {
  test(`${platform} leaves Command-F alone`, async t => {
    const page = await sessionPage(t, platform);
    // Desktop moves #computer into a hidden menu; the phone moves #archived. Focus the visible one.
    const target = page.locator(platform === "iPhone" ? "#computer" : "#archived");
    await target.focus();
    await page.keyboard.press("Meta+f");
    assert.ok(await target.evaluate(el => el === document.activeElement));
  });
}
