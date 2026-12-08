import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

const userAgents = {
  Mac: "Mozilla/5.0 (Macintosh; Apple Silicon Mac OS X)",
  Windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  Ubuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15",
  iPhone: "iPhone",
  Android: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
};

async function fixture(t, platform = "Mac", colorScheme = "light") {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const phone = platform === "iPhone" || platform === "Android";
  const page = await browser.newPage({
    userAgent: userAgents[platform], colorScheme,
    viewport: platform === "Android" ? {width:393, height:852} : phone ? {width:390, height:844} : {width:1050, height:680},
    isMobile: platform === "Android", hasTouch: platform === "Android",
  });
  page.setDefaultTimeout(15000);
  await page.addInitScript(phone => {
    window.moomuxDesktop = !phone;
    localStorage.setItem("host", "fixture.invalid");
    const sessions = ["pane", "one", "two"].map(id => ({id, name:id, project:"Example", worktree_path:`/demo/${id}`}));
    const views = Object.fromEntries(sessions.map(s => [s.id, {state:"working"}]));
    let order = ["Example", "Second"];
    views.one.pr = {state:"MERGED"};
    window.trace = [];
    window.copied = [];
    if (phone) {
      window.moomuxAndroidClipboard = /Android/.test(navigator.userAgent) ? {postMessage: text => copied.push(text)} : undefined;
      if (!window.moomuxAndroidClipboard) Object.defineProperty(navigator, "clipboard", {value: {writeText: async text => { copied.push(text); }}});
    }
    let publish;
    window.editFixture = (id, patch) => {
      Object.assign(sessions.find(s => s.id === id), patch);
      publish();
    };
    window.__TAURI__ = {core:{Channel:class {}, async invoke(method, args) {
      if (method === "watch") {
        publish = () => args.snapshots.onmessage(structuredClone({sessions, views}));
        publish();
        return new Promise(() => {});
      }
      if (method === "attach") {
        trace.push(["attach", args.request.id]);
        args.bytes.onmessage(new TextEncoder().encode("Fixture pane"));
        return new Promise(() => {});
      }
      if (method !== "session_action") return;
      const { method: action, args: data } = args.action;
      const id = data?.id;
      trace.push(action === "MoveProject" ? [action, data.name, data.delta] :
        [action, id, data?.on ?? data?.name ?? data?.ids]);
      if (action === "Config") return {cfg:{projects:{Example:{}, Second:{}}, order, folders:{Inbox:{}}}};
      if (action === "MoveProject") order = [...order].reverse();
      if (action === "WorktreeStatus") {
        if (id === "two") await window.pendingTwoCheck;
        return {ok:window.unknown !== id, dirty:id === "one"};
      }
      if (action === "ChangeSummary") return {ok:true, files:id === "one" ? (window.fixtureFileCount || 2) : 0, commits:0};
      if (action === window.refuse && id === "two") throw Error("Fixture refusal");
      const flag = {SetSessionProtected:"protected", SetSessionArchived:"archived", SetSessionPinned:"pinned"}[action];
      if (flag) editFixture(id, {[flag]:data.on});
      if (action === "SetSessionFolder") editFixture(id, {folder:data.name});
      if (action === "ReorderSessions") {
        sessions.sort((a, b) => data.ids.indexOf(a.id) - data.ids.indexOf(b.id));
        publish();
      }
      if (action === "KillTmux") { views[id].state = "parked"; publish(); }
      if (action === "DeleteSession") { sessions.splice(sessions.findIndex(s => s.id === id), 1); delete views[id]; publish(); }
      return {};
    }}};
  }, phone);
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  if (phone) await page.getByRole("button", {name:"List options"}).click();
  else {
    await row("pane").click();
    await page.waitForFunction(() => trace.some(([m]) => m === "attach"));
    await page.locator("#mac-workspace-options").click();
  }
  await page.getByRole("button", {name:/^select sessions$/i}).click();
  const bar = page.getByRole("region", {name:"Selected session actions"});
  const action = name => bar.getByRole("button", {name, exact:true});
  const dialog = page.locator("dialog.mac-batch-confirm");
  const trace = method => page.evaluate(method => window.trace.filter(([m]) => m === method), method);
  const markBoth = async () => { await row("one").click(); await row("two").click(); };
  return {page, row, bar, action, dialog, trace, markBoth, phone};
}

