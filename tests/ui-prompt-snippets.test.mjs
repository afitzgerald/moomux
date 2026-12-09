import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";
import { agentLabel } from "../ui/labels.js";
const modelLabel = id => id === "default" ? "Default" : id;

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => browser?.close());

for (const userAgent of ["Macintosh", "iPhone", "Android"]) test(`${userAgent}: prompt snippets edit the draft, never the attached terminal`, async t => {
  const desktop = userAgent === "Macintosh";
  const page = await browser.newPage({ userAgent, hasTouch: !desktop, isMobile: !desktop,
    viewport: desktop ? { width: 1120, height: 790 } : { width: 393, height: 852 } });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    window.violations = [];
    window.addEventListener("securitypolicyviolation", event => {
      violations.push([event.violatedDirective, event.blockedURI]);
    });
  });
  await installDemoBrowser(page, {desktop, agents: [
    {name:"claude", models:["default","sonnet"], thinking:["default","high"]},
    {name:"codex", models:["default","gpt"], thinking:["default","high"]}, {name:"opencode"}, {name:"antigravity"},
  ]});
  await gotoStoredApp(page, { csp: true });
  const terminalList = '[{"id":"terminal","text":"terminal only","submit":true}]';
  await page.evaluate(list => localStorage.setItem("snippets", list), terminalList);
  await page.locator("#sessions .row[data-session-id]").first().click();
  await page.waitForFunction(() => calls.some(call => call.method === "attach"));
  async function openCreate() {
    if (!desktop) await page.getByRole("button", {name:"More",exact:true}).click();
    await page.locator(desktop ? "#new" : "#pane-new").click();
  }
  await openCreate();
  const form = page.locator("#create-form");
  const button = (parent, name) => parent.getByRole("button", {name, exact:true});
  const activate = locator => desktop ? locator.click() : locator.tap();
  const trigger = button(form, "Snippets");
  const menu = form.getByRole("menu", { name: "Prompt snippets" });
  const choice = name => menu.getByRole("menuitem", { name, exact: true });
  const editor = page.getByRole("dialog", {name:"Snippets", exact:true});
  const openMenu = () => activate(trigger);
  const edit = async () => { await openMenu(); await activate(choice("Edit Snippets…")); };
  const prompt = form.getByLabel("First prompt", {exact:true});
  async function pick(agent, model = "default") {
    // Agents without models are one option whose value is the raw name.
    if (!desktop) return form.locator("select[name=Agent]").selectOption(
      model === "default" || model === agent ? agent : { label: model });
    await form.getByRole("button", { name: "Agent and model" }).click();
    await form.getByRole("menu").getByRole("group", { name: agentLabel(agent), exact: true })
      .getByRole("menuitemradio", { name: model === agent ? agentLabel(agent) : modelLabel(model), exact: true }).click();
  }
  await form.getByLabel("Project", {exact:true}).selectOption("Moomux");
  await openMenu();
  await choice("Edit Snippets…").waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), ["Edit Snippets…"]);
  await activate(choice("Edit Snippets…"));
  if (desktop && process.env.PROMPT_SNIPPET_SHOTS) {
    await page.emulateMedia({ colorScheme: "dark" });
    await editor.screenshot({ path: `${process.env.PROMPT_SNIPPET_SHOTS}/mac-snippets-empty.png` });
  }
  if (desktop) assert.equal(await editor.evaluate(el => el === document.activeElement), true);
  assert.ok(await button(editor, "Send Return").isHidden());
  assert.ok(await button(editor, "Restore Defaults").isVisible());
  const input = editor.getByRole("textbox", {name:"Text"});
  const prefix = button(editor, "Use agent’s skill prefix");
  await button(editor, "Add Snippet").click();
  await input.last().pressSequentially("/tag the release");
  assert.equal(await prefix.last().getAttribute("aria-pressed"), "true");
  await button(editor, "Add Snippet").click();
  await input.last().fill("/review  changes ");
  await prefix.last().click();
  if (desktop) await input.last().hover();
  await button(editor, "Move up").last().click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.promptSnippets));
  assert.deepEqual(saved.map(s => s.text), ["/review  changes ", "/tag the release"]);
  assert.equal(saved[0].skill, true);
  await button(editor, "Done").click();
  await prompt.fill("Check the release");
  for (const [agent, title] of [["codex", "$review"], ["opencode", "@review"], ["antigravity", "/review"], ["claude", "/review"]]) {
    await pick(agent, agent === "codex" ? "gpt" : agent === "antigravity" ? "antigravity" : "default");
    await openMenu();
    const item = choice(`${title} changes`);
    await item.waitFor();
    const itemLabel = await item.locator("[data-slot=itemLabel]").boundingBox();
    assert.ok(itemLabel.width > 20 && itemLabel.height > 10, "The label is visible on the menu row");
    if (agent === "codex") {
      // Capture a populated sheet/menu in both schemes. Each target is a
      // separate button inside the single pill, without firing Attach.
      const attach = await button(form, "Attach").boundingBox(), bolt = await trigger.boundingBox();
      assert.ok(Math.abs(bolt.y - attach.y) <= 2 && Math.abs(bolt.x - attach.x - attach.width) <= 1);
      if (!desktop) assert.ok(bolt.width >= 44 && bolt.height >= 44);
      if (process.env.PROMPT_SNIPPET_SHOTS) {
        for (const colorScheme of ["light","dark"]) {
          await page.emulateMedia({colorScheme});
          await page.screenshot({path:`${process.env.PROMPT_SNIPPET_SHOTS}/${userAgent.toLowerCase()}-${colorScheme}.png`});
        }
      }
      await activate(item);
      assert.equal(await prompt.inputValue(), "Check the release $review  changes  ");
    } else {
      if (userAgent === "Android" && agent === "opencode") {
        assert.equal(await page.evaluate(() => window.moomuxAndroidBack()), true);
      } else {
        await page.keyboard.press("Escape");
      }
      await menu.waitFor({ state: "hidden" });
      assert.ok(await trigger.evaluate(el => document.activeElement === el));
    }
    assert.ok(await form.isVisible());
  }
  await edit();
  if (process.env.PROMPT_SNIPPET_SHOTS) await page.screenshot({
    path:`${process.env.PROMPT_SNIPPET_SHOTS}/${userAgent.toLowerCase()}-editor.png`,
  });
  await prefix.last().click();
  await button(editor, "Done").click();
  await pick("codex");
  await openMenu();
  await activate(choice("/tag the release"));
  const draft = "Check the release $review  changes  /tag the release ";
  assert.equal(await prompt.inputValue(), draft);
  for (const property of ["readOnly", "disabled"]) {
    await prompt.evaluate((el, property) => { el[property] = true; }, property);
    await openMenu();
    await choice("/tag the release").waitFor();
    assert.ok(await choice("/tag the release").isDisabled());
    assert.ok(await choice("Edit Snippets…").isEnabled());
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await prompt.evaluate((el, property) => { el[property] = false; }, property);
  }
  await trigger.focus();
  await trigger.press("Enter");
  await page.waitForFunction(() => document.activeElement?.matches("#prompt-snippet-menu [role=menuitem]") &&
    document.activeElement.textContent.trim() === "$review  changes");
  // The shared menu sets initial focus while it mounts. Send navigation
  // after the open popover has painted.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.activeElement?.textContent.trim() === "/tag the release");
  await page.keyboard.press("Tab");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await form.evaluate(el => el.contains(document.activeElement)));
  await openMenu();
  await activate(prompt);
  await menu.waitFor({ state: "hidden" });
  assert.ok(await prompt.evaluate(el => document.activeElement === el));

  await edit();
  await button(editor, "Delete snippet").last().click();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.promptSnippets));
  assert.deepEqual((await stored()).map(s => s.text), ["/review  changes "]);
  const restore = button(editor, "Restore Defaults");
  const confirm = page.getByRole("dialog", { name: "Restore Defaults", exact: true });
  const cancel = button(confirm, "Cancel");
  await activate(restore);
  await cancel.waitFor();
  assert.ok(await cancel.evaluate(el => document.activeElement === el));
  if (process.env.PROMPT_SNIPPET_SHOTS) await page.screenshot({
    path:`${process.env.PROMPT_SNIPPET_SHOTS}/${userAgent.toLowerCase()}-prompt-restore.png`,
  });
  await activate(cancel);
  await confirm.waitFor({ state: "hidden" });
  assert.ok(await restore.evaluate(el => document.activeElement === el));
  assert.deepEqual((await stored()).map(s => s.text), ["/review  changes "]);
  await activate(restore);
  await cancel.waitFor();
  if (userAgent === "Android") {
    assert.equal(await page.evaluate(() => window.moomuxAndroidBack()), true);
  } else {
    await page.keyboard.press("Escape");
  }
  await confirm.waitFor({ state: "hidden" });
  assert.ok(await editor.isVisible());
  assert.equal((await stored()).length, 1);
  await activate(restore);
  await activate(button(confirm, "Restore Defaults"));
  await confirm.waitFor({ state: "hidden" });
  assert.ok(await restore.evaluate(el => document.activeElement === el));
  assert.equal(await input.count(), 0);
  await button(editor, "Done").click();
  assert.ok(await trigger.evaluate(el => document.activeElement === el));
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.promptSnippets)), []);
  if (desktop) {
    // Older lists can contain duplicate persisted IDs. Moving one row must
    // keep its own text and focus, including when the original arrow disables.
    await page.evaluate(() => localStorage.setItem("promptSnippets", JSON.stringify([
      { id: "repeated", text: "first", submit: true },
      { id: "repeated", text: "second", submit: true },
    ])));
    await edit();
    const down = button(editor, "Move down");
    await down.first().focus();
    await down.first().press("Enter");
    assert.ok(await button(editor, "Move up").last().evaluate(el => document.activeElement === el));
    await input.first().fill("second revised ");
    await input.first().press("Enter");
    await editor.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate(el => document.activeElement === el));
    assert.deepEqual((await stored()).map(s => s.text), ["second revised ", "first"]);
    await edit();
    await input.first().press("Escape");
    await editor.waitFor({ state: "hidden" });
    assert.ok(await trigger.evaluate(el => document.activeElement === el));
  }
  await button(form, "Cancel").click();
  await openCreate();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(await page.evaluate(() => localStorage.snippets), terminalList);
  assert.deepEqual(await page.evaluate(() => calls.filter(c => ["keys","CreateSession","SaveFile"].includes(c.method))), []);
  assert.deepEqual(await page.evaluate(() => violations), []);
  assert.deepEqual(errors, []);
});
