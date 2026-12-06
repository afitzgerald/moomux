import assert from "node:assert/strict";
import test from "node:test";
import { mkdir } from "node:fs/promises";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

const android = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36";
// Set to a folder to save screenshots of the project list and edit form.
const shots = process.env.PHONE_PROJECTS_EVIDENCE;

for (const [name, userAgent] of [["iPhone", "iPhone"], ["Android", android]]) {
  test(`${name} Settings edits existing projects but cannot add or remove them`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
    await page.addInitScript(() => {
      localStorage.setItem("host", "studio.test");
      window.moomuxAndroidClipboard = { postMessage() {} };
      window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage?.({ data: "[]" })); } };
      window.moomuxAndroidTerminalPreview = { postMessage() {} };
      const projects = { Alpha: { repo: "/work/alpha", emoji: "🅰️" }, Beta: { repo: "/work/beta", dangerous: true } };
      const order = ["Alpha", "Beta"];
      window.writes = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "watch") {
          args.snapshots.onmessage({ sessions: [], views: {} });
          return new Promise(() => {});
        }
        if (command !== "session_action") return [];
        const { method, args: input } = args.action;
        if (method === "Config") return { cfg: structuredClone({ projects, order }) };
        if (method === "AgentOptions") return { agents: [] };
        // An older core keeps the name locked; tests/ui-project-scripts.test.mjs covers renaming.
        if (method === "ListUserscripts") throw Error('unknown method "ListUserscripts"');
        if (method === "UpdateProject") { writes.push([method, input]); projects[input.name] = input.proj; }
        if (method === "MoveProject") {
          writes.push([method, input]);
          const at = order.indexOf(input.name);
          [order[at], order[at + input.delta]] = [order[at + input.delta], order[at]];
        }
        return {};
      } } };
    });
    await page.goto(appUrl);
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
    const sheet = page.locator("#phone-settings");
    await sheet.getByRole("button", { name: "Projects", exact: true }).click();
    const list = sheet.locator("#settings-project");
    await list.getByRole("radio", { name: "Beta" }).waitFor();
    for (const label of ["Add project…", "Remove project…"]) assert.ok(await sheet.getByRole("button", { name: label }).isHidden());
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}-list.png` }); }

    await list.getByRole("radio", { name: "Alpha" }).check({ force: true });
    await sheet.getByRole("button", { name: "Edit project…" }).click();
    const form = page.locator("#project-sheet");
    assert.ok(await form.getByLabel("Project name").isDisabled());
    assert.ok(await form.getByRole("button", { name: "Remove project" }).isHidden());
    await form.getByText("More options").click();
    await form.getByLabel("Project emoji").fill("🚀");
    await form.getByLabel("Skip permission prompts").check();
    if (shots) await page.screenshot({ path: `${shots}/${name}-edit.png` });
    await form.getByRole("button", { name: "Save" }).click();
    await page.locator("#project-status").getByText("Alpha: saved.").waitFor();
    assert.deepEqual(await page.evaluate(() => writes), [["UpdateProject", { name: "Alpha",
      proj: { repo: "/work/alpha", emoji: "🚀", dangerous: true, no_worktree: false } }]]);

    // The new emoji comes back from the core, and the order control moves a project.
    assert.ok(await list.getByText("🚀").isVisible());
    await list.getByRole("radio", { name: "Alpha" }).check({ force: true });
    await sheet.getByRole("button", { name: "Move project down" }).click();
    await page.waitForFunction(() => writes.length === 2);
    assert.deepEqual((await page.evaluate(() => writes))[1], ["MoveProject", { name: "Alpha", delta: 1 }]);
    await list.getByRole("radio").nth(1).and(list.getByRole("radio", { name: "Alpha" })).waitFor();
  });
}
