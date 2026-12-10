import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

let browser, first;
// `first` is an install that was just updated, so What's New is due.
before(async () => { browser = await launchBrowser(); first = await launchBrowser({ updated: true }); });
after(async () => { await browser?.close(); await first?.close(); });

// One mock bridge for every case. `setup` seeds localStorage; `script` may
// replace behaviour per command by returning a value other than undefined.
async function phone(t, { setup = {}, snapshot, handler = "", fresh = false, early = "", pauseClock = false } = {}) {
  const page = await (fresh ? first : browser).newPage({
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  t.after(() => page.close());
  await page.addInitScript(({ setup, snapshot, handler, early }) => {
    if (early) new Function(early)();
    for (const [key, value] of Object.entries(setup)) if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    window.calls = [];
    const custom = handler ? new Function("command", "args", "calls", handler) : null;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      calls.push({ command, args, action: args?.action?.method });
      const own = custom?.(command, args, calls);
      if (own !== undefined) return own;
      if (command === "watch") {
        window.tick = (fields = {}) => args.snapshots.onmessage({ ...snapshot, ...fields });
        args.snapshots.onmessage(snapshot);
        return new Promise(() => {});
      }
      if (command === "take_pairing_links") return [];
      if (command === "attach") return new Promise(resolve => { window.endAttach = resolve; });
      if (command === "session_action") return args.action.method === "Config" ? { cfg: { projects: { p: {} } } } : {};
    } } };
  }, { setup, snapshot, handler, early });
  if (pauseClock) {
    await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  }
  await gotoStoredApp(page);
  return page;
}
const one = { sessions: [{ id: "0", name: "Trial", project: "p" }], views: { 0: { state: "working" } } };
const count = (page, command) => page.evaluate(command => calls.filter(c => c.command === command).length, command);

test("returning to the foreground asks Watch to refresh", async t => {
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one });
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => calls.some(c => c.command === "refresh_watch" && c.args.host === "a.example"));
});

test("foreground with no active Watch starts one at once instead of waiting for the retry", async t => {
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one, pauseClock: true, handler: `
    if (command === "watch" && calls.filter(c => c.command === "watch").length === 1) throw "socket closed";
    if (command === "refresh_watch") throw "No active session list";` });
  await page.waitForFunction(() => calls.filter(c => c.command === "watch").length === 1);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => calls.filter(c => c.command === "watch").length === 2, null, { timeout: 1500 });
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  await page.clock.runFor(2300);
  assert.equal(await count(page, "watch"), 2, "the cancelled retry must not start a second Watch");
});

test("the terminal screen closes to the list when its session ends, even under Details", async t => {
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one });
  const row = page.getByRole("button", { name: "Trial: working" });
  for (const details of [false, true]) {
    await row.tap();
    await page.waitForFunction(() => window.endAttach && !document.querySelector("#terminal").hidden);
    if (details) {
      await page.locator("#manage").tap();
      await page.locator("#pane-details").tap();
      await page.locator("#placeholder").waitFor({ state: "visible" });
    }
    assert.ok(await page.evaluate(() => document.body.classList.contains("selected")));
    await page.evaluate(() => { window.endAttach(); window.endAttach = null; });
    await page.waitForFunction(() => !document.body.classList.contains("selected"));
    await row.waitFor();
    assert.equal(await page.evaluate(() => history.length > 0 && !history.state?.phoneSession), true);
  }
});

test("pull down at the top of the list refreshes; a short pull or a scrolled list does not", async t => {
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one });
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  const refreshes = () => count(page, "refresh_watch");
  const drag = (from, to, scrollTop = 0) => page.evaluate(([from, to, scrollTop]) => {
    const list = document.querySelector("#sessions");
    list.scrollTop = scrollTop;
    const touch = y => new Touch({ identifier: 1, target: list, clientX: 100, clientY: y });
    const fire = (type, y) => list.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
    }));
    fire("touchstart", from); fire("touchmove", (from + to) / 2); fire("touchmove", to); fire("touchend", to);
  }, [from, to, scrollTop]);
  await drag(200, 230);
  assert.equal(await refreshes(), 0);
  await drag(200, 330);
  await page.waitForFunction(() => calls.some(c => c.command === "refresh_watch"));
});

test("What's New opens by itself once and counts as read only when shown", async t => {
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one, fresh: true });
  const dialog = page.locator("#phone-notes");
  await dialog.waitFor({ state: "visible" });
  assert.notEqual(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), "0.0.1");
  await page.getByRole("button", { name: "Done" }).first().dispatchEvent("click"); // hidden on touch
  await page.reload();
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  assert.equal(await dialog.isVisible(), false);
});

