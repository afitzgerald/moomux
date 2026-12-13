import assert from "node:assert/strict";
import test from "node:test";
import { emulateMacMenuKeys, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

// A real repository has more than one page of history (the Mac returns 40 per page).
// The list scrolls, so the older rows must be brought into view; otherwise the click
// appears to do nothing.
const history = Array.from({ length: 100 }, (_, i) => ({
  hash: i.toString(16).padStart(40, "0"),
  parents: [(i + 1).toString(16).padStart(40, "0")],
  refs: i ? [] : ["HEAD -> refs/heads/main"],
  author: "Morgan Lee", email: "morgan@example.test",
  timestamp: String(1796313600 - i * 3600), subject: `Commit number ${i}`,
}));

test("Load older commits scrolls the new rows into view, page after page", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1260, height: 800 } });
  await page.addInitScript(({ fixture, history }) => {
    window.moomuxDesktop = window.moomuxLocalSocket = window.moomuxSandboxed = true;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage(fixture);
      if (["watch", "attach"].includes(method)) return new Promise(() => {});
      if (method === "take_pairing_links") return [];
      if (method !== "local_changes") return {};
      const { kind, offset = 0 } = args.request;
      if (kind === "working") return { ok: true, patch: "" };
      if (kind === "commit") return { ok: true, patch: "", base_commit: history[0].hash, revision: args.request.hash };
      const rows = history.slice(offset, offset + 41);
      return { commits: rows.slice(0, 40), more: rows.length > 40, basis: "History", head: history[0].hash, unpushed_base: null };
    } } };
  }, { fixture: demoBrowserFixture({ desktop: true }), history });
  await gotoStoredApp(page, { csp: true });
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  // Opening Changes can take over five seconds on a busy macOS runner. Keep the shorter timeout for the review itself.
  page.setDefaultTimeout(5000);
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByRole("button", { name: "History", exact: true }).click();
  const more = dialog.getByRole("button", { name: "Load older commits" });
  const inView = index => dialog.locator("[data-commits]").evaluate((list, index) => {
    const row = list.children[index]?.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    return Boolean(row) && row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
  }, index);
  assert.equal(await inView(40), false, "older rows are not loaded yet");
  await more.click();
  await dialog.locator(".changes-commit").nth(40).waitFor();
  assert.equal(await inView(40), true, "the first row after 40 commits is visible");
  // Selecting a row on the second page and refreshing keeps both pages and the selection.
  await dialog.getByRole("button", { name: "Commit number 45" }).click();
  await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
  await dialog.locator('.changes-commit[aria-current="true"]').getByText("Commit number 45").waitFor();
  assert.equal(await dialog.locator(".changes-commit").count(), 80);
  await more.click();
  await dialog.locator(".changes-commit").nth(80).waitFor();
  assert.equal(await inView(80), true, "the first row after 80 commits is visible");
  await more.waitFor({ state: "hidden" });
  assert.equal(await dialog.locator(".changes-commit").count(), 100);
});

// After a merge the list (--topo-order) and the dates disagree. Rows: 0 merge, 1 side branch tip
// (Jan 3), 2 its parent, 3 main-line commit (Jan 5), 4 their fork point. Rows 1 and 3 are unrelated,
// so the core orders them by date and row 1 is the older although it is listed first.
const day = n => String(Date.UTC(2026, 0, n) / 1000);
const merged = history.map(commit => ({ ...commit }));
Object.assign(merged[0], { parents: [merged[1].hash, merged[3].hash] });
Object.assign(merged[1], { parents: [merged[2].hash], timestamp: day(3) });
Object.assign(merged[2], { parents: [merged[4].hash], timestamp: day(2) });
Object.assign(merged[3], { parents: [merged[4].hash], timestamp: day(5) });

