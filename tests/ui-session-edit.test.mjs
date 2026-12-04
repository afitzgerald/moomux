import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test("Mac Edit and Tags use headline, body and caption type with populated fields", async t => {
  const page = await browser.newPage({userAgent:"Macintosh", viewport:{width:1080, height:820}});
  t.after(() => page.close());
  await installDemoBrowser(page, {desktop:true});
  await page.goto(appUrl);
  const sheet = page.locator("#edit-session-sheet");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({colorScheme});
    for (const tags of [false, true]) {
      await page.locator('.row[data-session-id="0"]').click({button:"right"});
      await page.getByRole("menuitem", {name:tags ? "Tags…" : "Edit Session…", exact:true}).click();
      const fields = sheet.locator("input:not([type=checkbox]):visible, select:visible");
      assert.equal(await fields.count(), 2);
      assert.ok((await fields.evaluateAll(els => els.map(el => el.value))).every(Boolean));
      assert.equal((await sheet.boundingBox()).width, tags ? 360 : 400);
      const parts = await sheet.locator("h2, label:visible, input:not([type=checkbox]):visible, select:visible, #edit-session-help:visible, button").evaluateAll(els =>
        els.map(el => {
          const {fontSize, fontWeight, color} = getComputedStyle(el);
          return {tag:el.localName, size:fontSize, weight:fontWeight, color};
        }));
      const heading = parts.find(part => part.tag === "h2");
      for (const {tag, size, weight, color} of parts) {
        assert.equal(size, tag === "p" ? "11px" : "13px", tag);
        assert.equal(weight, tag === "h2" ? "700" : "400", tag);
        if (tag === "label") assert.equal(color, heading.color);
        if (tag === "p") assert.notEqual(color, heading.color);
      }
      if (process.env.MAC_EDIT_TYPE_DIR) {
        await sheet.screenshot({path:`${process.env.MAC_EDIT_TYPE_DIR}/${tags ? "tags" : "edit"}-${colorScheme}.png`});
      }
      // Escape discards a draft; Return submits unchanged populated values.
      if (tags) await fields.first().fill("discarded");
      await fields.first().press(tags ? "Escape" : "Enter");
      await sheet.waitFor({state:"hidden"});
    }
  }
  assert.equal(await page.evaluate(() => calls.filter(c =>
    ["SetSessionTags", "RenameSession", "SetSessionAgent"].includes(c.method)).length), 0);
});