test("What's New waits behind an open sheet without being marked read", async t => {
  // A sheet is already up when the notes become due.
  const page = await phone(t, { setup: { host: "a.example" }, snapshot: one, fresh: true, early: `
    window.blocker = document.createElement("dialog");
    window.blocker.setAttribute("open", "");
    new MutationObserver((_, watch) => {
      if (document.body) { document.body.append(window.blocker); watch.disconnect(); }
    }).observe(document, { childList: true, subtree: true });` });
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  assert.equal(await page.locator("#phone-notes").isVisible(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), "0.0.1");
  await page.evaluate(() => { blocker.removeAttribute("open"); blocker.dispatchEvent(new Event("close")); });
  await page.locator("#phone-notes").waitFor({ state: "visible" });
  assert.notEqual(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), "0.0.1");
});

test("a computer switch is refused while a session write is running", async t => {
  const parked = { sessions: one.sessions, views: { 0: { state: "parked" } } };
  const page = await phone(t, { setup: { host: "a.example", computers: JSON.stringify(["a.example", "b.example"]),
    "WhatsNew.lastSeenVersion": "999.0.0" }, snapshot: parked, handler: `
    if (command === "session_action" && args.action.method === "EnsureTmux") return new Promise(() => {});` });
  await page.getByRole("button", { name: "Trial: parked" }).tap();
  await page.locator("#attach").tap();
  await page.waitForFunction(() => calls.some(c => c.action === "EnsureTmux"));
  await page.locator("#back").tap();
  await page.locator("#computer").tap();
  await page.getByRole("menuitemcheckbox", { name: "b.example" }).tap();
  await dismissRefusal(page, /Starting tmux… Switch computers when it finishes\./);
  assert.equal(await count(page, "switch_computer"), 1, "only the startup restore");
});

test("pairing confirmation has an editable name; the saved computer uses it, blank keeps the link's", async t => {
  for (const [typed, saved] of [["Studio Mac", "Studio Mac"], ["  ", "Fixture"]]) {
    const page = await phone(t, { snapshot: one, fresh: true, handler: `
      if (command === "take_pairing_links") return ["moomux://connect?host=localhost&name=Fixture"];
      if (command === "switch_computer") return;` });
    await page.getByRole("heading", { name: "Connect to Fixture?" }).waitFor();
    const field = page.locator("#pairing-name");
    assert.equal(await field.getAttribute("placeholder"), "Fixture");
    await field.fill(typed);
    await page.getByRole("button", { name: "Connect", exact: true }).tap();
    await page.waitForFunction(() => localStorage.getItem("computer-name:localhost") && performance.getEntriesByType("navigation")[0].type === "reload");
    assert.equal(await page.evaluate(() => localStorage.getItem("computer-name:localhost")), saved);
  }
});

test("the + button is off while the computer has no projects", async t => {
  const page = await phone(t, { setup: { host: "a.example", "WhatsNew.lastSeenVersion": "999.0.0" }, snapshot: one, handler: `
    if (command === "session_action" && args.action.method === "Config") return { cfg: { projects: {} } };` });
  await page.getByRole("button", { name: "Trial: working" }).waitFor();
  await page.waitForFunction(() => document.querySelector("#new").disabled);
});

test("the computers sheet links to Tailscale", async t => {
  const page = await phone(t, { setup: { host: "a.example", "WhatsNew.lastSeenVersion": "999.0.0" }, snapshot: one });
  const link = page.locator("#tailscale-link");
  assert.equal(await link.getAttribute("href"), "https://tailscale.com/download");
  await page.evaluate(() => document.querySelector("#chooser").showModal());
  assert.ok(await link.isVisible());
});

test("Review's reply or default hint lands in Last action", async t => {
  const page = await phone(t, { setup: { host: "a.example", "WhatsNew.lastSeenVersion": "999.0.0" },
    snapshot: { sessions: [{ id: "0", name: "Trial", project: "p", branch: "b", worktree: "/w" }], views: { 0: { state: "working" } } } });
  await page.getByRole("button", { name: "Trial: working" }).tap();
  await page.waitForFunction(() => window.endAttach && !document.querySelector("#terminal").hidden);
  await page.locator("#manage").tap();
  await page.locator("#pane-details").tap();
  await page.locator("#phone-review").tap();
  await page.waitForFunction(() => document.querySelector("#create-hint-text").textContent === "Opened a review window.");
});
