import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { engine, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const viewports = { iPhone: { width: 393, height: 852 }, Android: { width: 412, height: 892 } };
const phones = Object.fromEntries(phoneUserAgents.map(([name, userAgent]) =>
  [name === "iPhone" ? "ios" : "android", { userAgent, viewport: viewports[name] }]));
const root = "/worktrees/field-guide";
const guide = "writing/field-guide.md";
const workingFile = "writing/draft.md";
const comparisonFile = "writing/outline.md";
const head = "a".repeat(40);
const revision = "91dcfb2cc7195ca264aa823f06fcb3797fc7ef1e";
const base = "c".repeat(40);
const older = "d".repeat(40);
const fileBefore = "# A walk by the river\n\nPack a light jacket.\nMeet at the footbridge.\n";
const fileAfter = "# A walk through the woods\n\nPack a light jacket.\nMeet at the trailhead.\n\n" +
  Array.from({ length: 32 }, (_, i) => `## Waypoint ${i + 1}\n\nFollow the marked trail through the woods.`).join("\n\n");
const workingBytes = "# Unpublished notes from today\n\nBring a map instead.\n";
const commitMessage = "Move the weekend walk off the flooded river path.";
const wideLine = Array.from({ length: 30 }, (_, i) => `waypoint${i + 1}`).join(" ");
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

async function openPhone(t, platform, { legacy = false, cleanAhead = false, manyFiles = false, wide = false, merged = false } = {}) {
  // After a merge the list (topo order) and the dates disagree: rows 1 and 3 are unrelated and row 1 is the older by date.
  const day = n => String(Date.UTC(2026, 0, n) / 1000);
  const listed = !merged ? recent : recent.map((row, i) => ({ ...row, ...[
    { parents: [recent[1].hash, recent[3].hash] },
    { parents: [recent[2].hash], timestamp: day(3) },
    { parents: [recent[4].hash], timestamp: day(2) },
    { parents: [recent[4].hash], timestamp: day(5) },
  ][i] }));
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
    const core = window.changesCore = { reads: [], watches: 0, legacy, empty: cleanAhead ? ["working"] : ["unpushed"] };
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
          if (core.combined && path === guide && [head, revision].includes(commit))
            return { ok: true, commit, data: btoa(commit === head ? "Finished route\n" : "Original route\n") };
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
      if (request.kind === core.holdSource) {
        await new Promise(resolve => { core.releaseSource = resolve; });
      }
      if (unsupported) throw 'unknown method "Changes"';
      if (request.kind === core.fail) throw readError;
      // A core older than the two-commit request.
      if (request.kind === "range" && core.noRange) throw "Unknown changes request.";
      if (core.empty.includes(request.kind)) return request.kind === "working"
        ? { ok: true, patch: "" } : { commits: [], more: false };
      switch (request.kind) {
        case "working":
          return { ok: true, ...working, supports_ignored: core.supportsIgnored,
            ...(request.include_ignored ? { patch: working.patch.replaceAll("draft.md", "draft.local.md") + working.patch } : {}),
            truncated: false, base_commit: head, revision: null };
        case "history":
          if (request.offset && (request.head !== head || request.offset !== recent.length)) throw Error("History revision is no longer available.");
          return { commits: request.offset ? [historical] : recent, more: !request.offset, basis: "Branch history",
            head, unpushed_base: null };
        case "unpushed":
          return { commits: core.combined ? [recent[0], { ...recent[1], parents: [revision] }] : [recent[0]], more: false, basis: "Compared with upstream",
            head, unpushed_base: { kind: "upstream", hashes: revision } };
        case "commit":
          if (core.combined) return {
            ok: true, revision: request.hash, base_commit: request.hash === head ? recent[1].hash : revision,
            hunkwork_files: [{ path: guide, status: "modified", patch: "@@ -1 +1 @@\n-First draft\n+Second draft" }],
          };
          if (request.hash !== revision) throw Error("Commit unavailable.");
          return { ok: true, patch: historyPatch, truncated: false, revision, base_commit: base, message: commitMessage };
        case "range":
          if (![request.from, request.to].every(hash => /^[0-9a-f]{40}$/.test(hash))) throw Error("Invalid commit ID.");
          // Order the pair as the core does: ancestry first, then committer date. Never echo the request.
          const byHash = new Map([...recent, historical].map(row => [row.hash, row]));
          const descends = (old, next) => {
            const todo = [next];
            while (todo.length) {
              const hash = todo.pop();
              if (hash === old) return true;
              todo.push(...(byHash.get(hash)?.parents ?? []));
            }
            return false;
          };
          const { from, to } = request;
          const swapped = descends(from, to) ? false : descends(to, from) ? true : Number(byHash.get(to).timestamp) < Number(byHash.get(from).timestamp);
          return { ok: true, patch: historyPatch, truncated: false, base_commit: swapped ? to : from, revision: swapped ? from : to };
        case "context":
          if (request.path !== guide || request.old_path !== guide || request.base !== base) throw Error("Context unavailable.");
          return { before: fileBefore, after: request.revision === revision ? fileAfter : workingBytes };
        default:
          throw Error(`Unexpected Changes request: ${request.kind}`);
      }
    } } };
  }, {
    root, guide, head, revision, base, recent: listed, historical, older, historyPatch, commitMessage, fileBefore, fileAfter,
    workingBytes, legacy, cleanAhead, readError,
    working: manyFiles ? { patch: null, hunkwork_files: busyFiles } : wide ? { patch:
      oneLinePatch(workingFile, "Draft outline", wideLine) + oneLinePatch(comparisonFile, "Short outline", "Outline") } :
      { patch: oneLinePatch(workingFile, "Draft outline", "Unpublished notes from today") },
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
const firstPageReads = ["working", "unpushed", "history"].map(kind =>
  changes(kind === "working" ? { kind } : { kind, offset: 0 }));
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
  test(`${platform}: show ignored files in Working tree`, async t => {
    const { page, button, open } = await openPhone(t, platform);
    await page.evaluate(() => { changesCore.supportsIgnored = true; });
    await open();
    const ignored = button(fileRow("writing/draft.local.md"));
    await button(fileRow(workingFile)).waitFor();
    assert.equal(await ignored.count(), 0);
    await page.evaluate(() => { changesCore.holdNext = true; });
    await button("Refresh Changes").tap();
    await page.waitForFunction(() => !!changesCore.release);
    await button("History").tap();
    await button("Working tree").tap();
    await button("Show ignored files").tap();
    await ignored.waitFor();
    await page.evaluate(() => changesCore.release());
    await button("History").tap();
    await button("Working tree").tap();
    await ignored.waitFor();
    await button(fileRow(workingFile)).waitFor();
    await button("Show ignored files").tap();
    await ignored.waitFor({ state: "detached" });
  });

  test(`${platform}: review all unpushed changes and return to commits`, async t => {
    const { page, sheet, button, open, reads } = await openPhone(t, platform, { cleanAhead: true });
    await page.evaluate(() => { changesCore.combined = true; });
    await open();
    await button("All changes").tap();
    await button(fileRow(guide)).waitFor();
    assert.deepEqual((await reads()).at(-1), changes({ kind: "range", from: revision, to: head }));
    await sheet.getByRole("heading", { name: "All unpushed changes" }).waitFor();
    if (process.env.UNPUSHED_CAPTURE && platform === "ios") {
      for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `.build/p${engine[0]}-${colorScheme[0]}.png` });
      }
    }
    await button(fileRow(guide)).tap();
    await button("Back to changed files").tap();
    await page.evaluate(() => { changesCore.noRange = true; });
    await button("Refresh Changes").tap();
    await sheet.locator("[data-list-path]").first().getByText("field-guide.md").waitFor();
    await button(fileRow(guide)).tap();
    await sheet.getByText("Finished route", { exact: true }).waitFor();
    await button("Back to changed files").tap();
    await button("Back to commits").tap();
    assert.ok(await focused(button("All changes")));
    await button("History").tap();
    assert.equal(await button("All changes").count(), 0);
  });

  test(`${platform}: the first patch opens while History is still loading`, async t => {
    const { page, sheet, button, open } = await openPhone(t, platform);
    await page.evaluate(() => { changesCore.holdSource = "history"; });
    await open();
    await button(fileRow(workingFile)).tap();
    const patch = sheet.getByRole("region", { name: `Changes in ${workingFile}`, exact: true });
    await patch.waitFor();
    const original = await patch.elementHandle();
    await page.evaluate(() => changesCore.releaseSource());
    await page.waitForFunction(() => !document.querySelector("#diff-refresh").disabled);
    assert.ok(await original.evaluate(el => el.isConnected), "late history does not rebuild the open patch");
    await button("Back to changed files").tap();
    await button("History").waitFor();
  });

  test(`${platform}: parked Changes opens immediately and only offers sources with content`, async t => {
    const { page, sheet, button, actions, open, reads } = await openPhone(t, platform);
    const sources = sheet.getByRole("navigation", { name: "Review source" });
    assert.deepEqual(await reads(), []);
    await page.evaluate(() => { changesCore.holdNext = true; });
    await open();
    await sheet.getByText("Loading…", { exact: true }).waitFor();
    assert.deepEqual(await reads(), [firstPageReads[0]]);
    await page.evaluate(() => changesCore.release());
    await button(fileRow(workingFile)).waitFor();
    await sources.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
    assert.deepEqual(await reads(), firstPageReads);
    assert.equal(await sources.getByRole("button", { name: "Unpushed" }).count(), 0);
    assert.equal(await button("Bookmarked files").count(), 0);
    await capture(page, `${platform}-sources`);

    await sources.getByRole("button", { name: "History", exact: true }).tap();
    const newest = sheet.getByRole("button", { name: /Add a printable route map/ });
    await newest.waitFor();
    await sources.getByRole("button", { name: "History", pressed: true }).waitFor();
    await newest.getByText("Morgan Lee · 2 days ago", { exact: true }).waitFor();
    const sourceButtons = sources.getByRole("button");
    assert.deepEqual(await sourceButtons.allTextContents(), ["Working tree", "History"]);
    assert.ok(await sourceButtons.evaluateAll(buttons => buttons.every(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })), "each source button must be visible and usable in the History list");
    assert.equal(await sheet.locator(".diff-lines").count(), 0);
    const initial = firstPageReads;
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
    await sheet.evaluate(dialog => { dialog.scrollTop += 40; });
    const patchScroll = await scrollPosition(patchRegion);
    assert.ok(patchScroll > 0);
    await more.tap();
    await button("Show Rendered, Before and After").tap();
    const preview = page.getByRole("dialog", { name: guide, exact: true });
    await preview.getByRole("heading", { name: "A walk through the woods", exact: true }).waitFor();
    assert.ok(await preview.getByRole("button", { name: "After", pressed: true }).isVisible());
    assert.equal(await preview.getByRole("heading", { name: "A walk by the river" }).count(), 0);
    assert.deepEqual(await preview.boundingBox(), { x: 0, y: 0, ...viewports[platform === "ios" ? "iPhone" : "Android"] });
    if (process.env.MARKDOWN_SHOTS) await page.screenshot({ path: `${process.env.MARKDOWN_SHOTS}/md-${platform}.png` });
    await preview.getByRole("heading", { name: "Waypoint 32" }).scrollIntoViewIfNeeded();
    assert.ok(await preview.locator(".file-reader-body").evaluate(body => body.scrollTop > 0));
    await preview.getByRole("button", { name: "Before" }).tap();
    await preview.getByRole("heading", { name: "A walk by the river", exact: true }).waitFor();
    assert.ok(await preview.getByRole("button", { name: "Before", pressed: true }).isVisible());
    assert.equal(await preview.getByRole("heading", { name: "A walk through the woods" }).count(), 0);
    await preview.getByRole("button", { name: "After" }).tap();
    await preview.getByRole("heading", { name: "Waypoint 32" }).scrollIntoViewIfNeeded();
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
    if (platform === "android") await systemBack(page);
    else await preview.getByRole("button", { name: "Back to diff", exact: true }).tap();
    await patchRegion.waitFor();
    assert.ok(Math.abs(await scrollPosition(patchRegion) - patchScroll) <= 2);
    assert.ok(await focused(more));
    await more.tap();
    await button("Open working-tree file").tap();
    const file = page.getByRole("dialog", { name: guide, exact: true });
    await file.getByText("Unpublished notes from today", { exact: false }).waitFor();
    assert.deepEqual(await file.boundingBox(), { x: 0, y: 0, ...viewports[platform === "ios" ? "iPhone" : "Android"] });
    await file.getByRole("button", { name: "Back to diff" }).tap();
    assert.ok(Math.abs(await scrollPosition(patchRegion) - patchScroll) <= 2);
    assert.ok(await focused(more));
    const fileReads = [...markdownReads, { method: "ReadFile", args: { id: "7", path: `${root}/${guide}` } }];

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
    assert.deepEqual(await reads(), fileReads);
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: Compare commits reads the changes between two commits, oldest first`, async t => {
    const { page, sheet, button, open, reads } = await openPhone(t, platform);
    await open();
    await button("History").tap();
    await button("Compare commits").tap();
    await sheet.getByText("Choose two commits to compare.", { exact: true }).waitFor();
    // Tap the newer commit first: the request keeps the tap order and the core's reply orders the pair.
    await sheet.getByRole("button", { name: /Add a printable route map/ }).tap();
    await sheet.getByText("Choose the second commit.", { exact: true }).waitFor();
    if (platform === "ios") { await page.emulateMedia({ colorScheme: "light" }); await capture(page, "ios-picking"); }
    await sheet.getByRole("button", { name: /Check the bus timetable/ }).tap();
    await button(fileRow(guide)).waitFor();
    assert.deepEqual((await reads()).at(-1), changes({ kind: "range", from: recent[0].hash, to: recent[4].hash }));
    await sheet.getByText(`${recent[4].hash.slice(0, 12)} to ${recent[0].hash.slice(0, 12)}`).waitFor();
    await page.emulateMedia({ colorScheme: "light" });
    await capture(page, `${platform}-compare`);
    // Back returns to the list, still comparing; Back again leaves the mode and a tap opens one commit.
    await button("Back to commits").tap();
    await button("Cancel compare").waitFor();
    await button("Back from changes").tap();
    await button("Compare commits").waitFor();
    await sheet.getByRole("button", { name: /Fix the trailhead coordinates/ }).tap();
    await sheet.getByRole("heading", { name: "Fix the trailhead coordinates" }).waitFor();
    assert.equal((await reads()).at(-1).args.request.kind, "commit");
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: Compare commits after a merge follows the core's order, not the list's`, async t => {
    const { sheet, button, open, reads } = await openPhone(t, platform, { merged: true });
    await open();
    await button("History").tap();
    await button("Compare commits").tap();
    // Row 3 is listed after row 1, yet it is the newer commit by date.
    await sheet.getByRole("button", { name: /Note the winter gate hours/ }).tap();
    await sheet.getByRole("button", { name: /Fix the trailhead coordinates/ }).tap();
    await button(fileRow(guide)).waitFor();
    assert.deepEqual((await reads()).at(-1), changes({ kind: "range", from: recent[3].hash, to: recent[1].hash }));
    await sheet.getByText(`${recent[1].hash.slice(0, 12)} to ${recent[3].hash.slice(0, 12)}`).waitFor();
    assert.equal(await sheet.getByText(/did not confirm the requested commit/).count(), 0);
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: a core without two-commit compare explains it and hides Compare commits`, async t => {
    const { page, sheet, button, open } = await openPhone(t, platform);
    await open();
    await page.evaluate(() => { changesCore.noRange = true; });
    await button("History").tap();
    await button("Compare commits").tap();
    await sheet.getByRole("button", { name: /Add a printable route map/ }).tap();
    await sheet.getByRole("button", { name: /Check the bus timetable/ }).tap();
    await sheet.getByText("The Moomux core on this computer can’t compare two commits yet. Update it there to use Compare commits.").waitFor();
    assert.equal(await sheet.getByText("Unknown changes request.").count(), 0);
    await button("Back to commits").tap();
    await sheet.getByRole("button", { name: /Fix the trailhead coordinates/ }).waitFor();
    assert.equal(await button("Compare commits").count(), 0);
    assert.equal(await button("Cancel compare").count(), 0);
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: Compare branch from History shows the branch comparison, not a commit list`, async t => {
    const { page, sheet, button, open } = await openPhone(t, platform);
    await open();
    await button("History").tap();
    await sheet.getByRole("button", { name: /Add a printable route map/ }).waitFor();
    await button("More").tap();
    await button("Compare branch").tap();
    await button(fileRow(comparisonFile)).waitFor();
    await sheet.getByRole("heading", { name: "Compare branch", exact: true }).waitFor();
    assert.equal(await sheet.getByRole("button", { name: /Add a printable route map/ }).isVisible(), false);
    assert.equal(await button(fileRow(workingFile)).count(), 0);
    assert.equal(await sheet.locator('[data-phone-source][aria-pressed="true"]').count(), 0);
  });
}

