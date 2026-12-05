import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

const phones = {
  ios: { userAgent: "iPhone", viewport: { width: 393, height: 852 } },
  android: {
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    viewport: { width: 412, height: 892 },
  },
};
const root = "/worktrees/field-guide";
const guide = "writing/field-guide.md";
const workingFile = "writing/draft.md";
const comparisonFile = "writing/outline.md";
const head = "a".repeat(40);
const revision = "91dcfb2cc7195ca264aa823f06fcb3797fc7ef1e";
const base = "c".repeat(40);
const older = "d".repeat(40);
const fileBefore = "# A walk by the river\n\nPack a light jacket.\nMeet at the footbridge.\n";
const fileAfter = "# A walk through the woods\n\nPack a light jacket.\nMeet at the trailhead.\n";
const workingBytes = "# Unpublished notes from today\n\nBring a map instead.\n";
const commitMessage = "Move the weekend walk off the flooded river path.";
const readError = "Git could not read the worktree.";

function patch(path, hunk) {
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunk}\n`;
}

function oneLinePatch(path, before, after) {
  return patch(path, `@@ -1 +1 @@\n-${before}\n+${after}`);
}

const routeFiles = [
  "access", "arrival", "crossings", "distances", "east-gate", "landmarks", "loop", "map-legend", "parking",
  "picnic-area", "rest-stops", "route-notes", "short-loop", "signposts", "trailhead", "transit", "turns", "water",
];
const historyPatch = routeFiles.map(name => oneLinePatch(`routes/${name}.txt`, "River path", "Woodland path")).join("") +
  patch(guide, "@@ -1 +1 @@\n-# A walk by the river\n+# A walk through the woods\n" +
    "@@ -4 +4 @@\n-Meet at the footbridge.\n+Meet at the trailhead.");
const busyPaths = Array.from({ length: 24 }, (_, i) => `routes/map-${String(i + 1).padStart(2, "0")}.txt`);
// The core sends structured files with a null whole patch when parsing succeeds.
// More than 3,000 lines in aggregate, with every individual file small enough to render.
const busyFiles = busyPaths.map((path, index) => {
  const match = index === 0 || index === busyPaths.length - 1 ? "trail marker" : "waypoint";
  const lines = Array.from({ length: 125 }, (_, i) => `+${i === 0 ? match : "Coordinate"} ${i + 1}`);
  return { path, status: "modified", binary: false, additions: lines.length, deletions: 1,
    patch: `@@ -1 +1,${lines.length} @@\n-Old route\n${lines.join("\n")}` };
});

function commit(hash, subject, index, parent) {
  return { hash, subject, timestamp: String(1796284800 - index * 86400), parents: [parent],
    author: index % 2 ? "Avery Chen" : "Morgan Lee", email: "guide@example.test", refs: [] };
}

const subjects = [
  "Add a printable route map", "Fix the trailhead coordinates", "Include a shorter loop",
  "Note the winter gate hours", "Check the bus timetable", "Mark the shaded rest stops",
  "Update the picnic area map", "Add an equipment checklist", "Label the lane crossings",
  "Include a distance table",
];
const historyHashes = Array.from({ length: 40 }, (_, i) => i === 0 ? head : (i + 255).toString(16).padStart(40, "0"));
const recent = historyHashes.map((hash, i) => commit(hash, subjects[i] ?? `Update route note ${i + 1}`, i,
  historyHashes[i + 1] ?? revision));
recent[0].refs = ["HEAD -> refs/heads/field-guide"];
const historical = commit(revision, "Reroute the weekend walk", 40, base);
const firstUnpushed = recent[0];

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function openPhone(t, platform, { legacy = false, cleanAhead = false, manyFiles = false } = {}) {
  const page = await browser.newPage({ ...phones[platform], hasTouch: true, isMobile: true, colorScheme: "dark", locale: "en-US" });
  t.after(() => page.close());
  await page.clock.setFixedTime(new Date("2026-12-05T12:00:00Z"));
  await page.addInitScript(data => {
    const {
      root, guide, head, revision, base, recent, historical, older, historyPatch, commitMessage, working,
      comparisonPatch, fileBefore, fileAfter, workingBytes, legacy, cleanAhead, readError,
    } = data;
    localStorage.setItem("host", "fixture.invalid");
    const session = { id: "7", name: "Field guide", project: "Weekend walks", branch: "field-guide", worktree_path: root };
    const view = { id: "7", state: "parked", git_ok: true, dirty: !cleanAhead, unpushed: cleanAhead };
    const core = window.changesCore = { reads: [], watches: 0, legacy };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      switch (method) {
        case "watch":
          core.watches++;
          args.snapshots.onmessage({ sessions: [session], views: { 7: view } });
          return new Promise((_, reject) => { core.disconnect = () => reject("Disconnected"); });
        case "take_pairing_links": return [];
        case "local_changes":
          core.reads.push({ method, args });
          throw Error("The phone cannot read Git locally.");
        case "session_action": break;
        default: return;
      }
      const action = args.action;
      const request = action.args?.request;
      switch (action.method) {
        case "Config": return { cfg: { projects: { "Weekend walks": {} } } };
        case "Themes": return { themes: [] };
        case "WorktreeStatus": return { ok: true, dirty: view.dirty, unpushed: view.unpushed };
        case "ChangeSummary": return { ok: true, files: view.dirty ? 1 : 0, commits: view.unpushed ? 1 : 0 };
        case "Diff":
          core.reads.push(action);
          return { ok: true, base: "main", commit: older, patch: comparisonPatch };
        case "ReadFile":
          core.reads.push(action);
          return { path: action.args.path, data: btoa(workingBytes) };
        case "ReadBaseFile": {
          core.reads.push(action);
          const { path, commit } = action.args;
          if (path !== guide || ![base, revision].includes(commit)) throw Error("Revision unavailable.");
          return { ok: true, commit, data: btoa(commit === base ? fileBefore : fileAfter) };
        }
        case "Changes": break;
        default: return {};
      }
      core.reads.push(action);
      const unsupported = core.legacy;
      if (core.holdNext) {
        core.holdNext = false;
        await new Promise(resolve => { core.release = resolve; });
      }
      if (unsupported) throw 'unknown method "Changes"';
      if (request.kind === core.fail) throw readError;
      switch (request.kind) {
        case "working":
          return { ok: true, ...working, truncated: false, base_commit: head, revision: null };
        case "history":
          if (request.offset && (request.head !== head || request.offset !== recent.length)) throw Error("History revision is no longer available.");
          return { commits: request.offset ? [historical] : recent, more: !request.offset, basis: "Branch history",
            head, unpushed_base: null };
        case "unpushed":
          return { commits: [recent[0]], more: false, basis: "Compared with upstream",
            head, unpushed_base: { kind: "upstream", hashes: revision } };
        case "commit":
          if (request.hash !== revision) throw Error("Commit unavailable.");
          return { ok: true, patch: historyPatch, truncated: false, revision, base_commit: base, message: commitMessage };
        case "context":
          if (request.path !== guide || request.old_path !== guide || request.base !== base) throw Error("Context unavailable.");
          return { before: fileBefore, after: request.revision === revision ? fileAfter : workingBytes };
        default:
          throw Error(`Unexpected Changes request: ${request.kind}`);
      }
    } } };
  }, {
    root, guide, head, revision, base, recent, historical, older, historyPatch, commitMessage, fileBefore, fileAfter,
    workingBytes, legacy, cleanAhead, readError,
    working: manyFiles ? { patch: null, hunkwork_files: busyFiles } :
      { patch: cleanAhead ? "" : oneLinePatch(workingFile, "Draft outline", "Unpublished notes from today") },
    comparisonPatch: oneLinePatch(comparisonFile, "Short outline", "Outline with landmarks"),
  });
  await gotoStoredApp(page, { csp: true });
  page.setDefaultTimeout(5000);
  await page.getByRole("button", { name: "Field guide: parked", exact: true }).tap();
  const actions = page.getByRole("button", { name: "Actions…", exact: true });
  const sheet = page.getByRole("dialog", { name: "Changes", exact: true });
  const button = name => sheet.getByRole("button", { name, exact: true });
  async function open() {
    await actions.tap();
    await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
  }
  const reads = () => page.evaluate(() => changesCore.reads);
  return { page, sheet, button, actions, open, reads };
}

const changes = request => ({ method: "Changes", args: { id: "7", request } });
const diff = { method: "Diff", args: { id: "7" } };
const fileRow = path => `Show diff for ${path}`;

async function capture(page, platform) {
  if (!process.env.MOBILE_CHANGES_CAPTURE) return;
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator(":popover-open, input:focus").count(), 0);
  await page.screenshot({ path: `.build/phone-${platform}.png`, animations: "disabled" });
}

// Playwright runs the phone webview bundle. Drive Android's browser navigation
// instead of invoking a Changes handler so Back crosses the app boundary.
function systemBack(page) {
  return page.evaluate(() => history.back());
}

const focused = element => element.evaluate(el => el === document.activeElement);

function scrollPosition(row) {
  return row.evaluate(el => {
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const { overflowY } = getComputedStyle(parent);
      if (/(auto|scroll)/.test(overflowY) && parent.scrollHeight > parent.clientHeight) return parent.scrollTop;
    }
    return 0;
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: parked Changes opens immediately and reads only the chosen comparison`, async t => {
    const { page, sheet, button, actions, open, reads } = await openPhone(t, platform);
    const sources = sheet.getByRole("navigation", { name: "Review source" });
    assert.deepEqual(await reads(), []);
    await page.evaluate(() => { changesCore.holdNext = true; });
    await open();
    await sheet.getByText("Loading…", { exact: true }).waitFor();
    assert.deepEqual(await reads(), [changes({ kind: "working" })]);
    await page.evaluate(() => changesCore.release());
    await button(fileRow(workingFile)).waitFor();
    await sources.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
    assert.deepEqual(await reads(), [changes({ kind: "working" })]);

    await sources.getByRole("button", { name: "History", exact: true }).tap();
    const newest = sheet.getByRole("button", { name: /Add a printable route map/ });
    await newest.waitFor();
    await sources.getByRole("button", { name: "History", pressed: true }).waitFor();
    await newest.getByText("Morgan Lee · 2 days ago", { exact: true }).waitFor();
    const sourceButtons = sources.getByRole("button");
    assert.deepEqual(await sourceButtons.allTextContents(), ["Working tree", "Unpushed", "History"]);
    assert.ok(await sourceButtons.evaluateAll(buttons => buttons.every(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })), "each source button must be visible and usable in the History list");
    assert.equal(await sheet.locator(".diff-lines").count(), 0);
    const initial = [changes({ kind: "working" }), changes({ kind: "history", offset: 0 })];
    assert.deepEqual(await reads(), initial);
    if (platform === "ios") await capture(page, platform);

    await button("Load older commits").tap();
    const selected = sheet.getByRole("button", { name: /Reroute the weekend walk/ });
    await selected.waitFor();
    const paged = [...initial, changes({ kind: "history", offset: 40, head })];
    assert.deepEqual(await reads(), paged);
    await selected.scrollIntoViewIfNeeded();
    const commitScroll = await scrollPosition(selected);
    assert.ok(commitScroll > 0, "the paged commit was reached by scrolling");
    await selected.tap();
    await sheet.getByText(commitMessage, { exact: true }).waitFor();
    await sheet.getByText(`${revision.slice(0, 12)} · Morgan Lee · last mo.`, { exact: true }).waitFor();
    const committed = [...paged, changes({ kind: "commit", hash: revision })];
    assert.deepEqual(await reads(), committed);
    const selectedFile = button(fileRow(guide));
    await selectedFile.waitFor();
    assert.equal(await button(fileRow(workingFile)).count(), 0);
    if (platform === "android") await capture(page, platform);
    await selectedFile.scrollIntoViewIfNeeded();
    const fileScroll = await scrollPosition(selectedFile);
    assert.ok(fileScroll > 0, "the selected file was reached by scrolling");
    await selectedFile.tap();
    const patchRegion = sheet.getByRole("region", { name: `Changes in ${guide}`, exact: true });
    await patchRegion.getByText("# A walk through the woods", { exact: true }).waitFor();
    assert.deepEqual(await reads(), committed);

    await patchRegion.getByRole("button", { name: "Show 2 unchanged lines", exact: true }).tap();
    await patchRegion.getByText("Pack a light jacket.", { exact: true }).waitFor();
    const withContext = [...committed, changes({ kind: "context", base, revision, path: guide, old_path: guide })];
    assert.deepEqual(await reads(), withContext);

    const more = button("More");
    await more.tap();
    await button("Show Rendered, Before and After").tap();
    const preview = page.getByRole("dialog", { name: guide, exact: true });
    await preview.getByRole("heading", { name: "A walk by the river", exact: true }).waitFor();
    await preview.getByRole("heading", { name: "A walk through the woods", exact: true }).waitFor();
    assert.doesNotMatch(await preview.innerText(), /Unpublished notes/);
    const markdownReads = await reads();
    for (const read of markdownReads.slice(withContext.length)) {
      if (read.method === "Changes") assert.deepEqual(read, withContext.at(-1));
      else {
        assert.equal(read.method, "ReadBaseFile", "historical Markdown must never read the working tree");
        assert.ok([base, revision].includes(read.args.commit));
        assert.deepEqual(read, { method: "ReadBaseFile", args: { id: "7", path: guide, commit: read.args.commit } });
      }
    }
    await preview.getByRole("button", { name: "‹ Changes", exact: true }).tap();
    assert.ok(await focused(more));

    if (platform === "android") await systemBack(page);
    else await button("Back to changed files").tap();
    await selectedFile.waitFor();
    assert.ok(await focused(selectedFile));
    assert.ok(Math.abs(await scrollPosition(selectedFile) - fileScroll) <= 2);

    if (platform === "android") await systemBack(page);
    else await button("Back to commits").tap();
    await selected.waitFor();
    assert.ok(await focused(selected));
    assert.ok(Math.abs(await scrollPosition(selected) - commitScroll) <= 2);

    if (platform === "android") await systemBack(page);
    else await button("Back from changes").tap();
    await sheet.waitFor({ state: "hidden" });
    assert.ok(await focused(actions));
    assert.deepEqual(await reads(), markdownReads);
  });
}