for (const platform of Object.keys(userAgents)) test(`${platform}: confirms and deletes two sessions while keeping the protected session`, async t => {
  const {page, row, action, dialog, trace, phone} = await fixture(t, platform);
  await page.evaluate(() => editFixture("pane", {protected:true}));
  const activate = locator => platform === "Android" ? locator.tap() : locator.click();
  for (const id of ["one", "two", "pane"]) await activate(row(id));
  await activate(action(phone ? "Delete (2)" : "Delete"));

  await dialog.getByRole("heading", {name:"Delete 2 sessions?"}).waitFor();
  await dialog.getByText("“pane” is protected and stays.").waitFor();
  await dialog.getByText("⚠︎ 2 changed files").waitFor();
  assert.equal(await dialog.getByRole("listitem").count(), 2);
  assert.deepEqual(await trace("DeleteSession"), []);

  await page.evaluate(() => {
    window.pendingTwoCheck = new Promise(resolve => { window.finishTwoCheck = resolve; });
  });
  await activate(dialog.getByRole("button", {name:"Delete 2 Sessions", exact:true}));
  assert.ok(await dialog.getByRole("button", {name:"Deleting…", exact:true}).isDisabled());
  assert.ok(await dialog.getByRole("button", {name:"Cancel", exact:true}).isDisabled());
  assert.deepEqual(await trace("DeleteSession"), []);
  await page.evaluate(() => window.finishTwoCheck());
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual((await trace("DeleteSession")).map(call => call[1]), ["one", "two"]);
  assert.ok(await row("pane").isVisible());
  // A finished delete ends Select mode: the next tap opens a row instead of marking it.
  await page.getByRole("region", {name:"Selected session actions"}).waitFor({state:"hidden"});
  assert.equal(await row("pane").getAttribute("aria-pressed"), null);
});

test("iPhone: reorder handles retain marked rows and submit the full project order", async t => {
  const {page, row, action, trace} = await fixture(t, "iPhone");
  await page.evaluate(() => editFixture("pane", {archived:true}));
  await row("one").click();
  const grip = page.getByRole("button", {name:"Reorder one", exact:true});
  const from = await grip.boundingBox();
  const to = await row("two").boundingBox();
  await grip.click();
  assert.deepEqual(await trace("ReorderSessions"), []);
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height * .8, {steps:8});
  await page.locator('[data-phone-drop-edge="after"]').waitFor();
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector("#sessions .row")?.dataset.sessionId === "two");
  assert.deepEqual(await trace("ReorderSessions"), [["ReorderSessions", undefined, ["pane", "two", "one"]]]);
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  assert.equal(await row("two").getAttribute("aria-pressed"), "false");
  assert.ok(await action("Delete (1)").isEnabled());
  assert.deepEqual(await trace("attach"), []);
  await page.getByRole("button", {name:"Done", exact:true}).click();
  assert.ok(await grip.isHidden());
});

test("iPhone: a project handle moves its group without clearing the selection", async t => {
  const {page, row, trace} = await fixture(t, "iPhone");
  await page.evaluate(() => editFixture("pane", {project:"Second"}));
  await row("one").click();
  const grip = await page.getByRole("button", {name:"Reorder Example", exact:true}).boundingBox();
  const lastRow = await row("pane").boundingBox();
  const x = grip.x + grip.width / 2;
  await page.mouse.move(x, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, lastRow.y + lastRow.height * .8, {steps:8});
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector("[data-drag-project]")?.dataset.dragProject === "Second");
  assert.deepEqual(await trace("MoveProject"), [["MoveProject", "Example", 1]]);
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  assert.deepEqual(await trace("attach"), []);
});

for (const theme of ["light","dark"]) test(`iPhone ${theme}: selection replaces search, checks risks and skips protected sessions`, async t => {
  const {page, row, action, dialog, trace} = await fixture(t, "iPhone", theme);
  assert.ok(await page.getByRole("searchbox").isHidden());
  assert.ok(await page.getByRole("button", {name:"New session",exact:true}).isHidden());
  assert.ok(await action("Delete (0)").isDisabled());
  await action("Merged or Closed").click();
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => editFixture("two", {protected:true}));
  await row("two").click();
  await action("Delete (1)").click();
  const warning = dialog.getByText(/Kills their tmux/);
  await warning.waitFor();
  await dialog.getByText(/“two” is protected and stays/).waitFor();
  await dialog.getByText(/2 changed files/).waitFor();
  const summary = dialog.getByText(/1 of them has work that goes with it/);
  await summary.waitFor();
  const cancel = dialog.getByRole("button", {name:"Cancel"});
  const [sheet, list, risk, footer, button] = await Promise.all(
    [dialog, dialog.getByRole("list"), summary, warning, cancel].map(el => el.boundingBox()));
  assert.ok(sheet.height > page.viewportSize().height * 0.9);
  assert.ok(list.y + list.height <= risk.y && footer.y + footer.height <= button.y);
  await cancel.click();
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  assert.equal(await row("two").getAttribute("aria-pressed"), "true");
  assert.ok(await action("Delete (1)").isEnabled());
  assert.deepEqual(await trace("DeleteSession"), []);
  await page.getByRole("button", {name:"Done", exact:true}).click();
  await page.getByRole("searchbox").waitFor();
  await page.getByRole("button", {name:"List options"}).click();
  await page.getByRole("button", {name:"Select Sessions",exact:true}).click();
  assert.ok(await action("Delete (0)").isDisabled());
  await row("one").click();
  await action("Delete (1)").click();
  await dialog.getByRole("button", {name:"Delete Session",exact:true}).click();
  await page.getByRole("searchbox").waitFor();
  assert.deepEqual((await trace("DeleteSession")).map(r => r[1]), ["one"]);
  assert.deepEqual(await trace("attach"), []);
});