for (const platform of Object.keys(phones)) {
  test(`${platform}: Compare branch chosen while History is still loading opens the comparison`, async t => {
    const { page, sheet, button, open } = await openPhone(t, platform);
    await page.evaluate(() => { changesCore.holdSource = "history"; });
    await open();
    await button(fileRow(workingFile)).waitFor();
    await button("More").tap();
    await button("Compare branch").tap();
    await button(fileRow(comparisonFile)).waitFor();
    await sheet.getByRole("heading", { name: "Compare branch", exact: true }).waitFor();
    // The late History read must not replace the comparison.
    await page.evaluate(() => changesCore.releaseSource());
    await page.waitForFunction(() => !document.querySelector("#diff-refresh").disabled);
    await button(fileRow(comparisonFile)).waitFor();
    assert.equal(await button(fileRow(workingFile)).count(), 0);
    await sheet.getByRole("heading", { name: "Compare branch", exact: true }).waitFor();
    // The reads that finished meanwhile still feed the source buttons, and Refresh keeps them.
    await sheet.getByRole("navigation", { name: "Review source" }).getByRole("button", { name: "History" }).waitFor();
    await button("Refresh Changes").tap();
    await button(fileRow(comparisonFile)).waitFor();
    await sheet.getByRole("navigation", { name: "Review source" }).getByRole("button", { name: "History" }).waitFor();
  });
}

