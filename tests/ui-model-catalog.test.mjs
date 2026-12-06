import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

// One OpenCode model list on every platform (ui/model-catalog.js): newest first, hidden models
// kept, the same note for a partial catalog and for a core too old to list one.
const platforms = [["Mac", "Macintosh"], ...phoneUserAgents];

for (const [platform, userAgent] of platforms) {
  test(`${platform} lists OpenCode models newest first with the shared catalog notes`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const mac = platform === "Mac";
    const page = await browser.newPage({ userAgent, viewport: mac ? { width: 1024, height: 768 } : { width: 390, height: 844 } });
    await page.addInitScript(mac => {
      if (mac) window.moomuxDesktop = true;
      localStorage.setItem("host", "studio.test");
      localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
      const cfg = { projects: { Demo: {} }, excluded_agents: [], excluded_models: { opencode: ["retired/model"] } };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "watch") {
          args.snapshots.onmessage({ sessions: [], views: {} });
          return new Promise(() => {});
        }
        if (command === "take_pairing_links" || command === "list_font_families") return [];
        if (command !== "session_action") return;
        const { method } = args.action;
        if (method === "Config") return { cfg: structuredClone(cfg) };
        if (method === "AgentOptions") return { agents: [{ name: "claude" }, { name: "opencode" }] };
        if (method === "OpenCodeModelCatalog") {
          if (window.oldCore) throw Error("unknown method");
          return { opencode_catalog: { status: "partial", models: ["v6.2", "v6.10", "v10.1"] } };
        }
        return {};
      } } };
    }, mac);
    await gotoStoredApp(page);
    let list, labels, open, close;
    if (mac) {
      await page.locator("#mac-workspace-options").click();
      await page.getByRole("button", { name: "Settings…" }).click();
      await page.getByRole("button", { name: "General", exact: true }).click();
      list = page.getByRole("dialog", { name: "Hidden models", exact: true });
      open = () => page.getByRole("button", { name: "Choose…" }).click();
      labels = list.locator("label");
      close = () => list.getByRole("button", { name: "Done" }).click();
    } else {
      await page.getByRole("button", { name: "List options" }).click();
      await page.getByRole("button", { name: "Settings…", exact: true }).click();
      list = page.locator("#phone-settings");
      await list.getByRole("button", { name: "Agents & Models" }).click();
      open = () => list.getByRole("button", { name: "OpenCode", exact: true }).click();
      labels = page.locator("#phone-settings-agents label");
      close = () => list.getByRole("button", { name: "Back" }).click();
    }
    await open();
    await list.getByText("OpenCode model discovery could not read every project.").waitFor();
    assert.deepEqual(await labels.allTextContents(), ["v10.1", "v6.10", "v6.2", "retired/model"]);
    await close();
    await page.evaluate(() => { window.oldCore = true; });
    await open();
    await list.getByText("This core is too old to list OpenCode models across projects.").waitFor();
    assert.deepEqual(await labels.allTextContents(), ["retired/model"]);
  });
}
