import assert from "node:assert/strict";
import { connect } from "node:net";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Optional integration run against a disposable daemon started by the harness.
function wireAction(socket, action) {
  return new Promise((resolve, reject) => {
    const stream = connect(socket);
    let reply = "";
    stream.setEncoding("utf8");
    stream.on("connect", () => stream.end(JSON.stringify(action) + "\n"));
    stream.on("data", chunk => { reply += chunk; });
    stream.on("error", reject);
    stream.on("end", () => {
      try {
        const response = JSON.parse(reply);
        if (response.err) throw Error(response.err);
        resolve(response.result);
      } catch (error) { reject(error); }
    });
  });
}

test("Mac General writes the selected core, reads back each change, and keeps local settings offline", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1000, height: 950 } });
  const trace = [];
  const readbacks = [];
  const cfg = { projects: {} };
  const fields = {
    SetSortRecentFirst: "sort_recent_first", SetAutoSubmitDefault: "auto_submit_default", SetTerminalPane: "no_terminal_pane",
  };
  const socket = process.env.MOOMUX_DISPOSABLE_SETTINGS_SOCKET;
  let rejectWrite = false;
  await page.exposeFunction("coreAction", async action => {
    trace.push(action);
    if (action.method !== "Config" && rejectWrite) throw Error("write unavailable");
    if (socket) {
      const result = await wireAction(socket, action);
      if (action.method === "Config") {
        readbacks.push(Object.fromEntries(Object.values(fields).map(key => [key, result.cfg[key] ?? false])));
      }
      return result;
    }
    if (action.method === "Config") return { cfg };
    if (action.method === "AgentOptions") return { agents: [{ name: "claude" }] };
    if (action.method === "Themes") return { themes: [] };
    assert.ok(Object.hasOwn(fields, action.method));
    cfg[fields[action.method]] = action.method === "SetTerminalPane" ? !action.args.on : action.args.on;
    return {};
  });
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "disposable.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        window.publish = args.snapshots.onmessage;
        window.publish({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (command === "session_action") return window.coreAction(args.action);
      if (command === "take_pairing_links" || command === "list_font_families") return [];
    } } };
  });
  await gotoStoredApp(page);
  const settings = page.getByRole("button", { name: "Settings…" });
  const sort = page.getByLabel("Sort Sessions by Last Opened");
  const first = page.getByLabel("Send First Prompt by Default");
  const pane = page.getByLabel("Include a Terminal Pane", { exact: true });
  const local = page.getByLabel("Open New Sessions");
  const waitLoaded = () => page.locator("#core-session-settings:not([hidden]):not([disabled])").waitFor();
  await page.locator("#mac-workspace-options").click();
  await settings.click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await waitLoaded();
  const inputs = [sort, first, pane];
  const initial = await Promise.all(inputs.map(el => el.isChecked()));
  const methods = Object.keys(fields);
  const evidence = process.env.MAC_GENERAL_EVIDENCE;
  async function toggle(index, on) {
    const before = trace.length;
    await inputs[index].setChecked(on);
    await waitLoaded();
    assert.equal(await inputs[index].isChecked(), on);
    assert.deepEqual(trace.slice(before), [{ method: methods[index], args: { on } }, { method: "Config" }]);
  }
  for (const [i, value] of initial.entries()) await toggle(i, !value);
  await page.reload();
  await page.locator("#mac-workspace-options").click();
  await settings.click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await waitLoaded();
  assert.deepEqual(await Promise.all(inputs.map(el => el.isChecked())), initial.map(v => !v));
  if (evidence) await page.screenshot({ path: `${evidence}/online.png` });
  rejectWrite = true;
  await sort.click();
  await waitLoaded();
  assert.equal(await sort.isChecked(), !initial[0]);
  assert.match(await page.locator("#core-settings-status").innerText(), /Could not confirm/);
  rejectWrite = false;
  await page.evaluate(() => publish({ err: "Disconnected", sessions: [], views: {} }));
  assert.ok(await sort.isHidden());
  assert.match(await page.locator("#core-settings-status").innerText(), /Not connected/);
  const beforeLocal = trace.length;
  await local.uncheck();
  assert.equal(trace.length, beforeLocal);
  if (evidence) await page.screenshot({ path: `${evidence}/offline.png` });
  await page.evaluate(() => publish({ sessions: [], views: {} }));
  await waitLoaded();
  assert.equal(await local.isChecked(), false);
  for (const [i, value] of initial.entries()) await toggle(i, value);
  if (evidence) await writeFile(`${evidence}/wire.json`, JSON.stringify({ realCore: !!socket, initial, trace, readbacks }, null, 2));
});