test("iPhone starts on Unpushed only when the session is known to be clean and ahead", async t => {
  const { page, sheet, open, reads } = await openPhone(t, "ios", { cleanAhead: true });
  const sources = sheet.getByRole("navigation", { name: "Review source" });
  await open();
  await sheet.getByRole("button", { name: new RegExp(firstUnpushed.subject) }).waitFor();
  await sources.getByRole("button", { name: "Unpushed", pressed: true }).waitFor();
  assert.deepEqual(await reads(), [changes({ kind: "unpushed", offset: 0 })]);
  await sources.getByRole("button", { name: "Working tree", exact: true }).tap();
  await sources.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
  await page.waitForFunction(() => changesCore.reads.length >= 2);
  assert.deepEqual(await reads(), [changes({ kind: "unpushed", offset: 0 }), changes({ kind: "working" })]);
});

test("Android keeps ordinary errors on the selected source and opens Compare branch explicitly", async t => {
  const { page, sheet, button, open, reads } = await openPhone(t, "android");
  await page.evaluate(() => { changesCore.fail = "working"; });
  await open();
  await sheet.getByText(readError, { exact: false }).waitFor();
  const working = changes({ kind: "working" });
  assert.deepEqual(await reads(), [working]);
  await page.evaluate(() => { changesCore.fail = null; });
  await button("Refresh Changes").tap();
  await button(fileRow(workingFile)).waitFor();
  assert.deepEqual(await reads(), [working, working]);

  await button("More").tap();
  await button("Compare branch").tap();
  await button(fileRow(comparisonFile)).waitFor();
  assert.equal(await button(fileRow(workingFile)).count(), 0);
  await button(fileRow(comparisonFile)).tap();
  await sheet.getByRole("region", { name: `Changes in ${comparisonFile}` })
    .getByText("Outline with landmarks", { exact: true }).waitFor();
  assert.deepEqual(await reads(), [working, working, diff]);
});

