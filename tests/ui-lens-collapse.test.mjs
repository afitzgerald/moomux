import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { test } from "node:test";
import { gotoStoredApp, launchBrowser, dismissRefusal, revealSearch } from "./ui-browser.mjs";

test("Mac and iPhone: shared project/folder folds and device-only subheaders", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const sessions = [
    { id: "0", name: "Review terminal", project: "Moomux", folder: "Release", pinned: true },
    { id: "1", name: "Review scrollback", project: "Moomux" },
    { id: "2", name: "Review reconnect", project: "Moomux", folder: "QA" },
    { id: "3", name: "Review mobile files", project: "MergeRight", folder: "Release" },
    { id: "4", name: "Review archive", project: "MergeRight", folder: "Release", archived: true },
    { id: "5", name: "Review old docs", project: "MergeRight", folder: "Retired", archived: true },
  ];
  const cfg = { projects: { Moomux: {}, MergeRight: {} }, order: ["Moomux", "MergeRight"],
    folders: { Release: {}, QA: {}, Retired: {}, "New work": { order: 2 }, "First empty": { order: 1 } } };
  const writes = [];
  let refuse = false;
  function snapshot() {
    const member = i => {
      const { id, folder, project } = sessions[i];
      return { id, folder, project, hidden: !!cfg.folders[folder]?.collapsed };
    };
    const folder = name => ({ folder: name, collapsed: !!cfg.folders[name].collapsed });
    const rows = { Moomux: [folder("QA"), member(2), member(1), folder("Release"), member(0)],
      MergeRight: [folder("Release"), member(4), member(3), folder("Retired"), member(5)] };
    const folder_rows = [];
    for (const [name, ids] of [["Release", [4, 3, 0]], ["Retired", [5]], ["QA", [2]], ["", [1]]]) {
      if (name) folder_rows.push({ kind: "folder", ...folder(name) });
      let previousProject;
      for (const id of ids) {
        const row = member(id);
        if (previousProject !== row.project) {
          folder_rows.push({ kind: "project", folder: name, project: row.project, hidden: row.hidden });
          previousProject = row.project;
        }
        folder_rows.push({ kind: "session", ...row });
      }
    }
    return { sessions, views: {}, rows, folder_rows };
  }
  const devices = [];
  for (const desktop of [true, false]) {
    const page = await browser.newPage({ userAgent: desktop ? "Macintosh" : "iPhone",
      viewport: { width: desktop ? 960 : 393, height: 800 } });
    await page.exposeFunction("readSnapshot", snapshot);
    await page.exposeFunction("coreAction", action => {
      if (action.method === "Config") return { cfg };
      if (action.method === "Themes") return { themes: [] };
      if (action.method === "AgentOptions") return { agents: [] };
      writes.push(action);
      if (refuse) throw Error("write refused");
      if (action.method === "SetProjectCollapsed") cfg.projects[action.args.project].collapsed = action.args.on;
      else if (action.method === "SetFolderCollapsed") cfg.folders[action.args.name].collapsed = action.args.on;
      else throw Error(`Unexpected action ${action.method}`);
    });
    await page.addInitScript(desktop => {
      localStorage.setItem("host", "fixture.example");
      window.moomuxDesktop = desktop;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          window.publish = async () => args.snapshots.onmessage(await window.readSnapshot());
          await window.publish();
          return new Promise(() => {});
        }
        if (method === "session_action") {
          const result = await window.coreAction(args.action);
          if (!["Config", "Themes"].includes(args.action.method)) await window.publish();
          return result;
        }
      } } };
    }, desktop);
    await gotoStoredApp(page);
    devices.push(page);
  }
  const names = page => page.locator("#sessions .row .name").allTextContents();
  const expectNames = async (page, ...ids) => {
    const expected = ids.map(i => sessions[i].name);
    await page.waitForFunction(names =>
      JSON.stringify([...document.querySelectorAll("#sessions .row .name")].map(el => el.textContent)) === JSON.stringify(names), expected);
    assert.deepEqual(await names(page), expected);
  };
  const header = (page, kind, parent, name) => page.locator(
    `.list-disclosure[data-fold-key=${JSON.stringify(JSON.stringify([kind, parent, name]))}]`);
  for (const [index, page] of devices.entries()) {
    await page.reload();
    const other = devices[1 - index];
    await setListFilter(page, "Group by Folder", false);
    await expectNames(page, 2, 1, 0, 3);
    const project = header(page, "project", "", "Moomux");
    if (!index) {
      assert.equal(await project.evaluate(el => getComputedStyle(el.closest(".folder-action-header")).borderBottomLeftRadius), "0px");
      const nested = header(page, "folder", "Moomux", "QA");
      assert.equal(await nested.locator(".folder-icon").count(), 1);
      const pin = page.locator("#sessions .row-pin").first();
      assert.match(await pin.evaluate(el => getComputedStyle(el).maskImage), /data:image\/svg/);
      const geometry = await nested.evaluate(el => {
        const folder = el.closest(".session-folder");
        const mark = document.querySelector("#sessions > .row .agent-state");
        const child = folder.querySelector(".agent-state");
        const icon = el.querySelector(".folder-icon");
        // One column in: the folder icon takes the status column, its
        // members start under the folder name.
        const indent = mark.getBoundingClientRect().width + 4;
        return {
          border: getComputedStyle(folder).borderInlineStartWidth,
          headerAligned: Math.abs(icon.getBoundingClientRect().left - mark.getBoundingClientRect().left) < 1,
          childIndented: Math.abs(child.getBoundingClientRect().left - mark.getBoundingClientRect().left - indent) < 1,
          underName: Math.abs(child.getBoundingClientRect().left - icon.nextElementSibling.getBoundingClientRect().left) < 1,
        };
      });
      assert.deepEqual(geometry, { border: "0px", headerAligned: true, childIndented: true, underName: true });
      if (process.env.MAC_FOLDER_CAPTURE) {
        await page.emulateMedia({ colorScheme: "dark" });
        await page.screenshot({ path: process.env.MAC_FOLDER_CAPTURE });
      }
    }
    await project.click();
    await expectNames(page, 3);
    assert.equal(await project.getAttribute("aria-description"), "3 sessions hidden");
    await setListFilter(page, "Group by Folder", true);
    await expectNames(page, 3, 0, 2); // The shared project fold affects only the loose block here.
    const sub = header(page, "subheader", "Release", "Moomux");
    assert.equal(await sub.count(), 0);
    if (index) {
      await setListFilter(page, "Projects in Folders", true);
    } else {
      await page.locator("#mac-workspace-options").click();
      await page.locator("#settings").click();
      await page.locator("#settings-categories").getByRole("button", {name:"Appearance"}).click();
      await page.getByLabel("Projects in Folders").check();
      await page.getByRole("button", {name:"Done",exact:true}).click();
    }
    const before = writes.length;
    await sub.click();
    await expectNames(page, 3, 2);
    const savedSubheaders = await page.evaluate(() => JSON.parse(localStorage.getItem("folderProjectCollapsed")));
    assert.ok(savedSubheaders.includes("Release\0Moomux"));
    await page.reload();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("folderProjectCollapsed"))), savedSubheaders);
    await expectNames(page, 3, 2);
    await other.reload();
    await setListFilter(other, "Group by Folder", true);
    await expectNames(other, 3, 0, 2);
    assert.equal(writes.length, before);
    await header(page, "folder", "", "Release").click();
    await expectNames(page, 2);
    await other.evaluate(() => window.publish());
    await expectNames(other, 2);
    assert.deepEqual(await page.locator("#sessions h2 button").evaluateAll(els => els.map(el => el.ariaLabel)),
      ["Release", "QA", "First empty", "New work", "Moomux"]);
    await setListFilter(page, "Archived Only", true);
    await expectNames(page, 5);
    assert.equal(await header(page, "folder", "", "Release").getAttribute("aria-description"), "1 session hidden");
    await revealSearch(page);
    await page.getByRole("searchbox").fill("review");
    await expectNames(page, 4, 3, 0, 5, 2, 1);
    assert.equal(await header(page, "folder", "", "First empty").count(), 0);
    await page.getByRole("searchbox").clear();
    await setListFilter(page, "Archived Only", false);
    await expectNames(page, 2);
    const releaseFolder = header(page, "folder", "", "Release");
    const qaFolder = header(page, "folder", "", "QA");
    if (!index) {
      assert.deepEqual(await releaseFolder.evaluate(el => {
        const band = getComputedStyle(el.closest(".folder-action-header"));
        const label = getComputedStyle(el);
        const list = getComputedStyle(el.closest("#sessions"));
        const icon = getComputedStyle(el.querySelector(".folder-icon"));
        return {
          name: el.textContent, textTransform: label.textTransform, listFont: label.fontSize === list.fontSize,
          background: band.backgroundColor, hasIcon: icon.maskImage !== "none",
          visualCount: getComputedStyle(el, "::after").content,
        };
      }), {
        name: "Release", textTransform: "none", listFont: true,
         background: "rgba(0, 0, 0, 0)", hasIcon: true, visualCount: "none",
      });
      const mask = folder => folder.locator(".folder-icon").evaluate(el => getComputedStyle(el).maskImage);
      const toolbarMask = await page.locator("#folder-first").evaluate(el => getComputedStyle(el, "::before").maskImage);
      assert.equal(new Set([await mask(qaFolder), await mask(releaseFolder), toolbarMask]).size, 3);
      assert.equal(await releaseFolder.getAttribute("aria-description"), "2 sessions hidden");
      assert.deepEqual(await project.evaluate(el => {
        const band = getComputedStyle(el.closest(".folder-action-header"));
        return {
          textTransform: getComputedStyle(el).textTransform, radius: band.borderRadius,
          inset: band.borderBlockWidth, clip: band.backgroundClip,
          visualCount: getComputedStyle(el, "::after").content,
        };
      }), {
        textTransform: "uppercase", radius: "12px", inset: "1px", clip: "padding-box", visualCount: "none",
      });
      assert.equal(await project.getAttribute("aria-description"), "1 session hidden");
    } else {
      assert.equal(await releaseFolder.locator(".folder-icon").count(), 1); // iPhone draws the Mac's folder row too.
    }
    if (process.env.COLLAPSE_CAPTURE_DIR) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${process.env.COLLAPSE_CAPTURE_DIR}/${index ? "iphone" : "mac"}.png` });
    }
    await project.click(); // Expand the shared project from its loose block.
    await expectNames(page, 2, 1);
    await setListFilter(page, "Group by Folder", false);
    await expectNames(page, 2, 1); // Release is folded under both projects.
    const release = header(page, "folder", "MergeRight", "Release");
    refuse = true;
    await release.click();
    await dismissRefusal(page, /write refused/);
    await expectNames(page, 2, 1);
    refuse = false;
    await release.click();
    await expectNames(page, 2, 1, 0, 3);
    await setListFilter(page, "Group by Folder", true);
    await expectNames(page, 3, 2, 1); // Local subheader still folded.
    await sub.click();
    await expectNames(page, 3, 0, 2, 1);
  }
  const expected = [
    { method: "SetProjectCollapsed", args: { project: "Moomux", on: true } },
    { method: "SetFolderCollapsed", args: { name: "Release", on: true } },
    { method: "SetProjectCollapsed", args: { project: "Moomux", on: false } },
    { method: "SetFolderCollapsed", args: { name: "Release", on: false } },
    { method: "SetFolderCollapsed", args: { name: "Release", on: false } },
  ];
  assert.deepEqual(writes, [...expected, ...expected]);
});