test("iPhone starts on Unpushed when clean and ahead and refresh restores a newly available source", async t => {
  const { page, sheet, open, reads } = await openPhone(t, "ios", { cleanAhead: true });
  const sources = sheet.getByRole("navigation", { name: "Review source" });
  await open();
  await sheet.getByRole("button", { name: new RegExp(firstUnpushed.subject) }).waitFor();
  await sources.getByRole("button", { name: "Unpushed", pressed: true }).waitFor();
  const unpushedFirst = [firstPageReads[1], firstPageReads[0], firstPageReads[2]];
  assert.deepEqual(await reads(), unpushedFirst);
  assert.equal(await sources.getByRole("button", { name: "Working tree" }).count(), 0);
  await page.evaluate(() => { changesCore.empty = ["unpushed"]; });
  await sheet.getByRole("button", { name: "Refresh Changes" }).tap();
  await sources.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
  assert.equal(await sources.getByRole("button", { name: "Unpushed" }).count(), 0);
  assert.deepEqual(await reads(), [...unpushedFirst, ...unpushedFirst]);

  await page.evaluate(() => { changesCore.empty = ["working", "unpushed", "history"]; });
  await sheet.getByRole("button", { name: "Refresh Changes" }).tap();
  await sheet.getByText("No working-tree edits or commits.").waitFor();
  assert.equal(await sources.count(), 0);
});

