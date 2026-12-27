import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser, dismissRefusal, revealSearch, touchscreen } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(t, desktop, hasTouch = false) {
  const page = await browser.newPage({ userAgent: desktop ? "Macintosh" : "iPhone",
    viewport: { width: desktop ? 960 : 393, height: 800 }, hasTouch });
  t.after(() => page.close());
  await page.addInitScript(desktop => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "studio.example");
    window.writes = [];
    const seed = [["a", "Match A"], ["b", "Match B", "QA"], ["c", "Archived C", "QA", true],
      ["d", "Filtered D", "QA"], ["e", "Match E", "QA"], ["f", "Filtered F"],
      ["g", "Match G"], ["z", "Match Z", "Inbox"]];
    const sessions = JSON.parse(localStorage.getItem("store")) || seed.map(([id, name, folder = "", archived = false]) =>
      ({ id, name, project: id === "z" ? "Other" : "Store", folder, archived, pinned: id === "z" }));
    function publish(channel) {
      const rows = {};
      for (const project of ["Store", "Other"]) {
        rows[project] = [];
        const seen = new Set();
        for (const s of sessions.filter(s => s.project === project)) {
          if (!s.folder) rows[project].push({ id: s.id });
          else if (!seen.has(s.folder)) {
            seen.add(s.folder);
            rows[project].push({ folder: s.folder }, ...sessions.filter(m => m.project === project && m.folder === s.folder)
              .map(m => ({ folder: m.folder, id: m.id })));
          }
        }
      }
      const byFolder = ["QA", "Inbox", ""].flatMap(folder => sessions.filter(s => s.folder === folder)
        .map(s => ({ kind: "session", id: s.id, project: s.project, folder })));
      channel.onmessage(structuredClone({ sessions, rows, folder_rows: byFolder,
        views: Object.fromEntries(sessions.map(s => [s.id, { state: "parked" }])) }));
    }
    let channel;
    window.refreshWatch = () => publish(channel);
    window.pin = id => { sessions.find(s => s.id === id).pinned = true; publish(channel); };
    window.lateMember = () => {
      sessions.push({ id: "h", name: "Late archived", archived: true, project: "Store" });
      publish(channel);
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        channel = args.snapshots;
        publish(channel);
        return new Promise(() => {});
      }
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "Themes") return { themes: [] };
      if (action.method === "WorktreeStatus") return;
      if (action.method === "Config") return { cfg: { projects: { Store: {}, Other: {} }, order: ["Store", "Other"],
        folders: { QA: {}, Inbox: {} }, sort_recent_first: localStorage.getItem("recent") === "true" } };
      writes.push(action);
      if (window.refuse) throw Error("core refused move");
      if (action.method === "SetSessionFolder") sessions.find(s => s.id === action.args.id).folder = action.args.name;
      else if (action.method === "ReorderSessions") {
        if (window.delay) await new Promise(resolve => { window.finish = resolve; });
        const ids = action.args.ids;
        sessions.splice(0, sessions.length, ...ids.map(id => sessions.find(s => s.id === id)),
          ...sessions.filter(s => !ids.includes(s.id)));
      } else throw Error(action.method);
      localStorage.setItem("store", JSON.stringify(sessions));
      if (!window.holdWatch) publish(channel);
      return {};
    } } };
  }, desktop);
  await gotoStoredApp(page);
  await page.locator("#sessions .row").first().waitFor();
  return page;
}

test("iPhone: hold and drag a row without entering Select Sessions", async t => {
  const page = await fixture(t, false, true);
  const touch = await touchscreen(page);
  const row = id => page.locator(`.row[data-session-id="${id}"]`);
  const source = await row("b").boundingBox();
  const target = await row("d").boundingBox();
  const x = source.x + source.width / 2;
  const dispatch = (type, y) => touch.send(type, y === undefined ? [] : [{ x, y }]);
  await dispatch("touchStart", source.y + source.height / 2);
  await page.locator('.row[data-session-id="b"][data-dragging]').waitFor({timeout: 2500});
  await page.evaluate(() => refreshWatch());
  await page.locator('.row[data-session-id="b"][data-dragging]').waitFor({timeout: 2500});
  await dispatch("touchMove", target.y + target.height - 3);
  await row("d").and(page.locator('[data-phone-drop-edge="after"]')).waitFor({timeout: 2500});
  if (process.env.PHONE_DRAG_EVIDENCE) await page.screenshot({path: process.env.PHONE_DRAG_EVIDENCE});
  await dispatch("touchEnd");
  await page.waitForFunction(() => writes.length === 1, null, {timeout: 3000});
  const [write] = await page.evaluate(() => writes);
  assert.equal(write.method, "ReorderSessions");
  assert.deepEqual(new Set(write.args.ids), new Set(["a", "b", "c", "d", "e", "f", "g"]));
  assert.ok(write.args.ids.indexOf("d") < write.args.ids.indexOf("b"));
  assert.ok(await page.locator("#detail").isHidden());
  assert.equal(await page.locator("[data-dragging], [data-phone-drop-edge]").count(), 0);
});