test("Mac: marking and filing keeps the pane; flags reach each marked ID and partial failure leaves only unfinished work", async t => {
  const {page, row, bar, action, dialog, trace, markBoth} = await fixture(t);
  await action("Select merged or closed").click();
  assert.equal(await row("one").getAttribute("aria-pressed"), "true");
  await row("two").click();
  await page.evaluate(() => { window.refuse = "SetSessionPinned"; });
  await action("Pin").click();
  await dismissRefusal(page, /1 of 2 processed.*Fixture refusal/);
  assert.equal(await row("one").getAttribute("aria-pressed"), "false");
  assert.equal(await row("two").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => { window.refuse = ""; });
  await action("Pin").click();
  await markBoth();
  await action("Protect").click();
  await markBoth();
  await bar.getByText("2 selected · 2 protected").waitFor();
  assert.ok(await action("Delete").isDisabled());
  await action("Unprotect").click();
  await markBoth();
  await action("File").click();
  await dialog.getByRole("combobox").selectOption("Inbox");
  await dialog.getByRole("button", {name:"File"}).click();
  await markBoth();
  await action("Archive").click();
  await row("two").waitFor({state:"hidden"});
  for (const method of ["SetSessionFolder", "SetSessionArchived"]) {
    assert.deepEqual((await trace(method)).map(r => r[1]), ["one","two"]);
  }
  assert.deepEqual(await trace("attach"), [["attach","pane"]]);
  assert.equal(await row("pane").getAttribute("aria-current"), "true");
});

test("Mac: batch delete reviews every target and refuses replacement IDs and protected targets", async t => {
  const {page, row, action, dialog, trace, markBoth} = await fixture(t);
  await markBoth();
  // Kill tmux asks first, like the phones; the worktree stays and Attach brings it back.
  await action("Park").click();
  await dialog.getByText("Kill tmux for 2 selected sessions?").waitFor();
  assert.deepEqual(await trace("KillTmux"), []);
  await dialog.getByRole("button", {name:"Kill tmux", exact:true}).click();
  await page.waitForFunction(() => trace.filter(r => r[0] === "KillTmux").length === 2);
  assert.deepEqual((await trace("KillTmux")).map(r => r[1]), ["one","two"]);
  assert.equal(await dialog.evaluate(d => d.open), false);
  const cancel = () => dialog.getByRole("button", {name:"Cancel"}).click();
  const deleteButton = count => dialog.getByRole("button", {name:count === 1 ? "Delete Session" : `Delete ${count} Sessions`, exact:true});
  await markBoth();
  await page.evaluate(() => {
    window.unknown = "two";
    window.pendingTwoCheck = new Promise(resolve => { window.finishTwoCheck = resolve; });
  });
  await action("Delete").click();
  await dialog.getByRole("heading", {name:"Delete 2 sessions?"}).waitFor();
  const items = dialog.getByRole("listitem");
  await items.nth(0).getByText("⚠︎ 2 changed files").waitFor();
  await items.nth(1).getByText("Checking…", {exact:true}).waitFor();
  await items.nth(1).getByText("Example", {exact:true}).waitFor();
  await dialog.getByText("Checking for changed files and unpushed commits in 2 worktrees…").waitFor();
  assert.ok(await deleteButton(2).isDisabled());
  await page.evaluate(() => window.finishTwoCheck());
  await items.nth(1).getByText("⚠︎ couldn't check").waitFor();
  const summary = dialog.getByText("⚠︎ 2 of them have work that goes with it.");
  await summary.waitFor();
  assert.ok(await deleteButton(2).isEnabled());
  const [sheet, list, footer, button] = await Promise.all(
    [dialog, dialog.getByRole("list"), summary, deleteButton(2)].map(el => el.boundingBox()));
  assert.ok(sheet.height >= 360 && list.height > sheet.height / 2);
  assert.ok(list.y + list.height <= footer.y && footer.y + footer.height <= button.y);
  await cancel();
  await page.evaluate(() => { window.unknown = ""; });
  await action("Delete").click();
  await page.evaluate(() => editFixture("two", {protected:true}));
  await dialog.getByText(/two is protected from deletion/).waitFor();
  await cancel();
  assert.ok(await action("Delete").isEnabled()); // protected members are skipped, not blocking
  await page.evaluate(() => editFixture("two", {protected:false}));
  await action("Delete").click();
  await page.evaluate(() => editFixture("two", {id:"replacement"}));
  await dialog.getByText(/two is no longer available/).waitFor();
  await cancel();
  assert.deepEqual(await trace("DeleteSession"), []);
  await action("Delete").click();
  await deleteButton(1).click();
  assert.deepEqual((await trace("DeleteSession")).map(r => r[1]), ["one"]);
  assert.equal(await row("pane").getAttribute("aria-current"), "true");
  assert.deepEqual(await trace("attach"), [["attach","pane"]]);
});

