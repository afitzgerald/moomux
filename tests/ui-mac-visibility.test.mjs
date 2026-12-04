import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("Mac General edits shared visibility with authoritative readback and offline fallback", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1024, height: 768 } });
  const { sessions, views } = demoBrowserFixture({ desktop: true });
  await page.addInitScript(({ sessions, views }) => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "studio.test");
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    const cfg = { projects: { Moomux: {}, MergeRight: {} }, excluded_agents: ["codex"],
      excluded_models: { opencode: ["default", "retired/model"], claude: ["opus", "unknown"] } };
    window.writes = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        window.publish = err => args.snapshots.onmessage({ sessions: err ? [] : sessions, views, err });
        publish();
        return new Promise(() => {});
      }
      if (command === "take_pairing_links" || command === "list_font_families") return [];
      if (command !== "session_action") return;
      const { method, args: input } = args.action;
      if (method === "Config") return { cfg: structuredClone(cfg) };
      if (method === "AgentOptions") return { agents: [
        { name: "claude", models: ["default", "sonnet", "opus"], model_names: { sonnet: "Sonnet", opus: "Opus" } },
        { name: "codex", models: ["default", "gpt-5"] }, { name: "opencode" },
      ] };
      if (method === "OpenCodeModelCatalog") {
        if (window.oldCore) throw Error("unknown method");
        return { opencode_catalog: { status: "partial", models: ["v6.2", "v6.10"] } };
      }
      if (!method.startsWith("Set")) return {};
      writes.push([method, input]);
      if (window.refuse) throw Error("change refused");
      const list = method === "SetAgentExcluded" ? cfg.excluded_agents : cfg.excluded_models[input.agent];
      const value = input.model || input.agent;
      if (input.on) list.push(value);
      else list.splice(list.indexOf(value), 1);
      if (window.lostReply) throw Error("reply lost");
      return {};
    } } };
  }, { sessions, views });
  await gotoStoredApp(page);
  await page.locator("#mac-workspace-options").click();
  await page.getByRole("button", { name: "Settings…" }).click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await page.getByText("Hidden Agents", { exact: true }).click();
  const agent = page.getByLabel("codex", { exact: true });
  await agent.check();
  const count = page.locator("#hidden-model-count");
  assert.equal(await count.innerText(), "2");
  const choose = page.getByRole("button", { name: "Choose…" });
  const sheet = page.getByRole("dialog", { name: "Hidden models", exact: true });
  async function capture(view) {
    if (!process.env.MAC_VISIBILITY_EVIDENCE) return;
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: `${process.env.MAC_VISIBILITY_EVIDENCE}/${view}-${colorScheme}.png` });
    }
  }
  await page.locator("#core-session-settings").evaluate(el => el.parentElement.scrollIntoView({ block: "start" }));
  await capture("sessions");
  await choose.click();
  await sheet.getByText("OpenCode model discovery could not read every project.").waitFor();
  assert.deepEqual(await sheet.locator("label").allTextContents(),
    ["Sonnet", "Opus", "gpt-5", "v6.10", "v6.2", "retired/model"]);
  await capture("models");
  const opus = sheet.getByLabel("Opus");
  await page.evaluate(() => { window.refuse = true; });
  await opus.click();
  await sheet.getByText(/Could not confirm.*refused/).waitFor();
  assert.ok(!await opus.isChecked());
  await page.evaluate(() => { window.refuse = false; window.lostReply = true; });
  await opus.click();
  await sheet.getByText(/Could not confirm.*reply lost/).waitFor();
  assert.ok(await opus.isChecked());
  await sheet.getByRole("button", { name: "Done" }).click();
  assert.equal(await count.innerText(), "1");
  await page.evaluate(() => { window.oldCore = true; window.lostReply = false; });
  await choose.click();
  await sheet.getByText(/too old to list OpenCode models/).waitFor();
  await sheet.getByLabel("retired/model").click();
  await sheet.getByLabel("retired/model").waitFor({ state: "detached" });
  await page.evaluate(() => publish("offline"));
  await sheet.waitFor({ state: "hidden" });
  assert.ok(await choose.isHidden());
  await page.getByLabel("Open New Sessions").uncheck();
  await page.evaluate(() => publish());
  await choose.waitFor();
  assert.equal(await count.innerText(), "none");
  assert.deepEqual(await page.evaluate(() => writes), [
    ["SetAgentExcluded", { agent: "codex", on: false }],
    ["SetModelExcluded", { agent: "claude", model: "opus", on: false }],
    ["SetModelExcluded", { agent: "claude", model: "opus", on: false }],
    ["SetModelExcluded", { agent: "opencode", model: "retired/model", on: false }],
  ]);
});