test("Android reports an unavailable source and opens Compare branch explicitly", async t => {
  const { page, sheet, button, open, reads } = await openPhone(t, "android");
  await page.evaluate(() => { changesCore.fail = "working"; });
  await open();
  await sheet.getByText(readError, { exact: false }).waitFor();
  assert.deepEqual(await reads(), firstPageReads);
  await page.evaluate(() => { changesCore.fail = null; });
  await button("Refresh Changes").tap();
  await button("Working tree").tap();
  await button(fileRow(workingFile)).waitFor();
  const refreshed = [...firstPageReads, firstPageReads[2], firstPageReads[0], firstPageReads[1]];
  assert.deepEqual(await reads(), refreshed);

  await button("More").tap();
  await button("Compare branch").tap();
  await button(fileRow(comparisonFile)).waitFor();
  assert.equal(await button(fileRow(workingFile)).count(), 0);
  await button(fileRow(comparisonFile)).tap();
  await sheet.getByRole("region", { name: `Changes in ${comparisonFile}` })
    .getByText("Outline with landmarks", { exact: true }).waitFor();
  assert.deepEqual(await reads(), [...refreshed, diff]);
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
    assert.deepEqual(await reads(), [working, diff, diff, diff, ...firstPageReads]);
  });

  test(`${platform}: visible patches load without moving the reader or mounting the full list`, async t => {
    const { page, sheet, button, open, reads } = await openPhone(t, platform, { manyFiles: true });
    await open();
    const first = busyPaths[0], second = busyPaths[1], middle = busyPaths[12], last = busyPaths.at(-1);
    await button(fileRow(last)).waitFor();
    const patches = sheet.locator(".diff-lines");
    assert.equal(await patches.count(), 0);
    const region = path => sheet.getByRole("region", { name: `Changes in ${path}`, exact: true });
    await button(fileRow(first)).tap();
    await region(first).waitFor();
    assert.equal(await region(middle).count(), 0);
    assert.equal(await region(last).count(), 0);
    assert.ok(await patches.count() <= 5);
    await button("More").tap();
    await sheet.getByRole("group", { name: "File review options" }).getByRole("button", { name: "Find", exact: true }).tap();
    const search = sheet.getByRole("searchbox", { name: "Find in changes" });
    await search.fill("trail marker");
    await sheet.getByText("1 of 2", { exact: true }).waitFor();
    assert.equal(await region(last).count(), 0, "indexing does not mount the distant match");
    const position = await sheet.evaluate((dialog, path) => {
      const upcoming = dialog.querySelector(`[data-review-path="${path}"]`);
      const offset = dialog.querySelector("#diff-heading").getBoundingClientRect().bottom + 240;
      dialog.scrollTop += upcoming.getBoundingClientRect().top - offset;
      return dialog.scrollTop;
    }, second);
    await region(second).waitFor();
    assert.equal(await sheet.evaluate(dialog => dialog.scrollTop), position);
    assert.equal(await sheet.locator(".reader-current").getAttribute("data-review-path"), first);
    await search.blur();
    await capture(page, `${platform}-diff`);
    await button("Next Match").tap();
    await sheet.getByText("2 of 2", { exact: true }).waitFor();
    await region(last).locator("mark.current-match").waitFor();
    assert.equal(await region(middle).count(), 0);
    assert.ok(await patches.count() < busyPaths.length / 2);
    assert.deepEqual(await reads(), firstPageReads);
  });
}

