import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("Session menu targets the selected Watch row and rejects stale commands", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    localStorage.setItem("diffToolExecutable", "/fixture/diff");
    localStorage.setItem("externalDiffShortcut", "true");
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
    window.requests = [];
    window.rows = ["A", "B", "C"].map(id => ({ id, name: id, project: "demo", worktree_path: `/fixture/${id}` }));
    window.views = Object.fromEntries(rows.map(s => [s.id, { state: "parked" }]));
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.publish = () => args.snapshots.onmessage({ sessions: rows, views });
        window.disconnect = () => args.snapshots.onmessage({ err: "fixture offline" });
        publish();
        return new Promise(() => {});
      }
      if (cmd === "session_action") {
        requests.push(args.action);
        if (args.action.method === "Config") return { cfg: { projects: { demo: {} } } };
        return { ok: true };
      }
      if (cmd === "open_local_diff_tool") requests.push({ method: cmd, args });
      return [];
    } } };
  });
  await page.goto(appUrl);
  const run = (command, revision) => page.evaluate(([cmd, rev]) =>
    moomuxSessionCommand(cmd, rev ?? menu.revision), [command, revision]);
  const last = () => page.evaluate(() => requests.at(-1));
  const actions = () => page.evaluate(() => menu.actions);
  await page.waitForFunction(() => window.menu?.actions?.next === "A");
  assert.equal(await run("previous"), true);
  await page.waitForFunction(() => menu.id === "A" && menu.actions.down);
  assert.equal((await actions()).previous, "C");
  await run("next");
  await page.waitForFunction(() => menu.id === "B");
  assert.equal(await run("kill"), false);
  assert.equal(await run("review"), false);
  await run("down");
  assert.deepEqual(await last(), { method: "ReorderSessions", args: { ids: ["A", "C", "B"] } });
  await page.evaluate(() => { rows.reverse(); publish(); });
  await run("diff");
  assert.deepEqual(await last(), { method: "open_local_diff_tool", args: { id: "B", executable: "/fixture/diff", arguments: [] } });
  await page.locator('.row[data-session-id="A"]').click({button: "right"});
  assert.deepEqual(await page.getByRole("menuitem", {name: /Show Changes|Open in Diff Tool/}).allTextContents(),
    ["Show Changes", "Open in Diff Tool"]);
  if (process.env.MAC_CONTEXT_CAPTURE_DIR) await page.screenshot({path: `${process.env.MAC_CONTEXT_CAPTURE_DIR}/both.png`});
  await page.getByRole("menuitem", {name: "Open in Diff Tool"}).click();
  assert.deepEqual(await last(), { method: "open_local_diff_tool", args: { id: "A", executable: "/fixture/diff", arguments: [] } });
  await page.waitForFunction(() => menu.id === "B");
  const old = await page.evaluate(() => menu.revision);
  await page.evaluate(() => { rows[1].pinned = rows[1].archived = true; views.B.state = "working"; publish(); });
  assert.equal(await run("pin", old), false);
  for (const [command, method] of [["pin","SetSessionPinned"], ["archive","SetSessionArchived"],
    ["kill","KillTmux"], ["review","Review"]]) {
    assert.equal(await run(command), true);
    // Kill tmux asks first, like the phones.
    if (command === "kill") await page.locator("#action-confirmation [data-pilot-confirm-accept]").click();
    const args = { id: "B" };
    if (command === "pin" || command === "archive") args.on = false;
    assert.deepEqual(await last(), { method, args });
  }
  assert.equal(await run("find"), true);
  assert.ok(await page.locator("#search").evaluate(el => el === document.activeElement));
  assert.equal(await run("delete"), false);
  await page.locator("#mac-workspace-options").focus();
  const beforeDelete = await page.evaluate(() => requests.length);
  assert.equal(await run("delete"), true);
  const confirmation = page.locator("#action-confirmation");
  await confirmation.locator(".pilot-confirm").getByRole("heading", { name: "Delete “B”?" }).waitFor();
  const checks = await page.evaluate(start =>
    requests.slice(start).filter(r => ["WorktreeStatus", "ChangeSummary"].includes(r.method)), beforeDelete);
  assert.deepEqual(checks.map(r => r.args.id), ["B","B"]);
  if (process.env.MAC_COMMANDS_EVIDENCE) await page.screenshot({ path: `${process.env.MAC_COMMANDS_EVIDENCE}/delete.png` });
  assert.equal(await run("archive"), false);
  await page.evaluate(() => { rows.splice(1, 1); publish(); });
  // The confirmation stays open after its session goes, and confirming is refused.
  await confirmation.locator(".pilot-confirm").getByRole("button", { name: "Delete Session", exact: true }).click();
  await confirmation.getByRole("alert").getByText("This session is no longer available for that action.").waitFor();
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => requests.some(r => r.method === "DeleteSession")), false);
  await page.evaluate(() => disconnect());
  assert.equal(await run("next"), false);
  assert.equal(await run("diff"), false);
  assert.equal(await run("settings"), true);
  const settings = page.locator("#settings-sheet");
  await settings.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Workspace options" }).click();
  await page.getByRole("button", { name: "Settings…" }).click();
  await settings.getByRole("button", { name: "Done" }).click();
});

test("remote plain projects, recent sorting and protected focus limit menu capabilities", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.example");
    localStorage.setItem("mergeRightLinks", "true");
    localStorage.setItem("diffToolExecutable", "/fixture/diff");
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.tick = state => args.snapshots.onmessage({
          sessions: ["A","B"].map(id => ({ id, name: id, project: "p", worktree_path: `/fixture/${id}`,
            pr: `https://github.com/test/repo/pull/${id === "A" ? 1 : 2}` })),
          views: { A: { state }, B: { state: "parked" } },
        });
        tick("parked");
        return new Promise(() => {});
      }
      if (cmd === "mergeright_link") return true; // An installed handler, as the native side reports it.
      if (cmd === "session_action" && args.action.method === "Config")
        return { cfg: { sort_recent_first: true, projects: { p: { kind: "plain" } } } };
      return [];
    } } };
  });
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="A"]').click();
  await page.evaluate(() => tick("working"));
  await page.waitForFunction(() => window.menu?.actions?.kill && menu.actions.merge);
  const current = await page.evaluate(() => menu);
  for (const command of ["diff","review","up","down"]) assert.ok(!(command in current.actions), command);
  assert.deepEqual(current.actions.merge, ["https://github.com/test/repo/pull/1"]);
  await page.evaluate(() => tick("unknown"));
  // An unrecognized agent can still have a live tmux session.
  assert.equal(await page.evaluate(() => "kill" in menu.actions), true);
  await page.evaluate(() => tick("parked"));
  assert.equal(await page.evaluate(() => "kill" in menu.actions), false);
  await page.locator("#search").focus();
  assert.equal(await page.evaluate(rev => moomuxSessionCommand("merge", rev), current.revision), false);
});
