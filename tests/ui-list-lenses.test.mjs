import assert from "node:assert/strict";
import { setListFilter, withListFilters } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser, revealSearch } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const desktop of [true, false]) {
  test(`${desktop ? "Mac" : "iPhone"}: switch lenses using core order and remember only on this device`, async t => {
    const device = { userAgent: desktop ? "Macintosh" : "iPhone",
      viewport: { width: desktop ? 960 : 393, height: 800 } };
    const page = await browser.newPage(device);
    t.after(() => page.close());
    const canonical = await installDemoBrowser(page, { desktop });
    await gotoStoredApp(page);
    const lens = page.getByRole("checkbox", { name: "Group by Folder" });
    const list = page.locator("#sessions");
    const names = () => list.locator(".row .name").allTextContents();
    await list.getByRole("heading", { name: "MergeRight" }).waitFor();
    // The canonical fixture, like older cores, does not supply either layout.
    assert.ok(await withListFilters(page, () => lens.isDisabled()));
    assert.deepEqual(await names(), canonical.sessions.filter(s => !s.archived).map(s => s.name));

    // Run the current-protocol fixture in a separate device storage context.
    const current = await browser.newPage(device);
    t.after(() => current.close());
    await current.addInitScript(({ desktop, sessions }) => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("showFolderProjects", "true");
      localStorage.setItem("host", localStorage.getItem("host") || "studio.example");
      const folders = ["Release", "", "QA", "Release", "Release"];
      sessions.forEach((s, i) => { s.folder = folders[i]; s.pinned = i === 0 || i === 4; });
      const rows = {
        Moomux: [{ id: "2", folder: "QA" }, { id: "1" }, { id: "0", folder: "Release" }],
        MergeRight: [{ id: "4", folder: "Release" }, { id: "3", folder: "Release" }],
      };
      const folder_rows = [
        { kind: "folder", folder: "Release" },
        { kind: "project", folder: "Release", project: "MergeRight" },
        { kind: "session", id: "4", folder: "Release", project: "MergeRight" },
        { kind: "session", id: "3", folder: "Release", project: "MergeRight" },
        { kind: "project", folder: "Release", project: "Moomux" },
        { kind: "session", id: "0", folder: "Release", project: "Moomux" },
        { kind: "folder", folder: "QA" },
        { kind: "project", folder: "QA", project: "Moomux" },
        { kind: "session", id: "2", folder: "QA", project: "Moomux" },
        { kind: "project", project: "Moomux" },
        { kind: "session", id: "1", project: "Moomux" },
      ];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          args.snapshots.onmessage({ sessions, views: {}, rows, folder_rows });
          return new Promise(() => {});
        }
      } } };
    }, { desktop, sessions: canonical.sessions });
    await gotoStoredApp(current);
    const toggle = current.getByRole("checkbox", { name: "Group by Folder" });
    const sessionName = id => canonical.sessions[id].name;
    const expected = (...ids) => ids.map(sessionName);
    const rendered = () => current.locator("#sessions .row .name").allTextContents();
    const headings = level => current.locator(`#sessions h${level}`).allTextContents();
    await current.locator("#sessions h2").first().waitFor();
    const lensChecked = () => withListFilters(current, () => toggle.isChecked());
    assert.ok(!await lensChecked());
    assert.deepEqual(await rendered(), expected(2, 1, 0, 3));
    if (desktop) await current.keyboard.press("Meta+Shift+f");
    else await setListFilter(current, "Group by Folder", true);
    assert.ok(await lensChecked());
    assert.deepEqual(await headings(2), ["Release", "QA", "Moomux"]);
    assert.deepEqual(await headings(3), ["MergeRight", "Moomux", "Moomux"]);
    assert.deepEqual(await rendered(), expected(3, 0, 2, 1));
    assert.ok(await current.getByRole("button", { name: `${sessionName(0)}: unknown, pinned` }).isVisible());
    if (process.env.LIST_LENS_CAPTURE_DIR) {
      await current.screenshot({ path: `${process.env.LIST_LENS_CAPTURE_DIR}/${desktop ? "mac" : "iphone"}.png` });
    }
    await setListFilter(current, "Archived Only", true);
    assert.deepEqual(await rendered(), expected(4));
    assert.ok(await current.getByRole("button", { name: `${sessionName(4)}: unknown, pinned` }).isVisible());
    await revealSearch(current);
    await current.getByRole("searchbox").fill("re");
    assert.deepEqual(await rendered(), expected(3, 0, 2, 1));
    await current.getByRole("searchbox").fill("s");
    assert.deepEqual(await rendered(), expected(4, 3, 0, 2, 1));
    await current.getByRole("searchbox").clear();
    assert.deepEqual(await rendered(), expected(4));
    await current.evaluate(() => localStorage.setItem("host", "other.example"));
    await current.reload();
    await current.locator("#sessions .row").first().waitFor();
    assert.ok(await lensChecked());
    assert.deepEqual(await rendered(), expected(3, 0, 2, 1));
    await page.reload();
    assert.equal(await page.evaluate(() => localStorage.getItem("folderFirst")), null);
    await setListFilter(current, "Group by Folder", false);
    await current.reload();
    await current.locator("#sessions .row").first().waitFor();
    assert.ok(!await lensChecked());
    assert.deepEqual(await rendered(), expected(2, 1, 0, 3));
  });
}
