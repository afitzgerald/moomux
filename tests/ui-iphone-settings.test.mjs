import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, dismissRefusal, phoneUserAgents } from "./ui-browser.mjs";

import { installDemoBrowser } from "./ui-demo-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} Settings writes host defaults and model visibility, reads back refusals, and keeps device settings offline`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, colorScheme: process.env.MOOMUX_SETTINGS_SCHEME, viewport: { width: 390, height: 844 } });
    await page.addInitScript(() => {
      localStorage.setItem("host", "studio.test");
      const cfg = { projects: { Demo: {} }, excluded_agents: [], excluded_models: { opencode: ["old/model"] } };
      window.writes = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "watch") {
          window.publish = args.snapshots.onmessage;
          publish({ sessions: [], views: {} });
          return new Promise(() => {});
        }
        if (command === "take_pairing_links") return [];
        if (command !== "session_action") return;
        const { method, args: input } = args.action;
        if (method === "Config") return { cfg: structuredClone(cfg) };
        if (method === "AgentOptions") return { agents: [
          { name: "claude", models: ["default", "sonnet"], model_names: { sonnet: "Sonnet" } }, { name: "opencode" },
        ] };
        if (method === "OpenCodeModelCatalog") throw Error("unknown method");
        if (!method.startsWith("Set")) return {};
        writes.push([method, input]);
        if (window.refuse) throw Error("change refused");
        if (method === "SetAutoSubmitDefault") cfg.auto_submit_default = input.on;
        if (method === "SetTerminalPane") cfg.no_terminal_pane = !input.on;
        if (method === "SetAgentExcluded") cfg.excluded_agents = input.on ? [input.agent] : [];
        if (method === "SetModelExcluded") cfg.excluded_models[input.agent] = input.on ? [input.model] : [];
        return {};
      } } };
    });
    await gotoStoredApp(page);
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
    const sheet = page.locator("#phone-settings");
    assert.equal(await sheet.getByRole("switch", { name: "Use Ghostty" }).count(), 0);
    const send = sheet.getByLabel("Send First Prompt by Default");
    const terminal = sheet.getByLabel("Include a Terminal Pane");
    const local = sheet.getByLabel("Open New Sessions");
    const screenshot = process.env.PHONE_SETTINGS_EVIDENCE;
    if (screenshot) {
      await sheet.getByRole("button", { name: "Usage Settings" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${screenshot}/settings-${platform}.png` });
    }
    await send.check();
    await terminal.uncheck();
    await page.evaluate(() => { window.refuse = true; });
    await terminal.click();
    await sheet.getByText(/Couldn’t confirm setting:.*change refused/).waitFor();
    assert.ok(!await terminal.isChecked());
    await page.evaluate(() => { window.refuse = false; });
    await sheet.getByRole("button", { name: "Agents & Models" }).click();
    await sheet.getByLabel("OpenCode", { exact: true }).uncheck();
    await page.waitForFunction(() => document.querySelector("#phone-settings-agents input")?.disabled);
    await sheet.getByRole("button", { name: "Claude" }).click();
    assert.equal(await sheet.getByLabel("default", { exact: true }).count(), 0);
    await sheet.getByLabel("Sonnet").uncheck();
    await sheet.getByRole("button", { name: "Back" }).click();
    const claude = sheet.getByRole("button", { name: "Claude", exact: true });
    await claude.waitFor();
    assert.ok(await claude.evaluate(el => document.activeElement === el));
    await sheet.getByRole("button", { name: "OpenCode" }).click();
    await sheet.getByText("This core is too old to list OpenCode models across projects.").waitFor();
    // Once restored, the unavailable catalog no longer lists this saved exclusion.
    await sheet.getByLabel("old/model").click();
    await sheet.getByLabel("old/model").waitFor({ state: "detached" });
    await sheet.getByRole("button", { name: "Back" }).click();
    await sheet.getByRole("button", { name: "Back" }).click();
    await page.evaluate(() => publish({ sessions: [], views: {}, err: "Disconnected" }));
    await sheet.getByText(/Connect to studio.test to edit shared settings/).waitFor();
    assert.ok(await send.isDisabled());
    await local.uncheck();
    await page.evaluate(() => publish({ sessions: [], views: {} }));
    await page.waitForFunction(() => !document.querySelector("#phone-send-first").disabled);
    assert.ok(await send.isChecked());
    assert.ok(!await local.isChecked());
    assert.deepEqual(await page.evaluate(() => writes), [
      ["SetAutoSubmitDefault", { on: true }], ["SetTerminalPane", { on: false }], ["SetTerminalPane", { on: true }],
      ["SetAgentExcluded", { agent: "opencode", on: true }], ["SetModelExcluded", { agent: "claude", model: "sonnet", on: true }],
      ["SetModelExcluded", { agent: "opencode", model: "old/model", on: false }],
    ]);
  });
}

test("iPhone Transparency picks default, tinted or solid, persists, and applies before the next render", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 390, height: 844 } });
  await installDemoBrowser(page);
  await gotoStoredApp(page);
  const chrome = () => page.evaluate(() => document.documentElement.dataset.chrome ?? null);
  const stored = () => page.evaluate(() => localStorage.getItem("moomux.solidChrome"));
  assert.equal(await chrome(), null);
  await page.locator("#phone-settings").evaluate(d => d.showModal());
  const level = page.getByRole("combobox", { name: "Transparency" });
  assert.equal(await level.inputValue(), "default");
  await level.selectOption("tinted");
  assert.equal(await chrome(), "tinted");
  assert.equal(await stored(), "tinted");
  await level.selectOption("solid");
  assert.equal(await chrome(), "solid");
  assert.equal(await stored(), "1");
  await page.reload();
  assert.equal(await chrome(), "solid");
  await page.locator("#phone-settings").evaluate(d => d.showModal());
  assert.equal(await level.inputValue(), "solid");
  await level.selectOption("default");
  assert.equal(await chrome(), null);
  assert.equal(await stored(), "0");
});

test("Mac Transparency select sets data-chrome and keeps the shared storage value", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1000, height: 700 } });
  await installDemoBrowser(page, { desktop: true });
  await page.addInitScript(() => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem("moomux.solidChrome", "true"); } });
  await gotoStoredApp(page);
  const chrome = () => page.evaluate(() => document.documentElement.dataset.chrome ?? null);
  assert.equal(await page.evaluate(() => localStorage.getItem("moomux.solidChrome")), "1", "legacy value migrates");
  await page.locator("#settings-sheet").evaluate(d => d.showModal());
  await page.getByRole("button", { name: "Appearance" }).click();
  const level = page.locator("#mac-chrome-level");
  assert.equal(await level.inputValue(), "solid");
  await level.selectOption("default");
  assert.equal(await chrome(), null);
  assert.equal(await page.evaluate(() => localStorage.getItem("moomux.solidChrome")), "0");
  await level.selectOption("tinted");
  assert.equal(await chrome(), "tinted");
});

for (const [platform, userAgent, desktop, expected] of [
  ["Ubuntu", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15", true, "solid"],
  ["Android", "Mozilla/5.0 (Linux; Android 15; Pixel 9)", false, null],
  ["Mac", "Macintosh", true, null],
]) test(`${platform} starts ${expected ?? "glass"} with nothing saved, before first paint, and a saved default wins`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1000, height: 700 } });
  await installDemoBrowser(page, { desktop });
  await page.addInitScript(() => {
    // The boot script in <head> sets it before the app's modules run.
    document.addEventListener("DOMContentLoaded", () => { window.bootChrome = document.documentElement.dataset.chrome ?? null; }, { once: true });
  });
  await gotoStoredApp(page);
  assert.equal(await page.evaluate(() => window.bootChrome), expected);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.chrome ?? null), expected);
  await page.evaluate(() => localStorage.setItem("moomux.solidChrome", "0"));
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.chrome ?? null), null);
});