const phones = ["iPhone", "Android"];
for (const platform of phones) test(`${platform}: Select mode runs each batch action on two sessions and reports a refusal`, async t => {
  const {page, row, bar, action, dialog, trace} = await fixture(t, platform);
  const tap = locator => platform === "Android" ? locator.tap() : locator.click();
  const mark = async () => { await tap(row("one")); await tap(row("two")); };
  const select = async () => {
    await page.getByRole("button", {name:"List options"}).click();
    await tap(page.getByRole("button", {name:"Select Sessions", exact:true}));
  };
  const actions = bar.getByRole("button", {name:"Actions", exact:true});
  const choose = async name => { await tap(actions); await tap(action(name)); };
  const ids = method => trace(method).then(calls => calls.map(r => r[1]));
  const notice = text => page.getByText(text).waitFor();
  // Both bar buttons fit at phone width and stay on screen.
  for (const button of [actions, action("Delete (0)")]) {
    assert.ok(await button.isDisabled());
    const box = await button.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width);
  }
  await mark();
  const shot = name => process.env.PHONE_BATCH_SHOTS &&
    page.screenshot({path:`${process.env.PHONE_BATCH_SHOTS}/${platform.toLowerCase()}-${name}.png`});
  await shot("select");
  await tap(actions);
  await action("Kill tmux").waitFor();
  await shot("actions");
  await page.keyboard.press("Escape");

  await choose("Copy Paths");
  await notice("Copied 2 paths.");
  assert.deepEqual(await page.evaluate(() => copied), ["/demo/one\n/demo/two"]);

  // A refusal on the second session stops the batch and leaves it selected.
  await page.evaluate(() => { window.refuse = "SetSessionPinned"; });
  await choose("Pin");
  await dismissRefusal(page, /Pin: 1 of 2 processed.*Fixture refusal/);
  assert.equal(await row("two").getAttribute("aria-pressed"), "true");
  await page.evaluate(() => { window.refuse = ""; });
  await choose("Pin");
  await notice("Pin: 1 sessions processed.");
  await select(); await mark();
  await choose("Protect");
  await notice("Protect: 2 sessions processed.");
  await select(); await mark();
  assert.deepEqual(await ids("SetSessionProtected"), ["one", "two"]);
  await bar.getByText("2 selected · 2 protected").waitFor();
  await choose("Unprotect");
  await select(); await mark();

  await choose("Folder");
  await dialog.getByRole("combobox").selectOption("Inbox");
  await tap(dialog.getByRole("button", {name:"File", exact:true}));
  await dialog.waitFor({state:"hidden"});
  assert.deepEqual(await trace("SetSessionFolder"), [["SetSessionFolder", "one", "Inbox"], ["SetSessionFolder", "two", "Inbox"]]);
  await select(); await mark();

  // Kill tmux asks first, and Cancel runs nothing.
  await choose("Kill tmux");
  await dialog.getByRole("heading", {name:"Kill tmux for 2 selected sessions?"}).waitFor();
  assert.deepEqual(await trace("KillTmux"), []);
  await tap(dialog.getByRole("button", {name:"Cancel"}));
  assert.deepEqual(await trace("KillTmux"), []);
  await choose("Kill tmux");
  await tap(dialog.getByRole("button", {name:"Kill tmux", exact:true}));
  await notice("Park: 2 sessions processed.");
  assert.deepEqual(await ids("KillTmux"), ["one", "two"]);
  await select(); await mark();

  await choose("Archive");
  await notice("Archive: 2 sessions processed.");
  assert.deepEqual(await ids("SetSessionArchived"), ["one", "two"]);
  await row("two").waitFor({state:"hidden"});
  assert.deepEqual(await trace("attach"), []);
});