for (const mac of [true, false]) {
  test(`${mac ? "Mac" : "iPhone"} edits the original Watch row and handles refusals`, async t => {
    const page = await browser.newPage({ userAgent: mac ? "Macintosh" : "iPhone",
      viewport: { width: mac ? 1080 : 393, height: 820 } });
    t.after(() => page.close());
    await page.addInitScript(mac => {
      window.moomuxDesktop = mac;
      localStorage.setItem("host", "edit.test");
      const sessions = ["a", "b"].map(id => ({ id, name: id, project: "Demo", ticket: "T", pr: "P", dangerous: true }));
      const views = { a: { state: "parked" }, b: { state: "parked" } };
      window.writes = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "take_pairing_links") return [];
        if (cmd === "watch") {
          const publish = () => args.snapshots.onmessage(structuredClone({ sessions, views }));
          window.publish = publish;
          window.reorder = () => { sessions.reverse(); publish(); };
          window.remove = () => { sessions.splice(sessions.findIndex(s => s.id === "a"), 1); publish(); };
          publish();
          return new Promise(() => {});
        }
        if (cmd !== "session_action") return;
        const { method, args: fields } = args.action;
        if (method === "Config") return { cfg: { projects: { Demo: {} } } };
        if (method === "AgentOptions") return { agents: ["claude", "opencode"].map(name => ({name})) };
        if (!["RenameSession", "SetSessionAgent", "SetSessionTags"].includes(method)) return {};
        writes.push({ host: args.host, method, ...fields });
        if (window.hold === method) await new Promise(resolve => { window.release = resolve; });
        if (window.refuse === method) throw Error("Fixture refused edit");
        Object.assign(sessions.find(s => s.id === fields.id) || {}, fields);
        window.publish();
        return {};
      } } };
    }, mac);
    await page.goto(appUrl);
    const row = id => page.locator(`[data-session-id="${id}"].row`);
    async function open(tags = false) {
      if (mac) {
        await row("a").click({button:"right"});
        await page.getByRole("menuitem", {name: tags ? "Tags…" : "Edit Session…"}).click();
      } else {
        if (!(await row("a").isVisible())) await page.locator("#back").click();
        await row("a").click();
        await page.locator("#manage").click();
        await page.locator(tags ? "#edit-tags" : "#edit-session").click();
      }
    }
    if (mac) await row("b").click();
    await open();
    const form = page.locator("#apple-session-fields"), save = page.locator("#save-session-edit");
    assert.equal(await form.getByLabel("Name").inputValue(), "a");
    assert.equal(await form.getByLabel("Agent", {exact:true}).isVisible(), mac);
    if (process.env.SESSION_EDIT_DIR) await page.screenshot({path:`${process.env.SESSION_EDIT_DIR}/${mac ? "mac-edit" : "iphone-rename"}.png`});
    await save.click();
    assert.deepEqual(await page.evaluate(() => writes), []);
    await open();
    if (mac) {
      assert.ok(await form.getByLabel("Skip permission prompts").isChecked());
      await form.getByLabel("Agent", {exact:true}).selectOption("opencode");
      assert.ok(await form.getByLabel("Skip permission prompts").isDisabled());
    }
    await page.evaluate(() => { reorder(); window.refuse = "RenameSession"; });
    await form.getByLabel("Name").fill(" renamed ");
    await save.click();
    await form.getByText(/Fixture refused edit/).waitFor();
    const rename = {host:"edit.test", method:"RenameSession", id:"a", name:"renamed"};
    const calls = () => page.evaluate(() => writes);
    assert.deepEqual(await calls(), [rename]);
    await page.evaluate(() => { window.refuse = "SetSessionAgent"; window.hold = "RenameSession"; });
    await save.click();
    await page.evaluate(() => document.querySelector("#apple-session-fields").requestSubmit());
    assert.equal((await calls()).length, 2);
    await page.evaluate(() => { window.hold = ""; release(); });
    const agent = {host:"edit.test", method:"SetSessionAgent", id:"a", agent:"opencode", dangerous:false};
    if (mac) {
      await form.getByText(/Fixture refused edit/).waitFor();
      assert.deepEqual(await calls(), [rename, rename, agent]);
      await page.evaluate(() => { window.refuse = ""; });
      await save.click();
      assert.deepEqual(await calls(), [rename, rename, agent, agent]);
    } else assert.deepEqual(await calls(), [rename, rename]);
    await form.waitFor({state:"hidden"});
    await open(true);
    assert.ok(await form.getByLabel("Name").isHidden());
    await form.getByLabel(mac ? "Ticket" : "Ticket URL", { exact: true }).fill("");
    await form.getByLabel(mac ? "PR" : "PR URL", { exact: true }).fill(" new PR ");
    if (process.env.SESSION_EDIT_DIR) await page.screenshot({path:`${process.env.SESSION_EDIT_DIR}/${mac ? "mac" : "iphone"}-tags.png`});
    await save.click();
    assert.deepEqual((await calls()).at(-1), {host:"edit.test", method:"SetSessionTags", id:"a", ticket:"", pr:"new PR"});
    await open();
    if (mac) {
      await form.getByLabel("Name").fill("In flight");
      await form.getByLabel("Agent", {exact:true}).selectOption("claude");
      await page.evaluate(() => { window.hold = "RenameSession"; });
      await save.click();
    }
    await page.evaluate(() => remove());
    if (mac) {
      await page.evaluate(() => release());
      await form.getByRole("button", {name:"Cancel"}).waitFor();
      assert.equal((await calls()).at(-1).method, "RenameSession");
    }
    assert.ok(await save.isDisabled());
    assert.match(await form.innerText(), /no longer available/);
    const count = (await calls()).length;
    await page.evaluate(() => document.querySelector("#apple-session-fields").requestSubmit());
    assert.equal((await calls()).length, count);
  });
}