for (const platform of Object.keys(phones)) {
  test(`${platform}: the legacy comparison is reused until the connection changes`, async t => {
    const { page, sheet, button, open, reads } = await openPhone(t, platform, { legacy: true });
    const working = changes({ kind: "working" });
    await open();
    await button(fileRow(comparisonFile)).waitFor();
    assert.deepEqual(await reads(), [working, diff]);
    assert.equal(await button("Working tree").count(), 0);
    assert.equal(await button("History").count(), 0);
    await button("Refresh Changes").tap();
    await page.waitForFunction(() => changesCore.reads.length === 3);
    assert.deepEqual(await reads(), [working, diff, diff]);
    await button("Back from changes").tap();
    await sheet.waitFor({ state: "hidden" });
    await open();
    await button(fileRow(comparisonFile)).waitFor();
    assert.deepEqual(await reads(), [working, diff, diff, diff]);
    await button("Back from changes").tap();
    await sheet.waitFor({ state: "hidden" });
    await page.evaluate(() => {
      changesCore.legacy = false;
      changesCore.disconnect();
    });
    await page.waitForFunction(() => changesCore.watches === 2);
    await open();
    await button(fileRow(workingFile)).waitFor();
    assert.deepEqual(await reads(), [working, diff, diff, diff, working]);
  });
}