test("Mac: an unrelated drag payload or changed visible rows cannot commit a placement", async t => {
  const page = await fixture(t, true);
  for (const changeList of [false, true]) {
    const result = await page.evaluate(changeList => {
      const row = id => document.querySelector(`#sessions [data-session-id="${id}"]`);
      const payload = new DataTransfer();
      function send(id, type) {
        const target = row(id);
        target.dispatchEvent(new DragEvent(type, {bubbles:true, cancelable:true, dataTransfer:payload,
          clientY:target.getBoundingClientRect().top + 1}));
      }
      send("g", "dragstart");
      send("a", "dragover");
      const edge = row("a").dataset.dropEdge;
      if (changeList) {
        const search = document.getElementById("search");
        search.value = "Match";
        search.dispatchEvent(new Event("input", {bubbles:true}));
      } else payload.setData("text/plain", "f");
      send("a", "drop");
      return {edge, marked:!!document.querySelector("[data-drop-edge]"), writes:window.writes};
    }, changeList);
    assert.deepEqual(result, {edge:"before", marked:false, writes:[]});
  }
});

test("iPhone detached Folder menu can create and file directly", async t => {
  const page = await fixture(t, false);
  await page.locator('.row[data-session-id="a"]').click();
  await page.locator("#detail-folder").click();
  const menu = page.locator("#organize-sheet");
  assert.ok(await menu.getByRole("button", {name:"None", exact:true}).isDisabled());
  await menu.getByRole("button", {name:"New Folder…"}).click();
  const create = menu.getByRole("button", {name:"Create", exact:true});
  assert.ok(await create.isDisabled());
  await menu.getByLabel("Name", { exact: true }).fill("  Investigations  ");
  await create.click();
  await menu.waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(() => writes), [
    {method:"SetSessionFolder", args:{id:"a", name:"Investigations"}},
  ]);
});