test("Mac History compares two commits with ⌘- or ⇧-click, oldest first, and a plain click leaves", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", colorScheme: "light", viewport: { width: 1260, height: 800 } });
  await page.addInitScript(({ fixture, history, patch }) => {
    window.moomuxDesktop = window.moomuxLocalSocket = window.moomuxSandboxed = true;
    window.reads = [];
    // Order the pair the way the core does: ancestry first, then committer date. Never echo the request.
    const byHash = new Map(history.map(commit => [commit.hash, commit]));
    const descends = (old, next) => {
      const todo = [next];
      while (todo.length) {
        const hash = todo.pop();
        if (hash === old) return true;
        todo.push(...(byHash.get(hash)?.parents ?? []));
      }
      return false;
    };
    const ordered = (a, b) => descends(a, b) ? [a, b] : descends(b, a) ? [b, a] :
      Number(byHash.get(b).timestamp) < Number(byHash.get(a).timestamp) ? [b, a] : [a, b];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage(fixture);
      if (["watch", "attach"].includes(method)) return new Promise(() => {});
      if (method === "take_pairing_links") return [];
      if (method !== "local_changes") return {};
      const request = args.request;
      reads.push(request);
      if (request.kind === "working") return { ok: true, patch: "" };
      if (request.kind === "commit") return { ok: true, patch: "", base_commit: history[0].hash, revision: request.hash };
      if (request.kind === "range") {
        const [base_commit, revision] = ordered(request.from, request.to);
        return { ok: true, patch, base_commit, revision };
      }
      return { commits: history.slice(0, 10), more: false, basis: "History", head: history[0].hash, unpushed_base: null };
    } } };
  }, { fixture: demoBrowserFixture({ desktop: true }), history: merged, patch: `diff --git a/notes.md b/notes.md
--- a/notes.md
+++ b/notes.md
@@ -1 +1 @@
-before the range
+after the range
diff --git a/zeta.md b/zeta.md
--- a/zeta.md
+++ b/zeta.md
@@ -1 +1 @@
-before zeta
+after zeta
` });
  await emulateMacMenuKeys(page);
  await gotoStoredApp(page, { csp: true });
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  page.setDefaultTimeout(5000);
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByRole("button", { name: "History", exact: true }).click();
  const row = n => dialog.getByRole("button", { name: new RegExp(`Commit number ${n}\\b`) });
  await row(2).click();
  await row(6).click({ modifiers: ["Meta"] });
  await dialog.locator(".changes-file", { hasText: "notes.md" }).waitFor();
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), { kind: "range", from: history[2].hash, to: history[6].hash });
  await dialog.getByText("after the range").waitFor();
  await dialog.locator("[data-basis]").getByText(`Comparing ${history[6].hash.slice(0, 10)} to ${history[2].hash.slice(0, 10)}`).waitFor();
  assert.equal(await dialog.locator("[data-compared]").count(), 2);
  // Shift-click another commit swaps the second one; the first stays the anchor.
  await row(4).click({ modifiers: ["Shift"] });
  await dialog.locator("[data-basis]").getByText(`Comparing ${history[4].hash.slice(0, 10)} to ${history[2].hash.slice(0, 10)}`).waitFor();
  if (process.env.DESKTOP_CHANGES_CAPTURE) await page.screenshot({ path: ".build/mac-compare.png" });
  await dialog.getByRole("button", { name: "Clear comparison" }).click();
  await dialog.locator("[data-basis]").getByText("History", { exact: true }).waitFor();
  assert.equal(await dialog.locator("[data-compared]").count(), 0);
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), { kind: "commit", hash: history[2].hash });
  await row(6).click({ modifiers: ["Meta"] });
  await row(3).click();
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), { kind: "commit", hash: history[3].hash });
  assert.equal(await dialog.locator("[data-compared]").count(), 0);
  // Rows 1 and 3 are listed newest first but row 1 is the older by date: the label follows the core's reply.
  await row(1).click();
  await row(3).click({ modifiers: ["Meta"] });
  await dialog.locator("[data-basis]").getByText(`Comparing ${history[1].hash.slice(0, 10)} to ${history[3].hash.slice(0, 10)}, oldest first`).waitFor();
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), { kind: "range", from: history[1].hash, to: history[3].hash });
  assert.equal(await dialog.locator("[data-compared]").count(), 2);
  // Refresh keeps the comparison and the selected file while both commits are still listed.
  await dialog.locator(".changes-file", { hasText: "zeta.md" }).click();
  await dialog.locator('.changes-file[title="zeta.md"][aria-current="true"]').waitFor();
  await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
  await dialog.locator("[data-basis]").getByText(`Comparing ${history[1].hash.slice(0, 10)} to ${history[3].hash.slice(0, 10)}, oldest first`).waitFor();
  await dialog.getByText("after the range").waitFor();
  assert.equal(await dialog.locator("[data-compared]").count(), 2);
  assert.equal((await page.evaluate(() => reads.at(-1))).kind, "range");
  assert.equal(await dialog.locator('.changes-file[title="zeta.md"]').getAttribute("aria-current"), "true");
});

test("Mac Refresh keeps a comparison whose second commit is on a Load older commits page", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  // Hashes that differ in their first characters, since the basis line shows ten of them.
  const rows = history.map((commit, i) => ({ ...commit, hash: (i + 4096).toString(16).padEnd(40, "0") }));
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1260, height: 800 } });
  await page.addInitScript(({ fixture, history }) => {
    window.moomuxDesktop = window.moomuxLocalSocket = window.moomuxSandboxed = true;
    const index = hash => history.findIndex(commit => commit.hash === hash);
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage(fixture);
      if (["watch", "attach"].includes(method)) return new Promise(() => {});
      if (method === "take_pairing_links") return [];
      if (method !== "local_changes") return {};
      const { kind, offset = 0 } = args.request;
      if (kind === "working") return { ok: true, patch: "" };
      if (kind === "commit") return { ok: true, patch: "", base_commit: history[0].hash, revision: args.request.hash };
      if (kind === "range") {
        const [older, newer] = index(args.request.from) > index(args.request.to) ? [args.request.from, args.request.to] : [args.request.to, args.request.from];
        return { ok: true, patch: "", base_commit: older, revision: newer };
      }
      const rows = history.slice(offset, offset + 41);
      return { commits: rows.slice(0, 40), more: rows.length > 40, basis: "History", head: history[0].hash, unpushed_base: null };
    } } };
  }, { fixture: demoBrowserFixture({ desktop: true }), history: rows });
  await emulateMacMenuKeys(page);
  await gotoStoredApp(page, { csp: true });
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  page.setDefaultTimeout(5000);
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByRole("button", { name: "History", exact: true }).click();
  await dialog.getByRole("button", { name: "Load older commits" }).click();
  await dialog.locator(".changes-commit").nth(40).waitFor();
  await dialog.getByRole("button", { name: /Commit number 2\b/ }).click();
  await dialog.getByRole("button", { name: /Commit number 45\b/ }).click({ modifiers: ["Meta"] });
  await dialog.locator("[data-basis]").getByText(`Comparing ${rows[45].hash.slice(0, 10)} to ${rows[2].hash.slice(0, 10)}`).waitFor();
  await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
  await dialog.locator("[data-basis]").getByText(`Comparing ${rows[45].hash.slice(0, 10)} to ${rows[2].hash.slice(0, 10)}`).waitFor();
  assert.equal(await dialog.locator("[data-compared]").count(), 2);
  assert.equal(await dialog.locator(".changes-commit").count(), 80);
});