test("Mac Appearance selects a served theme, preserves the TUI appearance and hides core choices offline", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const socket = process.env.MOOMUX_DISPOSABLE_SETTINGS_SOCKET;
  const trace = [];
  const cfg = { projects: {}, theme: "unlisted", appearance: "light" };
  let legacy = false;
  async function openSettings() {
    const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 1040 } });
    await page.exposeFunction("coreAction", async action => {
      trace.push(action);
      if (socket) return wireAction(socket, action);
      if (action.method === "Config") return { cfg };
      if (action.method === "AgentOptions") return { agents: [{ name: "claude" }] };
      if (action.method === "Themes") {
        if (legacy) throw Error("Unknown method Themes");
        return { themes: [{ name: "default" }, { name: "gruvbox" }] };
      }
      assert.equal(action.method, "SetTheme");
      Object.assign(cfg, action.args);
      return {};
    });
    await page.addInitScript(() => {
      window.moomuxDesktop = true;
      localStorage.setItem("host", "disposable.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          window.publish = args.snapshots.onmessage;
          window.publish({ sessions: [], views: {} });
          return new Promise(() => {});
        }
        if (method === "session_action") return window.coreAction(args.action);
        if (method === "take_pairing_links" || method === "list_font_families") return [];
      } } };
    });
    await gotoStoredApp(page);
    await page.locator("#mac-workspace-options").click();
    await page.getByRole("button", { name: "Settings…" }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    return page;
  }
  let page = await openSettings();
  const picker = () => page.getByLabel("Theme", { exact: true });
  await picker().locator('option[value="gruvbox"]').waitFor({ state: "attached" });
  const before = socket ? (await wireAction(socket, { method: "Config" })).cfg : { ...cfg };
  const selected = before.theme || "default";
  assert.equal(await picker().inputValue(), selected);
  const next = selected === "gruvbox" ? "default" : "gruvbox";
  await picker().selectOption(next);
  await page.locator("#core-theme-settings:not([disabled])").waitFor();
  assert.deepEqual(trace.filter(a => a.method === "SetTheme"), [
    { method: "SetTheme", args: { theme: next, appearance: before.appearance || "" } },
  ]);
  await page.close();
  page = await openSettings(); // Fresh storage; values still come from the daemon.
  await picker().waitFor();
  assert.equal(await picker().inputValue(), next);
  const evidence = process.env.CORE_APPEARANCE_EVIDENCE;
  if (evidence) {
    await picker().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${evidence}/theme.png` });
  }
  const after = socket ? (await wireAction(socket, { method: "Config" })).cfg : { ...cfg };
  assert.equal(after.theme, next);
  assert.equal(after.appearance, before.appearance);
  await page.evaluate(() => publish({ err: "offline", sessions: [], views: {} }));
  assert.ok(await picker().isHidden());
  assert.match(await page.locator("#core-settings-status").innerText(), /Not connected/);
  const writes = trace.filter(a => a.method === "SetTheme").length;
  await page.getByRole("radiogroup", { name: "Side" }).getByText("Right", { exact: true }).click();
  assert.equal(trace.filter(a => a.method === "SetTheme").length, writes);
  if (evidence) await page.screenshot({ path: `${evidence}/offline.png` });
  legacy = true;
  await page.evaluate(() => publish({ sessions: [], views: {} }));
  await picker().waitFor();
  assert.equal(await picker().inputValue(), next);
  if (!socket) assert.deepEqual(await picker().locator("option").allTextContents(), ["default", next]);
  if (evidence) await writeFile(`${evidence}/wire.json`, JSON.stringify({
    realCore: !!socket, before: { theme: selected, appearance: before.appearance },
    after: { theme: after.theme, appearance: after.appearance }, trace,
  }, null, 2));
});