// Bookmarks and wrapping share the desktop Changes storage keys.
for (const [name] of phoneUserAgents) {
  const platform = name === "iPhone" ? "ios" : "android";
  test(`${name}: Changes bookmarks files and wraps lines like the desktop`, async t => {
    const { page, sheet, open } = await openPhone(t, platform, { wide: true });
    await open();
    const list = sheet.locator("#diff-list");
    const star = path => list.getByRole("button", { name: `Bookmark ${path}`, exact: true });
    await star(workingFile).waitFor();
    await star(workingFile).tap();
    await star(workingFile).and(page.locator('[aria-pressed="true"]')).waitFor();
    const stored = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
    const [key, value] = Object.entries(stored).find(([k]) => k.startsWith("desktopDiffBookmarks:"));
    assert.ok(key.includes("/worktrees/field-guide"));
    assert.deepEqual(JSON.parse(value), [workingFile]);

    await list.getByRole("button", { name: "Bookmarked files", exact: true }).tap();
    await list.getByRole("button", { name: fileRow(comparisonFile), exact: true }).waitFor({ state: "hidden" });
    await list.getByRole("button", { name: fileRow(workingFile), exact: true }).waitFor();

    await list.getByRole("button", { name: fileRow(workingFile), exact: true }).tap();
    const code = sheet.locator(".diff-code").last();
    await code.waitFor();
    const whiteSpace = () => code.evaluate(el => getComputedStyle(el).whiteSpace);
    assert.equal(await whiteSpace(), "pre");
    await sheet.getByRole("button", { name: "More", exact: true }).tap();
    await sheet.getByLabel("Wrap lines").check();
    assert.equal(await whiteSpace(), "pre-wrap");
    assert.equal(await page.evaluate(() => localStorage.getItem("desktopDiffWrapLines")), "true");
    assert.ok(await code.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "wrapped lines must not scroll sideways");
    if (platform === "ios" && process.env.PHONE_BOOKMARKS_SHOT) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: process.env.PHONE_BOOKMARKS_SHOT, animations: "disabled" });
    }

    // A fresh phone view reads both settings back.
    await page.reload();
    await page.getByRole("button", { name: "Field guide: parked", exact: true }).tap();
    await open();
    await list.getByRole("button", { name: "Bookmarked files", exact: true }).tap();
    await star(workingFile).waitFor();
    assert.equal(await star(comparisonFile).count(), 0);
    await list.getByRole("button", { name: "Bookmarked files", exact: true }).tap();
    await star(comparisonFile).waitFor();
    await list.getByRole("button", { name: "Bookmarked files", exact: true }).tap();
    await star(workingFile).tap();
    await star(comparisonFile).waitFor();
    assert.equal(await list.getByRole("button", { name: "Bookmarked files", exact: true }).count(), 0);
  });
}
