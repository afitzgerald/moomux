import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { dismissRefusal, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { setListFilter } from "./ui-list-filter-controls.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

const desktops = [["Mac", "Macintosh"], ["Windows", "Windows NT 10.0"], ["Ubuntu", "X11; Ubuntu; Linux x86_64"]];

// Hold each write until the test releases it. Watch and Config can catch up separately.
async function open(t, platform, userAgent) {
  const desktop = desktops.some(([name]) => name === platform);
  const page = await browser.newPage({ userAgent, hasTouch: !desktop, isMobile: !desktop,
    viewport: { width: desktop ? 960 : 393, height: 800 } });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  await page.addInitScript(desktop => {
    localStorage.setItem("host", "fixture.example");
    window.moomuxDesktop = desktop;
    const sessions = [
      { id: "1", name: "Fix checkout", project: "Store", folder: "Release" },
      { id: "2", name: "Update help", project: "Store" },
      { id: "3", name: "Ship update", project: "Release", folder: "Release" },
    ];
    const cfg = { projects: { Store: { collapsed: true }, Release: {} }, order: ["Store", "Release"],
      folders: { Release: { collapsed: false } } };
    window.writes = [];
    window.reads = 0;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        window.publish = (collapsed = cfg.folders.Release.collapsed) => {
          const header = { folder: "Release", collapsed };
          const [first, loose, last] = sessions.map(s => ({ ...s, kind: "session", hidden: !!s.folder && collapsed }));
          args.snapshots.onmessage({ sessions, views: {},
            rows: { Store: [header, first, loose], Release: [header, last] },
            folder_rows: [{ ...header, kind: "folder" }, first, last, loose] });
        };
        publish();
        return new Promise(() => {});
      }
      if (method !== "session_action") return;
      const { method: action, args: data } = args.action;
      if (action === "Config") {
        reads++;
        if (window.failRead) throw Error("Config unavailable");
        const reply = structuredClone({ cfg });
        if (window.holdRead) await new Promise(resolve => { window.finishRead = resolve; });
        return reply;
      }
      if (action === "Themes") return { themes: [] };
      if (action === "AgentOptions") return { agents: [] };
      if (!["SetProjectCollapsed", "SetFolderCollapsed"].includes(action)) throw Error(action);
      writes.push(args.action);
      await new Promise((resolve, reject) => {
        window.finishWrite = ok => ok ? resolve() : reject(Error("write refused"));
      });
      const target = action === "SetProjectCollapsed" ? cfg.projects[data.project] : cfg.folders[data.name];
      target.collapsed = data.on;
    } } };
  }, desktop);
  await gotoStoredApp(page);
  const list = page.locator("#sessions");
  const project = list.locator('h2 .list-disclosure[aria-label="Store"]');
  await list.locator('h2 .list-disclosure[aria-label="Store"][aria-expanded=false]').waitFor();
  const rows = () => list.locator(".row .name").allTextContents();
  const click = button => desktop ? button.click() : button.tap();
  const finish = ok => page.evaluate(ok => finishWrite(ok), ok);
  return { page, list, project, rows, click, finish };
}