test("iPhone mounts the selected patch lazily and Find jumps to a distant file without mounting the full list", async t => {
  const { sheet, button, open, reads } = await openPhone(t, "ios", { manyFiles: true });
  await open();
  const first = busyPaths[0], middle = busyPaths[12], last = busyPaths.at(-1);
  await button(fileRow(last)).waitFor();
  const patches = sheet.locator(".diff-lines");
  assert.equal(await patches.count(), 0);
  const region = path => sheet.getByRole("region", { name: `Changes in ${path}`, exact: true });
  await button(fileRow(first)).tap();
  await region(first).waitFor();
  assert.equal(await region(middle).count(), 0);
  assert.equal(await region(last).count(), 0);
  assert.ok(await patches.count() <= 5);
  await button("Next file").tap();
  await region(busyPaths[1]).waitFor();
  await button("Previous file").tap();

  await button("More").tap();
  await sheet.getByRole("group", { name: "File review options" }).getByRole("button", { name: "Find", exact: true }).tap();
  await sheet.getByRole("searchbox", { name: "Find in changes" }).fill("trail marker");
  await sheet.getByText("1 of 2", { exact: true }).waitFor();
  assert.equal(await region(last).count(), 0, "indexing does not mount the distant match");
  await button("Next Match").tap();
  await sheet.getByText("2 of 2", { exact: true }).waitFor();
  await region(last).locator("mark.current-match").waitFor();
  assert.equal(await region(middle).count(), 0);
  assert.ok(await patches.count() < busyPaths.length / 2);
  assert.deepEqual(await reads(), [changes({ kind: "working" })]);
});
