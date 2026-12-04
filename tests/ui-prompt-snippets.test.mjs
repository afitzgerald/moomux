import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";
import { agentLabel } from "../ui/labels.js";
const modelLabel = id => id === "default" ? "Default" : id;

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => browser?.close());

for (const desktop of [true, false]) test(`${desktop ? "Mac" : "iPhone"}: prompt snippets edit the draft, never the attached terminal`, async t => {
  const page = await browser.newPage({ userAgent: desktop ? "Macintosh" : "iPhone", hasTouch: !desktop,
    viewport: desktop ? { width: 1120, height: 790 } : { width: 393, height: 852 } });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  await installDemoBrowser(page, {desktop, agents: [
    {name:"claude", models:["default","sonnet"], thinking:["default","high"]},
    {name:"codex", models:["default","gpt"], thinking:["default","high"]}, {name:"opencode"}, {name:"antigravity"},
  ]});
  await gotoStoredApp(page);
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
  const trigger = button(form, "Snippets");
  const menu = form.getByRole("group", {name:"Prompt snippets"});
  const editor = page.getByRole("dialog", {name:"Snippets", exact:true});
  const edit = async () => { await trigger.click(); await button(menu, "Edit Snippets…").click(); };
  const prompt = form.getByLabel("First prompt", {exact:true});
  const picker = form.getByLabel("Agent and model");
  async function pick(agent, model = "default") {
    // Agents without models are one option whose value is the raw name.
    if (!desktop) return picker.selectOption(model === "default" || model === agent ? agent : { label: model });
    await form.getByRole("button", { name: "Agent and model" }).click();
    await form.getByRole("menu").getByRole("group", { name: agentLabel(agent), exact: true })
      .getByRole("menuitemradio", { name: model === agent ? agentLabel(agent) : modelLabel(model), exact: true }).click();
  }
  await form.getByLabel("Project", {exact:true}).selectOption("Moomux");
  await trigger.click();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["Edit Snippets…"]);
  await button(menu, "Edit Snippets…").click();
  if (desktop && process.env.PROMPT_SNIPPET_SHOTS) {
    await page.emulateMedia({ colorScheme: "dark" });
    await editor.screenshot({ path: `${process.env.PROMPT_SNIPPET_SHOTS}/mac-snippets-empty.png` });
  }
  if (desktop) assert.equal(await editor.evaluate(el => el === document.activeElement), true);
  assert.ok(await button(editor, "Send Return").isHidden());
  assert.ok(await button(editor, "Restore Defaults").isHidden());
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
    await trigger.click();
    const item = button(menu, `${title} changes`);
    assert.ok(await item.isVisible());
    if (agent === "codex") {
      // Capture a populated sheet/menu in both schemes. Each target is a
      // separate button inside the single pill, without firing Attach.
      const attach = await button(form, "Attach").boundingBox(), bolt = await trigger.boundingBox();
      assert.ok(Math.abs(bolt.y - attach.y) <= 2 && Math.abs(bolt.x - attach.x - attach.width) <= 1);
      if (!desktop) assert.ok(bolt.width >= 44 && bolt.height >= 44);
      if (process.env.PROMPT_SNIPPET_SHOTS) {
        for (const colorScheme of ["light","dark"]) {
          await page.emulateMedia({colorScheme});
          await page.screenshot({path:`${process.env.PROMPT_SNIPPET_SHOTS}/${desktop ? "mac" : "phone"}-${colorScheme}.png`});
        }
      }
      await item.click();
      assert.equal(await prompt.inputValue(), "Check the release $review  changes  ");
    } else await page.keyboard.press("Escape");
    assert.ok(await form.isVisible());
  }
  await edit();
  if (process.env.PROMPT_SNIPPET_SHOTS) await page.screenshot({
    path:`${process.env.PROMPT_SNIPPET_SHOTS}/${desktop ? "mac" : "phone"}-editor.png`,
  });
  await prefix.last().click();
  await button(editor, "Done").click();
  await pick("codex");
  await trigger.click();
  await button(menu, "/tag the release").click();
  const draft = "Check the release $review  changes  /tag the release ";
  assert.equal(await prompt.inputValue(), draft);
  await edit();
  await button(editor, "Delete snippet").first().click();
  await button(editor, "Delete snippet").first().click();
  await button(editor, "Done").click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.promptSnippets)), []);
  await button(form, "Cancel").click();
  await openCreate();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(await page.evaluate(() => localStorage.snippets), terminalList);
  assert.deepEqual(await page.evaluate(() => calls.filter(c => ["keys","CreateSession","SaveFile"].includes(c.method))), []);
});
