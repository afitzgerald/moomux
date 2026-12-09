import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// The Mac's sort, theme, agent and session-detail fields, on both phone clients.
const android = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36";
const shots = process.env.PHONE_PARITY_DIR;

for (const [name, userAgent] of [["iPhone", "iPhone"], ["Android", android]]) {
  test(`${name} sets sort and theme, edits the agent, and shows and copies session details`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
    await page.addInitScript(() => {
      localStorage.setItem("host", "parity.test");
      window.writes = []; window.copied = [];
      window.moomuxAndroidClipboard = { postMessage: text => copied.push(text) };
      const cfg = { projects: { Demo: {} }, theme: "default" };
      const sessions = [{ id: "a", name: "Alpha", project: "Demo", agent: "claude", dangerous: true, branch: "feature",
        worktree_path: "/work/demo/alpha", tmux_session: "demo-alpha", created_at: "2026-01-02T03:04:05Z", last_opened: "2026-01-03T03:04:05Z" }];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          window.publish = () => args.snapshots.onmessage(structuredClone({ sessions, views: { a: { state: "parked" } } }));
          publish();
          return new Promise(() => {});
        }
        if (cmd === "take_pairing_links") return [];
        if (cmd !== "session_action") return;
        const { method, args: input } = args.action;
        if (method === "Config") return { cfg: structuredClone(cfg) };
        if (method === "Themes") return { themes: [{ name: "default" }, { name: "dusk" }] };
        if (method === "AgentOptions") return { agents: [{ name: "claude" }, { name: "opencode" }] };
        if (!method.startsWith("Set")) return {};
        writes.push([method, input]);
        if (method === "SetSortRecentFirst") cfg.sort_recent_first = input.on;
        if (method === "SetTheme") cfg.theme = input.theme;
        if (method === "SetSessionAgent") Object.assign(sessions[0], { agent: input.agent, dangerous: input.dangerous });
        return {};
      } } };
    });
    await page.goto(appUrl);

    // Settings: sort and theme go to the core and read back.
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
    const sheet = page.locator("#phone-settings");
    const sort = sheet.getByLabel("Sort Sessions by Last Opened");
    const theme = sheet.getByLabel("Theme", { exact: true });
    await page.waitForFunction(() => document.querySelector("#phone-core-theme option[value=dusk]") && !document.querySelector("#phone-sort-recent").disabled);
    if (shots) await page.screenshot({ path: `${shots}/${name.toLowerCase()}-settings.png` });
    await sort.check();
    await page.waitForFunction(() => !document.querySelector("#phone-sort-recent").disabled);
    await theme.selectOption("dusk");
    await page.waitForFunction(() => !document.querySelector("#core-theme").disabled);
    assert.ok(await sort.isChecked());
    assert.equal(await theme.inputValue(), "dusk");
    assert.deepEqual(await page.evaluate(() => writes), [
      ["SetSortRecentFirst", { on: true }], ["SetTheme", { theme: "dusk", appearance: "" }]]);
    await sheet.getByRole("button", { name: "Done" }).click();

    // Details: the Mac inspector's fields, and Copy Path.
    await page.getByRole("button", { name: "Alpha: parked", exact: true }).tap();
    const text = await page.locator("#description").innerText();
    for (const re of [/Worktree\s+\/work\/demo\/alpha/, /tmux\s+demo-alpha\s+\(not running\)/, /Created\s+\S/, /Last opened\s+\S/]) {
      assert.match(text, re);
    }
    // Android copies through its bridge. The iPhone's browser path needs no bridge to assert here.
    if (name === "Android") {
      await page.getByRole("button", { name: "Copy Path", exact: true }).click();
      assert.deepEqual(await page.evaluate(() => copied), ["/work/demo/alpha"]);
    } else {
      await page.evaluate(() => { navigator.clipboard.writeText = text => { copied.push(text); return Promise.resolve(); }; });
      await page.getByRole("button", { name: "Copy Path", exact: true }).click();
      await page.waitForFunction(() => copied.length === 1);
      assert.deepEqual(await page.evaluate(() => copied), ["/work/demo/alpha"]);
    }
    if (shots) {
      await page.evaluate(() => document.querySelectorAll("*").forEach(el => { el.scrollTop = 0; }));
      await page.screenshot({ path: `${shots}/${name.toLowerCase()}-details.png` });
    }

    // Edit: the agent and the permission flag, as on the Mac.
    await page.getByRole("button", { name: "Edit Session…", exact: true }).click();
    const form = page.locator("#apple-session-fields");
    await page.waitForFunction(() => document.querySelector("#session-agent option[value=opencode]"));
    assert.ok(await form.getByLabel("Skip permission prompts").isChecked());
    if (shots) await page.screenshot({ path: `${shots}/${name.toLowerCase()}-edit.png` });
    await form.getByLabel("Agent", { exact: true }).selectOption("opencode");
    assert.ok(await form.getByLabel("Skip permission prompts").isDisabled());
    await page.locator("#save-session-edit").click();
    await form.waitFor({ state: "hidden" });
    assert.deepEqual((await page.evaluate(() => writes)).at(-1), ["SetSessionAgent", { id: "a", agent: "opencode", dangerous: false }]);
  });
}
