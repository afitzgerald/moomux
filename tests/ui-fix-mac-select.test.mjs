import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Mac sidebar parity: modifier-click selection, double-click attach, MergeRight,
// the new Session-menu commands, Review gating, busy and alert feedback.
async function fixture(t, { empty = false } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(empty => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.moomuxNativeMacMenus = true;
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
    const sessions = empty ? [] : [
      ...["a", "b", "c"].map(id => ({ id, name: id, project: "Demo", worktree_path: `/demo/${id}` })),
      { id: "parked", name: "parked", project: "Demo", worktree_path: "/demo/parked" },
      { id: "plain", name: "plain", project: "Plain", worktree_path: "/demo/plain" },
      { id: "pr1", name: "pr1", project: "Demo", worktree_path: "/demo/pr1", pr: "https://github.com/acme/w/pull/1" },
    ];
    const views = Object.fromEntries(sessions.map(s => [s.id, { state: s.id === "parked" ? "parked" : "working" }]));
    if (views.pr1) views.pr1.pr = { state: "MERGED" };
    window.calls = [];
    window.held = {};
    let publish;
    window.editFixture = (id, patch) => { Object.assign(sessions.find(s => s.id === id), patch); publish(); };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        publish = () => args.snapshots.onmessage(structuredClone({ sessions, views }));
        publish();
        return new Promise(() => {});
      }
      if (cmd === "attach") {
        calls.push(["attach", args.request.id]);
        args.bytes.onmessage(new TextEncoder().encode("Fixture pane"));
        return new Promise(() => {});
      }
      if (cmd === "mergeright_link") {
        calls.push([cmd, args.open]);
        return /pull\/1$/.test(args.pr || "");
      }
      if (cmd !== "session_action") { calls.push([cmd]); return []; }
      const { method, args: data } = args.action;
      const id = data?.id;
      if (!["Config", "AgentOptions", "Themes", "WorktreeStatus", "ChangeSummary"].includes(method)) {
        calls.push([method, id ?? data?.project, data?.on ?? data?.name]);
      }
      if (method === "Config") return { cfg: { projects: empty ? {} : { Demo: {}, Plain: { kind: "plain" } } } };
      if (method === "AgentOptions") return { agents: [{ name: "claude" }] };
      if (method === "WorktreeStatus") return { ok: true };
      if (method === "ChangeSummary") return { ok: true, files: 0, commits: 0 };
      if (window.refuse === method) throw Error("Fixture refusal");
      if (method === "CreateSession" && window.refuseCreate) throw Error(window.refuseCreate);
      if (window.held[method]) await new Promise(resolve => { window.held[method] = resolve; });
      const flag = { SetSessionProtected: "protected", SetSessionPinned: "pinned", SetSessionArchived: "archived" }[method];
      if (flag) editFixture(id, { [flag]: data.on });
      if (method === "EnsureTmux") { views[id].state = "working"; publish(); }
      if (method === "KillTmux") { views[id].state = "parked"; publish(); }
      if (method === "Review") return { hint: "Review window ready." };
      return {};
    } } };
  }, empty);
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  const callsOf = name => page.evaluate(n => calls.filter(c => c[0] === n), name);
  const menu = () => page.getByRole("menu", { name: /^Actions for/ });
  const item = name => menu().getByRole("menuitem", { name, exact: true });
  const route = command => page.evaluate(c => moomuxSessionCommand(c, menu.revision, ""), command);
  return { page, row, callsOf, menu, item, route };
}

test("Mac: command-click and shift-click select, and the row menu acts on the whole selection", async t => {
  const { page, row, callsOf, menu, item } = await fixture(t);
  await row("b").waitFor();
  await row("a").click();
  await row("c").click({ modifiers: ["Meta"] });
  await page.locator(".mac-batch").getByText("2 selected").waitFor();
  assert.equal(await row("a").getAttribute("aria-pressed"), "true");
  assert.equal(await row("c").getAttribute("aria-pressed"), "true");
  // Anchor is the last command-click: Shift extends from c to b.
  await row("b").click({ modifiers: ["Shift"] });
  await page.locator(".mac-batch").getByText("2 selected").waitFor();
  assert.equal(await row("a").getAttribute("aria-pressed"), "false");
  assert.equal(await row("b").getAttribute("aria-pressed"), "true");
  await row("c").click({ button: "right" });
  await menu().waitFor();
  assert.ok(await item("Copy Paths").isVisible());
  assert.ok(await item("Delete 2 Sessions…").isVisible());
  assert.equal(await menu().getByRole("menuitem", { name: "Edit Session…" }).count(), 0);
  await item("Pin to Top").click();
  await page.waitForFunction(() => calls.filter(c => c[0] === "SetSessionPinned").length === 2);
  assert.deepEqual((await callsOf("SetSessionPinned")).map(c => [c[1], c[2]]), [["b", true], ["c", true]]);
  // The batch drops processed marks (existing Select-mode behaviour): pick both again.
  await row("b").click();
  await row("c").click();
  await row("c").click({ button: "right" });
  await item("Unpin").waitFor();
  await item("Kill tmux").click();
  const ask = page.locator("dialog[open]");
  await ask.getByText("Kill tmux for 2 selected sessions?").waitFor();
  assert.equal((await callsOf("KillTmux")).length, 0, "nothing is killed before the answer");
  await ask.getByRole("button", { name: "Kill tmux", exact: true }).click();
  await page.waitForFunction(() => calls.filter(c => c[0] === "KillTmux").length === 2);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  // A row outside the selection gets the single-session menu and acts alone.
  await row("a").click({ button: "right" });
  await menu().getByRole("menuitem", { name: "Edit Session…" }).waitFor();
  await item("Protect from Deletion").click();
  await page.waitForFunction(() => calls.some(c => c[0] === "SetSessionProtected"));
  assert.deepEqual((await callsOf("SetSessionProtected")).map(c => c[1]), ["a"]);
});

