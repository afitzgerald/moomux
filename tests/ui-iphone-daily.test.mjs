import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} live row: one tap opens the terminal`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent,
    });
    const { sessions, views } = await installDemoBrowser(page);
    const { id, name } = sessions.find(s => views[s.id].state === "needs-input");
    const attempts = () => page.evaluate(() => calls.filter(c => c.method === "attach")
      .map(c => [c.request.id, c.request.explicit]));
    await page.goto(appUrl);
    await page.getByRole("button", { name: `${name}: needs-input`, exact: true }).tap();
    await page.locator("#terminal").getByText(/Disposable echo pane/).first().waitFor({state:"attached"});
    assert.deepEqual(await attempts(), [[id, true]]);
    if (process.env.IPHONE_ROW_TERMINAL_EVIDENCE) {
      await page.screenshot({ path: process.env.IPHONE_ROW_TERMINAL_EVIDENCE });
    }
  });

  test(`${platform} returns from the terminal to the same list scroll position after a Watch refresh`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent,
    });
    await installDemoBrowser(page);
    await page.goto(appUrl);
    const list = page.locator("#sessions");
    const row = list.getByRole("button", { name: "Compare terminal renderers: needs-input", exact: true });
    await row.waitFor();
    await page.evaluate(async () => {
      window.refreshDemo = sessions => {
        const rows = Array.from({ length: 36 }, (_, index) => ({
          id: `fixture-${index}`, name: `Fixture row ${index + 1}`, project: "Moomux",
        }));
        sessions.unshift(...rows);
        delete window.refreshDemo;
      };
      await window.__TAURI__.core.invoke("refresh_watch");
    });
    await row.evaluate(element => element.scrollIntoView({ block: "center" }));
    const position = await list.evaluate(element => element.scrollTop);
    assert.ok(position > 800);
    await row.tap();
    await page.locator("#terminal").waitFor();
    await page.evaluate(async () => {
      // A hidden WKWebView scroller can lose its offset while the list redraws.
      // Force a layout with a short Watch snapshot to reproduce it.
      window.refreshDemo = sessions => { window.fixtureRows = sessions.splice(0, 36); };
      await window.__TAURI__.core.invoke("refresh_watch");
      const list = document.getElementById("sessions");
      const sidebar = list.closest("aside");
      sidebar.style.display = "flex";
      list.getBoundingClientRect();
      sidebar.style.removeProperty("display");
      window.refreshDemo = sessions => { sessions.unshift(...window.fixtureRows); };
      await window.__TAURI__.core.invoke("refresh_watch");
    });
    await page.getByRole("button", { name: "‹ Sessions", exact: true }).tap();
    await list.waitFor();
    assert.equal(await list.evaluate(element => element.scrollTop), position);
    if (process.env.PHONE_LIST_RETURN_EVIDENCE)
      await page.screenshot({ path: process.env.PHONE_LIST_RETURN_EVIDENCE });
  });

  test(`${platform}: inspect a waiting session, answer in its terminal, then confirm park`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent,
    });
    const dir = process.env.IPHONE_DAILY_EVIDENCE;
    if (dir) await mkdir(dir, { recursive: true });
    const shot = async name => { if (dir) await page.screenshot({ path: `${dir}/${name}.png` }); };
    const { sessions, views } = await installDemoBrowser(page);
    const session = sessions.find(s => views[s.id].state === "needs-input" && views[s.id].dirty);
    const { id, name } = session;
    const button = label => page.getByRole("button", { name: label, exact: true });
    const trace = () => page.evaluate(() => window.calls);
    const actions = calls => calls.filter(c => !["take_pairing_links", "switch_computer", "watch", "resize", "sweep_phone_browsers"].includes(c.method));
    await page.goto(appUrl);
    await page.getByRole("searchbox").fill("render");
    await button(`${name}: needs-input`).waitFor();
    // The first populated Watch loads Config, then the cached list theme catalogue.
    // GhosttyConfig belongs to terminal attachment later in the workflow.
    await page.waitForFunction(() => calls.some(c => c.method === "Themes"));
    const startupTrace = await trace();
    assert.deepEqual(startupTrace.filter(c => ["watch", "Config", "Themes"].includes(c.method)).map(c => c.method),
      ["watch", "Config", "Themes"]);
    const startup = actions(startupTrace);
    assert.deepEqual(startup, [{ method: "Config" }, { method: "Themes" }]);
    await openPhoneRowDetails(page, name);
    await button("Actions…").tap();
    await page.locator("#manage-sheet").getByRole("button", { name: "Tags…", exact: true }).tap();
    assert.equal(await page.getByRole("textbox", { name: "Ticket URL", exact: true }).inputValue(), session.ticket);
    await button("Cancel").tap();
    await button("Actions…").tap();
    await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
    await button("Show diff for terminal.toml").tap();
    await shot("changes");
    const table = page.getByRole("region", { name: "Changes in terminal.toml" });
    assert.deepEqual(await table.locator(".diff-columns span").allTextContents(), ["Old", "New", "", "Line"]);
    assert.deepEqual(await table.locator(".diff-number,.diff-mark,.diff-code").allTextContents(),
      ["1", "", "−", 'renderer = "canvas"', "", "1", "+", 'renderer = "webgl"']);
    assert.equal(await page.locator(".diff-lines").count(), 1, "only the selected patch is mounted");
    await button("terminal.toml").tap();
    await page.getByRole("dialog", { name: "terminal.toml" }).waitFor();
    assert.equal(await page.locator("#file-content").textContent(), 'renderer = "webgl"\n');
    await shot("file");
    await button("Back to diff").tap();
    assert.ok(await table.isVisible());
    await button("terminal.toml").waitFor();
    await button("Done").dispatchEvent("click"); // hidden on touch
    assert.equal(await page.locator("#heading").innerText(), name);
    await button("Attach terminal").tap();
    await page.locator(".xterm-helper-textarea").waitFor({ state: "attached" });
    await page.keyboard.type("yes");
    await page.keyboard.press("Enter");
    await button("‹ Sessions").tap();
    await button(`${name}: needs-input`).waitFor();
    assert.equal(await page.getByRole("searchbox").inputValue(), "render");
    await openPhoneRowDetails(page, name);
    await button("Actions…").tap();
    const kill = page.locator("#manage-sheet").getByRole("button", { name: "Kill tmux", exact: true });
    await kill.tap();
    await button("Cancel").tap();
    assert.ok(!(await trace()).some(c => c.method === "KillTmux"));
    await kill.tap();
    await page.getByRole("heading", { name: `Kill tmux for ${name}?` }).waitFor();
    await shot("confirm");
    await page.locator("#confirm-action").tap();
    await button("‹ Sessions").tap();
    await button(`${name}: parked`).waitFor();
    await shot("parked");

    const calls = await trace();
    if (dir) await writeFile(`${dir}/rpc.json`, JSON.stringify(calls, null, 2) + "\n");
    const checks = calls.filter(c => ["WorktreeStatus", "ChangeSummary"].includes(c.method));
    assert.ok(checks.length >= 2 && checks.every(c => c.args.id === id));
    const task = actions(calls).slice(startup.length).filter(c => !checks.includes(c));
    assert.deepEqual(task.map(c => c.method), ["Changes", "Diff", "ReadFile", "attach", "GhosttyConfig", "keys", "keys", "keys", "keys", "detach", "KillTmux"]);
    const [probe, diff, file, attach] = task;
    assert.deepEqual(probe.args, { id, request: { kind: "working" } });
    assert.deepEqual(diff.args, { id });
    assert.deepEqual(file.args, { id, path: `${session.worktree_path}/terminal.toml` });
    assert.equal(attach.request.id, id);
    assert.equal(attach.request.explicit, true, "the Attach terminal button authorizes ordinary Attach");
    const keys = task.filter(c => c.method === "keys");
    assert.deepEqual(keys.flatMap(c => c.data), [...Buffer.from("yes\r")]);
    assert.ok([...keys, task.at(-2)].every(c => c.instance === attach.request.instance));
    assert.deepEqual(task.at(-1).args, { id });
  });

  test(`${platform} list keeps the visible rows in place when a Watch update removes rows above them`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent,
    });
    await installDemoBrowser(page);
    await page.goto(appUrl);
    // WebKit has no scroll anchoring; turn Chromium's off to match it.
    await page.addStyleTag({ content: "#sessions { overflow-anchor: none }" });
    const list = page.locator("#sessions");
    await list.getByRole("button").first().waitFor();
    const refresh = edit => page.evaluate(async edit => {
      window.refreshDemo = new Function("sessions", edit);
      await window.__TAURI__.core.invoke("refresh_watch");
      delete window.refreshDemo;
    }, edit);
    await refresh(`sessions.unshift(...Array.from({ length: 36 }, (_, i) =>
      ({ id: "fixture-" + i, name: "Fixture row " + (i + 1), project: "Moomux" })));`);
    // A row mid-list, so the scroller is not clamped at its end.
    const row = list.getByRole("button", { name: /^Fixture row 20:/ });
    await row.evaluate(element => element.scrollIntoView({ block: "center" }));
    const top = () => row.evaluate(element => Math.round(element.getBoundingClientRect().top));
    const before = await top();
    await refresh("sessions.splice(0, 3);");
    assert.ok(Math.abs(await top() - before) <= 1);
  });
}