for (const desktop of [true, false]) {
  test(`${desktop ? "Mac" : "iPhone"}: file through a menu and drop only onto a valid header`, async t => {
    const page = await fixture(t, desktop);
    const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
    const menu = async () => {
      if (desktop) {
        await row("a").click({ button: "right" });
        await page.getByRole("menuitem", { name: "Folder", exact: true }).hover();
        await page.getByRole("menu", { name: "Folder", exact: true }).waitFor();
      } else {
        await row("a").click();
        await page.getByRole("button", { name: "Actions…" }).click();
        await page.getByRole("button", { name: "Organize…" }).click();
      }
    };
    await menu();
    const move = desktop ? page.getByRole("menuitem", { name: "Inbox", exact: true }) :
      page.locator("#phone-folder-menu").getByRole("button", {name:"Inbox", exact:true});
    if (process.env.ORGANIZE_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.ORGANIZE_CAPTURE_DIR}/${desktop ? "mac" : "iphone"}.png` });
    }
    await page.evaluate(() => { window.refuse = true; });
    await move.click();
    if (desktop) await dismissRefusal(page, /core refused move/);
    else await page.getByText(/core refused move/).waitFor();
    await page.evaluate(() => { window.refuse = false; });
    if (desktop) await menu();
    await move.click();
    if (!desktop) await page.locator("#back").click();
    assert.ok(await page.getByRole("group", { name: "Inbox", exact: true }).first().locator('[data-session-id="a"]').isVisible());
    const top = name => page.locator("#sessions").getByRole("heading", { name, level: 2, exact: true });
    const mismatched = await page.evaluate(() => {
      const drag = new DataTransfer();
      const row = document.querySelector('#sessions .row[data-session-id="a"]');
      const header = [...document.querySelectorAll("#sessions h2 button")].find(el => el.ariaLabel === "Store");
      const send = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: drag }));
      drag.setData("text/plain", "a");
      send(header, "drop"); // No internal source.
      send(row, "dragstart");
      send(header, "dragover");
      const highlighted = header.classList.contains("file-target");
      drag.setData("text/plain", "z"); // A different, valid session ID is still the wrong payload.
      send(header, "drop");
      return { highlighted, cleared: !header.classList.contains("file-target"), writes: writes.length };
    });
    assert.deepEqual(mismatched, { highlighted: true, cleared: true, writes: 2 });
    await row("a").dragTo(top("Other").locator("button"));
    await row("a").dragTo(top("Store").locator("button"));
    await setListFilter(page, "Group by Folder", true);
    await row("a").dragTo(top("Inbox").locator("button"));
    await row("a").dragTo(top("Inbox").locator("button"));
    assert.deepEqual(await page.evaluate(() => writes), ["Inbox", "Inbox", "", "Inbox"].map(name =>
      ({ method: "SetSessionFolder", args: { id: "a", name } })));
    await page.reload();
    await row("a").waitFor();
    const folderHeader = row("a").locator("xpath=preceding::h2[1]").locator(".list-disclosure");
    assert.equal(await folderHeader.getAttribute("aria-label"), "Inbox");
  });
}

test("Mac Move Down is disabled for a pinned row with eligible rows below it", async t => {
  const page = await fixture(t, true);
  const row = page.locator('.row[data-session-id="a"]');
  const down = page.getByRole("menuitem", { name: "Move Down", exact: true });
  await row.click({ button: "right" });
  assert.ok(await down.isEnabled());
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.pin("a"));
  await row.click({ button: "right" });
  assert.ok(await down.isDisabled());
  await down.dispatchEvent("click");
  assert.deepEqual(await page.evaluate(() => writes), []);
});

test("Mac: filtered moves send the complete latest project order, once, and persist across reload", async t => {
  const page = await fixture(t, true);
  const menu = id => page.locator(`.row[data-session-id="${id}"]`).click({ button: "right" });
  const up = page.getByRole("menuitem", { name: "Move Up", exact: true });
  const down = page.getByRole("menuitem", { name: "Move Down", exact: true });
  const writes = () => page.evaluate(() => window.writes);
  const search = page.getByRole("searchbox");
  await revealSearch(page);
  await search.fill("match");
  await menu("b");
  assert.ok(await up.isDisabled()); // Cannot escape QA.
  await page.evaluate(() => { window.lateMember(); window.refuse = true; });
  await menu("b"); // An open menu with stale options closes on Watch.
  await down.click();
  await dismissRefusal(page, /core refused move/);
  const first = ["a", "e", "c", "d", "b", "f", "g", "h"];
  assert.deepEqual((await writes())[0], { method: "ReorderSessions", args: { ids: first } });
  await page.evaluate(() => { window.refuse = false; window.delay = true; window.holdWatch = true; });
  await menu("b");
  await down.click();
  await menu("b");
  assert.ok(await down.isDisabled());
  await down.dispatchEvent("click");
  await page.evaluate(() => window.refreshWatch()); // A pre-ack Watch can still carry the old order.
  await page.evaluate(() => { window.delay = false; window.finish(); });
  assert.equal((await writes()).length, 2);
  await page.keyboard.press("Escape"); // Close B's menu; it can cover G now that folder rows indent.
  await menu("g");
  assert.ok(await up.isDisabled(), "ack alone cannot unlock another move");
  await up.dispatchEvent("click");
  assert.equal((await writes()).length, 2);
  await page.evaluate(() => { window.holdWatch = false; window.refreshWatch(); });
  await menu("g");
  await up.click(); // Skip filtered loose F; hop the entire QA block.
  const second = ["a", "g", "f", "e", "c", "d", "b", "h"];
  assert.deepEqual((await writes())[2], { method: "ReorderSessions", args: { ids: second } });
  await page.reload();
  assert.deepEqual(await page.locator("#sessions .row").evaluateAll(rows => rows.map(r => r.dataset.sessionId)),
    ["a", "g", "f", "e", "d", "b", "z"]);
  await page.getByLabel("Archived Only").check();
  assert.deepEqual(await page.locator("#sessions .row").evaluateAll(rows => rows.map(r => r.dataset.sessionId)), ["c", "h"]);
  await page.getByLabel("Archived Only").uncheck();
  await page.getByLabel("Group by Folder").check();
  await menu("g");
  assert.ok(await up.isDisabled());
  await page.keyboard.press("Escape");
  await page.getByLabel("Group by Folder").uncheck();
  await page.evaluate(() => localStorage.setItem("recent", "true"));
  await page.reload();
  await menu("g");
  assert.ok(await up.isDisabled());
});