for (const [platform, userAgent] of [...desktops, ...phoneUserAgents]) {
  test(`${platform}: project and folder clicks update every heading before the core saves them`, async t => {
    const { page, list, project, rows, click, finish } = await open(t, platform, userAgent);
    const folders = list.locator("h3 .list-disclosure");
    const all = ["Fix checkout", "Update help", "Ship update"];
    await click(project);
    assert.deepEqual(await rows(), all);
    await click(folders.first());
    assert.deepEqual(await rows(), ["Update help"]);
    assert.deepEqual(await folders.evaluateAll(els => els.map(el => [el.ariaExpanded, el.getAttribute("aria-description")])),
      [["false", "1 session hidden"], ["false", "1 session hidden"]]);
    assert.equal(await list.locator(".list-disclosure:disabled").count(), 0);
    // The project called Release is independent of the folder with the same name.
    assert.equal(await list.locator('h2 .list-disclosure[aria-label="Release"]').getAttribute("aria-expanded"), "true");
    await page.evaluate(() => publish());
    assert.deepEqual(await rows(), ["Update help"]);
    await click(folders.last());
    assert.deepEqual(await rows(), all);
    assert.equal(await page.evaluate(() => writes.length), 1, "only the first write has reached the core");
    await finish(true);
    await page.waitForFunction(() => writes.length === 2);
    await finish(true);
    await page.waitForFunction(() => writes.length === 3);
    await page.evaluate(() => publish());
    assert.deepEqual(await rows(), all, "the earlier save cannot undo the last click");
    await finish(false);
    await dismissRefusal(page, /write refused/);
    assert.deepEqual(await rows(), ["Update help"]);
    assert.equal(await page.evaluate(() => reads), 2, "one Config read after the burst of clicks");
    assert.deepEqual(await page.evaluate(() => writes), [
      { method: "SetProjectCollapsed", args: { project: "Store", on: false } },
      { method: "SetFolderCollapsed", args: { name: "Release", on: true } },
      { method: "SetFolderCollapsed", args: { name: "Release", on: false } },
    ]);

    await click(project);
    assert.deepEqual(await rows(), []);
    await finish(false);
    await dismissRefusal(page, /write refused/);
    assert.deepEqual(await rows(), ["Update help"]);
  });

  test(`${platform}: a folder stays folded across grouping changes and a late Watch update`, async t => {
    const { page, list, click, rows, finish } = await open(t, platform, userAgent);
    await setListFilter(page, "Group by Folder", true);
    const folder = list.locator('h2 .list-disclosure[aria-label="Release"]');
    await click(folder);
    assert.deepEqual(await rows(), []);
    assert.equal(await folder.getAttribute("aria-description"), "2 sessions hidden");
    await setListFilter(page, "Group by Folder", false);
    assert.deepEqual(await rows(), []);
    await page.evaluate(() => { window.holdRead = true; });
    await finish(true);
    await page.waitForFunction(() => window.finishRead);
    await page.evaluate(() => publish(false));
    assert.deepEqual(await rows(), []);
    await page.evaluate(() => finishRead());
    assert.deepEqual(await rows(), [], "the pre-save Watch snapshot cannot override a fresh Config");
    await page.evaluate(() => publish(false));
    assert.deepEqual(await rows(), [], "a stale snapshot can also arrive after Config");
    await page.evaluate(() => publish());
    await page.evaluate(() => publish(false));
    assert.deepEqual(await rows(), ["Ship update"], "a later change from another device still applies");
  });
}

test("Mac: a saved project survives a failed Config read and a refused second click", async t => {
  const { page, project, rows, finish } = await open(t, "Mac", "Macintosh");
  await page.evaluate(() => { window.failRead = true; });
  await project.click();
  await finish(true);
  await page.waitForFunction(() => reads === 2);
  assert.deepEqual(await rows(), ["Fix checkout", "Update help", "Ship update"]);

  await project.click();
  assert.deepEqual(await rows(), ["Ship update"]);
  await finish(false);
  await dismissRefusal(page, /write refused/);
  assert.deepEqual(await rows(), ["Fix checkout", "Update help", "Ship update"]);
});

test("Windows: clicks during a slow Config read share one fresh read", async t => {
  const { page, project, rows, finish } = await open(t, "Windows", "Windows NT 10.0");
  await page.evaluate(() => { window.holdRead = true; });
  await project.click();
  await finish(true);
  await page.waitForFunction(() => window.finishRead);
  for (const expanded of ["false", "true", "false"]) {
    await project.click();
    assert.equal(await project.getAttribute("aria-expanded"), expanded);
    await finish(true);
  }
  await page.evaluate(() => finishRead());
  await page.waitForFunction(() => reads >= 3);
  assert.deepEqual(await rows(), ["Ship update"], "the earlier Config cannot reopen the project");
  await page.evaluate(() => { window.holdRead = false; finishRead(); });
  assert.equal(await page.evaluate(() => reads), 3);
  assert.deepEqual(await rows(), ["Ship update"]);
});
