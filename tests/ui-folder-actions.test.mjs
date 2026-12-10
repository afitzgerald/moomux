import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { before, after, test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const desktop of [true, false]) {
  test(`${desktop ? "Mac" : "iPhone"}: folder header mutations respect lens scope and retain every session`, async t => {
    const page = await browser.newPage({ userAgent: desktop ? "Macintosh" : "iPhone",
      viewport: { width: desktop ? 960 : 393, height: 800 } });
    t.after(() => page.close());
    await page.addInitScript(desktop => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.example");
      window.writes = [];
      const folders = { Release: {}, Other: {} };
      const sessions = [
        ["1", "Match", "Store", "Release"], ["2", "Hidden", "Store", "Release"],
        ["3", "Archived", "Store", "Release", true], ["4", "Mobile", "Phone", "Release"],
        ["5", "Other work", "Store", "Other"], ["6", "Loose", "Phone", ""],
      ].map(([id, name, project, folder, archived = false]) => ({ id, name, project, folder, archived, pinned: id === "2" }));
      window.store = sessions;
      let channel;
      function publish() {
        const folder_rows = [...Object.keys(folders), ""].flatMap(folder =>
          sessions.filter(s => s.folder === folder).map(s => ({ kind: "session", folder, project: s.project, id: s.id })));
        channel.onmessage(structuredClone({ sessions, folder_rows, views: {} }));
      }
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") { channel = args.snapshots; publish(); return new Promise(() => {}); }
        if (method !== "session_action") return;
        const { method: action, args: a } = args.action;
        if (action === "Config") return { cfg: { projects: { Store: {}, Phone: {} }, folders: { ...folders } } };
        if (action === "Themes") return { themes: [] };
        writes.push(args.action);
        if (action === "CreateFolder") {
          if (folders[a.name]) throw Error("already exists");
          folders[a.name] = {};
        } else if (action === "RenameFolder" || action === "DeleteFolder") {
          if (a.new_name && folders[a.new_name]) throw Error("already exists");
          delete folders[a.name];
          if (a.new_name) folders[a.new_name] = {};
          sessions.filter(s => s.folder === a.name).forEach(s => { s.folder = a.new_name || ""; });
        } else if (action === "SetSessionArchived") {
          if (a.id === window.refuseId) throw Error("member refused");
          sessions.find(s => s.id === a.id).archived = a.on;
          if (window.staleWatch) return {};
        } else throw Error(action);
        publish();
        return {};
      } } };
    }, desktop);
    await page.goto(appUrl);
    const button = name => page.getByRole("button", { name, exact: true });
    const sheet = page.locator("#folder-controls");
    const folderName = sheet.getByLabel("Name", { exact: true });
    const closed = () => sheet.waitFor({ state: "hidden" });
    const search = page.getByRole("searchbox");
    const archiveWrites = () => page.evaluate(() => writes.filter(w => w.method === "SetSessionArchived").map(w => w.args));
    await page.locator(".folder-action-header").filter({ hasText: "Store" }).getByRole("button", { name: "New Folder…" }).click();
    await folderName.fill("Release");
    if (desktop && process.env.FOLDER_ACTION_CAPTURE_DIR) {
      await sheet.screenshot({ path: `${process.env.FOLDER_ACTION_CAPTURE_DIR}/new-folder.png` });
    }
    await button("Create").click();
    await sheet.getByText(/already exists/).waitFor();
    await folderName.fill("Empty");
    await button("Create").click();
    await closed();
    await revealSearch(page);
    await search.fill("Match");
    await button("Folder actions for Release").click();
    if (process.env.FOLDER_ACTION_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.FOLDER_ACTION_CAPTURE_DIR}/${desktop ? "mac" : "iphone"}.png` });
    }
    await page.evaluate(() => { window.refuseId = "2"; window.staleWatch = true; });
    await button("Archive All").click();
    await sheet.getByText(/member refused/).waitFor();
    await page.evaluate(() => { window.refuseId = null; window.staleWatch = false; });
    await button("Archive All").click();
    await closed();
    assert.deepEqual(await archiveWrites(), ["1", "2", "2"].map(id => ({ id, on: true })));
    await button("Folder actions for Release").click(); // Search also finds archived names.
    await button("Unarchive All").click();
    await closed();
    assert.deepEqual((await archiveWrites()).slice(3), ["1", "2", "3"].map(id => ({ id, on: false })));
    await button("Folder actions for Release").click();
    await button("Rename…").click();
    await folderName.fill("Other");
    await button(desktop ? "Save" : "Rename folder").click();
    await sheet.getByText(/already exists/).waitFor();
    await folderName.fill("Shipping");
    await button(desktop ? "Save" : "Rename folder").click();
    await closed();
    await search.clear();
    await setListFilter(page, "Group by Folder", true);
    await button("Folder actions for Empty").waitFor();
    await button("Folder actions for Shipping").click();
    await button("Archive All").click();
    await closed();
    assert.deepEqual((await archiveWrites()).slice(6), ["1", "2", "3", "4"].map(id => ({ id, on: true })));
    await setListFilter(page, "Archived Only", true);
    await button("Folder actions for Shipping").click();
    await button("Unarchive All").click();
    await closed();
    assert.deepEqual((await archiveWrites()).slice(10), ["1", "2", "3", "4"].map(id => ({ id, on: false })));
    await setListFilter(page, "Archived Only", false);
    await setListFilter(page, "Group by Folder", false);
    await revealSearch(page);
    await search.fill("Match"); // Delete is global even when invoked under Store.
    await button("Folder actions for Shipping").click();
    const confirmation = sheet.locator(".pilot-confirm");
    const folderDeleted = () => page.evaluate(() => writes.some(w => w.method === "DeleteFolder"));
    async function askDelete() {
      await button("Delete folder").click();
      assert.equal(await folderDeleted(), false);
      await confirmation.getByRole("heading", { name: "Delete folder “Shipping”?" }).waitFor();
      await confirmation.getByText("4 sessions lose this folder, across every project", { exact: false }).waitFor();
    }
    await askDelete();
    if (process.env.MOOMUX_CONFIRM_CAPTURE) await page.screenshot({
      path: `${process.env.MOOMUX_CONFIRM_CAPTURE}/${desktop ? "folder" : "iphone-folder"}.png`,
    });
    await page.keyboard.press("Escape");
    await closed();
    assert.equal(await folderDeleted(), false);
    await button("Folder actions for Shipping").click();
    await askDelete();
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await closed();
    assert.equal(await folderDeleted(), false);
    await button("Folder actions for Shipping").click();
    await askDelete();
    await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
    await closed();
    assert.deepEqual(await page.evaluate(() => store.map(s => [s.id, s.folder, s.pinned])), [
      ["1", "", false], ["2", "", true], ["3", "", false], ["4", "", false], ["5", "Other", false], ["6", "", false],
    ]);
    assert.deepEqual(await page.evaluate(() => writes.filter(w => w.method !== "SetSessionArchived")), [
      { method: "CreateFolder", args: { name: "Release" } }, { method: "CreateFolder", args: { name: "Empty" } },
      { method: "RenameFolder", args: { name: "Release", new_name: "Other" } },
      { method: "RenameFolder", args: { name: "Release", new_name: "Shipping" } },
      { method: "DeleteFolder", args: { name: "Shipping" } },
    ]);
  });
}