// The app's own menu bar hides the web toolbar menu, so the bar must offer the way out.
test("Mac: a command-click selection ends with Done in the bar and after a delete", async t => {
  const { page, row, callsOf } = await fixture(t);
  const bar = page.getByRole("region", { name: "Selected session actions" });
  await row("a").click();
  await row("c").click({ modifiers: ["Meta"] });
  await bar.getByText("2 selected").waitFor();
  await bar.getByRole("button", { name: "Done", exact: true }).click();
  await bar.waitFor({ state: "hidden" });
  assert.equal(await row("c").getAttribute("aria-pressed"), null);
  await row("b").click();
  await page.waitForFunction(() => calls.some(c => c[0] === "attach" && c[1] === "b"));
  assert.equal(await row("b").getAttribute("aria-pressed"), null);

  await row("c").click({ modifiers: ["Meta"] });
  await bar.getByText("2 selected").waitFor();
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Delete 2 Sessions", exact: true }).click();
  await bar.waitFor({ state: "hidden" });
  assert.deepEqual((await callsOf("DeleteSession")).map(c => c[1]), ["b", "c"]);
  await row("a").click();
  await page.waitForFunction(() => calls.some(c => c[0] === "attach" && c[1] === "a"));
  assert.equal(await row("a").getAttribute("aria-pressed"), null);
});

test("Mac: double-click attaches and starts a parked session; Detach does not outlive the selection", async t => {
  const { page, row, callsOf, route } = await fixture(t);
  await row("parked").click();
  assert.deepEqual(await callsOf("attach"), []);
  await row("parked").dblclick();
  await page.waitForFunction(() => calls.some(c => c[0] === "attach" && c[1] === "parked"));
  assert.equal((await callsOf("EnsureTmux")).length, 1);
  await row("a").click();
  await page.waitForFunction(() => calls.filter(c => c[0] === "attach" && c[1] === "a").length === 1);
  await page.locator("#terminal .xterm-helper-textarea").first().focus();
  assert.equal(await route("detach"), true);
  await page.waitForFunction(() => calls.some(c => c[0] === "detach"));
  await row("a").click();
  await page.waitForTimeout(150);
  assert.equal((await callsOf("attach")).filter(c => c[1] === "a").length, 1, "same selection stays detached");
  await row("b").click();
  await row("a").click();
  await page.waitForFunction(() => calls.filter(c => c[0] === "attach" && c[1] === "a").length === 2);
});

test("Mac: MergeRight appears in the inspector and row menu only for an installed link", async t => {
  const { page, row, menu, item } = await fixture(t);
  await row("pr1").click();
  await page.evaluate(() => document.getElementById("detach").click()); // the native menu's Detach routes here; the toolbar button is hidden
  await page.locator("#inspector-mergeright").click();
  await page.waitForFunction(() => calls.some(c => c[0] === "mergeright_link" && c[1] === true));
  await row("pr1").click({ button: "right" });
  await item("Open in MergeRight").waitFor();
  await page.keyboard.press("Escape");
  await row("a").click({ button: "right" });
  await menu().waitFor();
  assert.equal(await menu().getByRole("menuitem", { name: "Open in MergeRight" }).count(), 0);
  await page.keyboard.press("Escape");
  await row("a").click();
  await page.evaluate(() => document.getElementById("detach").click()); // the native menu's Detach routes here; the toolbar button is hidden
  assert.ok(await page.locator("#inspector-mergeright").isHidden());
});

test("Mac: the Session menu and project heading share unsaved folds and visible neighbours", async t => {
  const { page, row, callsOf, route } = await fixture(t);
  await row("a").click();
  await page.waitForFunction(() => menu?.actions.collapse && menu.actions.next === "b");
  await page.evaluate(() => { held.SetProjectCollapsed = true; });
  const project = page.locator('h2 .list-disclosure[aria-label="Demo"]');
  await project.click();
  await page.waitForFunction(() => typeof held.SetProjectCollapsed === "function" && menu.actions.next === "plain");
  assert.equal(await route("collapse"), true);
  assert.equal(await project.getAttribute("aria-expanded"), "true");
  assert.equal(await page.evaluate(() => menu.actions.next), "b");
  await page.evaluate(() => { held.SetProjectCollapsed(); delete held.SetProjectCollapsed; });
  await page.waitForFunction(() => calls.filter(c => c[0] === "SetProjectCollapsed").length === 2);
  assert.deepEqual(await callsOf("SetProjectCollapsed"), [
    ["SetProjectCollapsed", "Demo", true], ["SetProjectCollapsed", "Demo", false],
  ]);
});

test("Mac: Session menu offers Protect, Collapse Project and Select Merged or Closed", async t => {
  const { page, row, callsOf, route } = await fixture(t);
  await row("a").click();
  await page.waitForFunction(() => menu?.actions.protect === "on" && menu.actions.collapse && menu.actions["select-finished"]);
  assert.equal(await route("protect"), true);
  await page.waitForFunction(() => calls.some(c => c[0] === "SetSessionProtected"));
  assert.deepEqual((await callsOf("SetSessionProtected"))[0].slice(1), ["a", true]);
  await page.waitForFunction(() => menu.actions.protect === "off");
  assert.equal(await route("collapse"), true);
  await page.waitForFunction(() => calls.some(c => c[0] === "SetProjectCollapsed"));
  assert.deepEqual((await callsOf("SetProjectCollapsed"))[0].slice(1), ["Demo", true]);
  assert.equal(await route("select-finished"), true);
  await page.waitForFunction(() => document.querySelector('.row[data-session-id="pr1"]')?.ariaPressed === "true");
  await page.waitForFunction(() => menu.actions.pin === "on" && menu.actions.protect === "on");
  assert.equal(await route("pin"), true);
  await page.waitForFunction(() => calls.some(c => c[0] === "SetSessionPinned" && c[1] === "pr1"));
});

test("Mac: Review is off for a plain project and reports its hint", async t => {
  const { page, row } = await fixture(t);
  await row("plain").click();
  await page.evaluate(() => document.getElementById("detach").click()); // the native menu's Detach routes here; the toolbar button is hidden
  await page.locator("#inspector-review").waitFor();
  assert.ok(await page.locator("#inspector-review").isDisabled());
  await row("a").click();
  await page.evaluate(() => document.getElementById("detach").click()); // the native menu's Detach routes here; the toolbar button is hidden
  await page.waitForFunction(() => !document.getElementById("inspector-review").disabled);
  await page.locator("#inspector-review").click();
  await page.locator("#create-hint-text").getByText("Review window ready.").waitFor();
});

test("Mac: no projects offers Add a project, which opens Settings", async t => {
  const { page } = await fixture(t, { empty: true });
  const state = page.locator("#list-state");
  await state.getByText(/A project is a repo Moomux cuts session worktrees from/).waitFor();
  await state.getByRole("button", { name: "Add a project…" }).click();
  await page.locator("#settings-sheet[open]").waitFor();
});

test("Mac: slow writes show a spinner and refused actions raise an alert", async t => {
  const { page, row, menu, item } = await fixture(t);
  await row("parked").click();
  await page.evaluate(() => { held.EnsureTmux = true; });
  await row("parked").dblclick();
  await page.locator("#mac-busy").getByText("Starting tmux").waitFor();
  await page.evaluate(() => held.EnsureTmux());
  await page.locator("#mac-busy").waitFor({ state: "hidden" });
  await page.evaluate(() => { refuse = "SetSessionPinned"; });
  await row("b").click({ button: "right" });
  await menu().waitFor();
  await item("Pin to Top").click();
  const alert = page.getByRole("alertdialog");
  await alert.getByText("Fixture refusal").waitFor();
  await alert.getByRole("button", { name: "OK" }).click();
  await alert.waitFor({ state: "hidden" });
});

test("Mac: a refused base branch is outlined, and Settings has a Keyboard section", async t => {
  const { page, callsOf, route } = await fixture(t);
  const sheet = page.locator("#create-sheet");
  const base = sheet.locator('input[name="BaseBranch"]');
  const create = async message => {
    await page.evaluate(message => { window.refuseCreate = message; }, message);
    if (!await sheet.isVisible()) await page.getByRole("button", { name: "New session" }).click();
    await sheet.getByRole("button", { name: "Create session" }).click();
    await sheet.getByRole("alert").filter({ hasText: message }).waitFor();
  };
  await create("fix the base branch field: unknown revision");
  assert.equal(await base.getAttribute("aria-invalid"), "true");
  assert.ok(await base.evaluate(el => document.activeElement === el), "the refused field takes focus");
  await create("Fixture refusal elsewhere");
  assert.equal(await base.getAttribute("aria-invalid"), null);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await route("settings");
  await page.getByRole("button", { name: "General" }).click();
  await page.getByRole("button", { name: "Open Keyboard settings" }).click();
  await page.waitForFunction(() => calls.some(c => c[0] === "open_keyboard_settings"));
  assert.equal((await callsOf("open_keyboard_settings")).length, 1);
});
