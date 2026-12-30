import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { emulateMacMenuKeys, engine, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture, installDemoBrowser } from "./ui-demo-browser.mjs";

const hashes = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
const commits = ["Make retry delays predictable", "Improve connection error messages", "Add transport configuration"]
  .map((subject, index) => ({ subject, hash: hashes[index], author: "Morgan Lee",
    email: "morgan@example.test", timestamp: String(1796313600 - index * 9600) }));
const older = ["Merge connection diagnostics", "Record why a connection failed", "Keep retry defaults near their tests", "Test failed DNS lookups"]
  .map((subject, index) => ({ subject, hash: ["d", "e", "f", "1"][index].repeat(40), author: "Avery Chen",
    timestamp: String(1796284800 - index * 4400) }));
Object.assign(commits[0], { parents: [older[0].hash, commits[1].hash],
  refs: ["HEAD -> refs/heads/connection-retries", "refs/heads/main"] });
Object.assign(commits[1], { parents: [older[1].hash], refs: ["refs/remotes/origin/error-messages"] });
older[0].parents = [older[2].hash, older[3].hash];
older[1].parents = [older[2].hash];
older[2].parents = older[3].parents = [commits[2].hash];
older[2].refs = ["tag: refs/tags/v1.2.0"];
const firstPage = [...commits.slice(0, 2), ...older.slice(0, 2)];
const secondPage = [...older.slice(2), commits[2]];
const previousDelay = `  const delay = baseDelay * attempt; /* ${"previous retry delay ".repeat(5).trimEnd()} */`;
const updatedDelay = `  const delay = Math.min(exponential + jitter, maxDelay); /* bounded retry delay ${"重試延遲".repeat(20)} */`;
const transportPatch = `diff --git a/src/transport/retry.ts b/src/transport/retry.ts
--- a/src/transport/retry.ts
+++ b/src/transport/retry.ts
@@ -10,6 +10,8 @@ export function retryDelay(attempt: number) {
   const baseDelay = 250;
   const maxDelay = 10_000;
${" "}
-${previousDelay}
-  return Math.min(delay, maxDelay);
+  const exponential = baseDelay * 2 ** attempt;
+  const jitter = Math.random() * baseDelay;
+${updatedDelay}
+  return Math.round(delay);
 }
@@ -31,4 +33,4 @@ export const defaults = {
-  retries: 3,
-  retryOnTimeout: false,
+  retries:  3,
+  retryOnTimeout: true,
   reportFailure: true,
 };
`;
const notesPatch = `diff --git a/docs/retries.md b/docs/retries.md
new file mode 100644
--- /dev/null
+++ b/docs/retries.md
@@ -0,0 +1,2 @@
+# Retrying a connection
+Transient connection failures are retried.
`;
const before = Array.from({ length: 180 }, (_, i) => `// unchanged line ${i + 1}`);
before.splice(9, 6, "  const baseDelay = 250;", "  const maxDelay = 10_000;", "",
  previousDelay, "  return Math.min(delay, maxDelay);", "}");
before.splice(30, 4, "  retries: 3,", "  retryOnTimeout: false,", "  reportFailure: true,", "};");
const after = before.slice();
after.splice(30, 2, "  retries:  3,", "  retryOnTimeout: true,");
after.splice(12, 2, "  const exponential = baseDelay * 2 ** attempt;", "  const jitter = Math.random() * baseDelay;",
  updatedDelay, "  return Math.round(delay);");
const context = { before: before.join("\n") + "\n", after: after.join("\n") + "\n" };

test("desktop shows the working patch before History and keeps the open review", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const fixture = demoBrowserFixture({ desktop: true });
  for (const [platform, userAgent] of [["mac", "Macintosh"], ["windows", "Windows NT 10.0"], ["ubuntu", "X11; Linux x86_64"]]) {
    await t.test(platform, async t => {
      const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
      t.after(() => page.close());
      await page.addInitScript(({ fixture, notesPatch, firstPage }) => {
        window.moomuxDesktop = window.moomuxLocalSocket = window.moomuxSandboxed = true;
        window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
          if (method === "watch") args.snapshots.onmessage(fixture);
          if (method === "watch" || method === "attach") return new Promise(() => {});
          if (method === "take_pairing_links") return [];
          if (method !== "local_changes") return {};
          if (args.request.kind === "working") return { ok: true, patch: notesPatch };
          if (args.request.kind === "history") await new Promise(resolve => { window.releaseHistory = resolve; });
          return { commits: firstPage, basis: "Branch history", more: false };
        } } };
      }, { fixture, notesPatch, firstPage });
      await gotoStoredApp(page, { csp: true });
      page.setDefaultTimeout(5000);
      await page.locator('#sessions .row[data-session-id="0"]').click();
      await page.getByRole("button", { name: "Changes", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
      const row = dialog.locator('.changes-file[title="docs/retries.md"]');
      await dialog.locator("[data-diff]").getByText("Transient connection failures are retried.").waitFor();
      const original = await row.elementHandle();
      if (process.env.DESKTOP_CHANGES_CAPTURE) {
        await page.screenshot({ path: `.build/${platform}-diff.png` });
      }
      await page.evaluate(() => window.releaseHistory());
      await dialog.getByRole("button", { name: "History", exact: true }).waitFor();
      assert.ok(await original.evaluate(el => el.isConnected), "late history does not rebuild Changes");
    });
  }
});

test("desktop review streams file diffs and reveals verified working-tree and commit context", async t => {
  const browser = await launchBrowser({ showScrollbars: Boolean(process.env.DESKTOP_CHANGES_CAPTURE) });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", colorScheme: "dark", viewport: { width: 1260, height: 800 } });
  await emulateMacMenuKeys(page);
  const fixture = demoBrowserFixture({ desktop: true });
  Object.assign(fixture.sessions[0], { name: "Connection retries", branch: "connection-retries" });
  await page.addInitScript(({ fixture, commits, firstPage, secondPage, transportPatch, notesPatch, context }) => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.moomuxSandboxed = true;
    window.pendingCommit = [];
    window.contextReads = [];
    window.historyReads = [];
    window.unpushedReads = [];
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText(text) { window.copiedPath = text; },
    } });
    window.sourceAvailability = { working: true, unpushed: true, history: true };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage(fixture);
      if (["watch", "attach"].includes(method)) return new Promise(() => {});
      if (method === "take_pairing_links") return [];
      if (method === "session_action") return {};
      if (method !== "local_changes") return;
      const request = args.request;
      if (sourceAvailability[request.kind] === false) return request.kind === "working"
        ? { ok: true, patch: "" } : { commits: [], more: false };
      switch (request.kind) {
        case "working": return { ok: true, patch: window.workingPatchOverride ?? transportPatch + notesPatch, base_commit: commits[2].hash };
        case "unpushed":
          unpushedReads.push(request);
          return {
            commits: request.offset ? [secondPage[0]] : commits.slice(0, 2),
            basis: "Compared with upstream",
            more: !request.offset,
            head: commits[0].hash,
            unpushed_base: { kind: "upstream", hashes: commits[2].hash },
          };
        case "history":
          historyReads.push(request);
          return { commits: request.offset ? secondPage : firstPage,
            basis: "Branch history", more: !request.offset, head: commits[0].hash };
        case "commit": return new Promise(resolve => pendingCommit.push(resolve));
        case "context":
          contextReads.push(request);
          if (window.contextError) throw Error(window.contextError);
          return window.contextOverride || context;
      }
    } } };
  }, { fixture, commits, firstPage, secondPage, transportPatch, notesPatch, context });
  await gotoStoredApp(page, { csp: true });
  page.setDefaultTimeout(5000);
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  const diff = dialog.locator("[data-diff]");
  const layout = dialog.getByRole("combobox", { name: "Diff layout" });
  const wrap = dialog.getByRole("checkbox", { name: "Wrap lines" });
  const whitespace = dialog.getByRole("checkbox", { name: "Ignore whitespace" });
  const retries = dialog.locator('.changes-file[title="docs/retries.md"]');
  const retry = dialog.locator('.changes-file[title="src/transport/retry.ts"]');
  await Promise.all([
    retries.waitFor(),
    diff.locator(".changes-stream-heading").getByText("docs/retries.md").waitFor(),
    diff.locator(".changes-stream-heading").getByText("src/transport/retry.ts").waitFor(),
    diff.locator(".syntax-keyword").first().waitFor(),
  ]);
  assert.deepEqual(await Promise.all([
    layout.inputValue(), wrap.isChecked(), whitespace.isChecked(),
    diff.evaluate(el => getComputedStyle(el).getPropertyValue("--diff-font-size")),
  ]), ["split", false, false, "12px"]);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await mkdir(".build", { recursive: true });
    await page.screenshot({ path: ".build/changes-defaults.png" });
    await page.emulateMedia({ colorScheme: "light" });
    await page.screenshot({ path: ".build/changes-defaults-light.png" });
    await page.emulateMedia({ colorScheme: "dark" });
  }
  await wrap.check();
  const folder = dialog.getByRole("button", { name: "src/transport", exact: true });
  const fileOptions = dialog.getByRole("button", { name: "File list options" });
  const chooseFileOption = async name => {
    await fileOptions.click();
    await dialog.getByRole("button", { name, exact: true }).click();
  };
  await chooseFileOption("Collapse all folders");
  assert.deepEqual(await Promise.all([retry.isHidden(), retries.isHidden()]), [true, true]);
  await chooseFileOption("Expand all folders");
  assert.deepEqual(await Promise.all([retry.isVisible(), retries.isVisible()]), [true, true]);
  await chooseFileOption("Flat list");
  assert.ok(await folder.isHidden());
  assert.ok(await retry.getByText("src/transport/retry.ts", { exact: true }).isVisible());
  await retry.click({ button: "right" });
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await dialog.getByRole("button", { name: "Copy path" }).waitFor();
    await page.screenshot({ path: `.build/changes-file-menu-${engine}.png` });
  }
  await dialog.getByRole("button", { name: "Copy path" }).click();
  assert.equal(await page.evaluate(() => window.copiedPath), "src/transport/retry.ts");
  await chooseFileOption("Flat list");
  await folder.click();
  assert.ok(await retry.isHidden());
  await folder.click();
  await retry.click();
  assert.equal(await retry.getAttribute("aria-current"), "true");
  await diff.evaluate(el => { el.scrollTop = 0; });
  await page.waitForFunction(() => document.querySelector('[title="docs/retries.md"]').getAttribute("aria-current") === "true");
  await page.keyboard.press("Alt+ArrowDown");
  assert.equal(await retry.getAttribute("aria-current"), "true");
  await page.keyboard.press("Meta+h");
  assert.equal(await retries.getAttribute("aria-current"), "true");
  await page.keyboard.press("Meta+l");
  assert.equal(await retry.getAttribute("aria-current"), "true");
  await page.keyboard.press("Meta+k");
  assert.equal(await dialog.locator("[data-hunk-count]").textContent(), "1 of 2");
  await page.keyboard.press("Meta+k");
  assert.equal(await dialog.locator("[data-hunk-count]").textContent(), "2 of 2");
  await page.keyboard.press("Meta+j");
  await page.keyboard.press("Meta+j");
  assert.equal(await retries.getAttribute("aria-current"), "true");
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/changes-active.png" });
  }
  await page.keyboard.press("Alt+ArrowDown");
  await diff.evaluate(el => { el.scrollTop += 70; });
  const pinned = dialog.locator("[data-pinned-file]");
  await pinned.getByText("src/transport/retry.ts", { exact: true }).waitFor();
  assert.equal((await pinned.boundingBox()).y, (await diff.boundingBox()).y);
  await pinned.getByRole("button", { name: "Collapse file" }).click();
  assert.ok(await dialog.getByRole("button", { name: "Expand file" }).isEnabled());
  await dialog.getByRole("button", { name: "Expand file" }).click();
  await page.keyboard.press("Meta+Shift+b");
  assert.equal(await dialog.getByRole("button", { name: "Bookmark file" }).getAttribute("aria-pressed"), "true");
  await chooseFileOption("Only bookmarked files");
  assert.deepEqual(await Promise.all([retries.isHidden(), retry.isVisible()]), [true, true]);
  await chooseFileOption("All files");
  await dialog.getByRole("button", { name: "Bookmark docs/retries.md", exact: true }).click();
  await chooseFileOption("Only bookmarked files");
  await page.keyboard.press("Alt+ArrowUp");
  assert.equal(await retries.getAttribute("aria-current"), "true");
  await page.keyboard.press("Meta+Shift+b");
  assert.ok(await retries.isHidden());
  assert.equal(await retry.getAttribute("aria-current"), "true");
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/changes-bookmarks.png" });
  }
  await page.keyboard.press("Meta+Shift+b");
  await retries.waitFor();
  await fileOptions.click();
  assert.equal(await dialog.getByRole("button", { name: "Only bookmarked files" }).count(), 0);
  await page.keyboard.press("Escape");
  await retry.click();
  await page.keyboard.press("Meta+Shift+b");
  await page.keyboard.press("Meta+=");
  assert.equal(await diff.evaluate(el => getComputedStyle(el).getPropertyValue("--diff-font-size")), "13px");
  assert.equal(await retry.evaluate(el => getComputedStyle(el).fontSize), "12px");
  assert.equal(await folder.evaluate(el => getComputedStyle(el).fontSize), "12px");
  for (let step = 0; step < 4; step++) await page.keyboard.press("Meta+=");
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/changes-zoom.png" });
  }
  await page.keyboard.press("Meta+-");
  assert.equal(await diff.evaluate(el => getComputedStyle(el).getPropertyValue("--diff-font-size")), "16px");
  await page.keyboard.press("Meta+0");
  assert.equal(await retry.evaluate(el => getComputedStyle(el).fontSize), "12px");
  await wrap.uncheck();
  assert.ok(await diff.evaluate(el => el.scrollWidth === el.clientWidth));
  const leftRail = dialog.getByRole("region", { name: "Scroll left diff pane horizontally" });
  const rightRail = dialog.getByRole("region", { name: "Scroll right diff pane horizontally" });
  const leftCode = diff.locator('.diff-code').filter({ hasText: "previous retry delay" });
  const rightCode = diff.locator('.diff-code').filter({ hasText: "bounded retry delay" });
  const scrollLeft = locator => locator.evaluate(el => el.scrollLeft);
  await leftRail.evaluate(el => { el.scrollLeft = 75; });
  await page.waitForFunction(() => [...document.querySelectorAll(".diff-code")]
    .some(cell => cell.textContent.includes("previous retry delay") && cell.scrollLeft === 75));
  assert.equal(await scrollLeft(rightCode), 0);
  await rightCode.hover();
  await page.mouse.wheel(110, 0);
  await page.waitForFunction(() => [...document.querySelectorAll(".diff-code")]
    .some(cell => cell.textContent.includes("bounded retry delay") && cell.scrollLeft === 110));
  const shortRightCode = diff.locator('[data-stream-side="RIGHT"] .diff-code').filter({ hasText: "return Math.round(delay);" });
  assert.deepEqual(await Promise.all([rightRail, leftCode, shortRightCode, diff].map(scrollLeft)), [110, 75, 110, 0]);
  await rightRail.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await page.waitForFunction(() => [...document.querySelectorAll(".diff-code")].some(cell =>
    cell.textContent.includes("重試延遲") && cell.scrollWidth - cell.clientWidth - cell.scrollLeft <= 2));
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await diff.evaluate(el => { el.scrollTop += 45; });
    await pinned.getByText("src/transport/retry.ts", { exact: true }).waitFor();
    await page.screenshot({ path: ".build/changes-wide-text.png" });
  }
  await wrap.check();
  assert.deepEqual(await Promise.all([
    leftRail.isHidden(), rightRail.isHidden(), diff.evaluate(el => el.scrollWidth === el.clientWidth),
  ]), [true, true, true]);
  const code = () => diff.locator(".diff-row.added .diff-code").allTextContents();
  assert.ok((await code()).includes("  retries:  3,"));
  await whitespace.check();
  assert.ok(!(await code()).includes("  retries:  3,"));
  assert.ok((await code()).includes("  retryOnTimeout: true,"));
  await whitespace.uncheck();
  await page.keyboard.press("Meta+Alt+s");
  assert.ok(await dialog.getByRole("region", { name: "Changed files" }).isHidden());
  await page.keyboard.press("Meta+Alt+s");
  assert.ok(await retry.isVisible());
  await page.keyboard.press("Meta+f");
  const find = dialog.getByRole("searchbox", { name: "Find in diff" });
  await find.fill("jitter");
  await page.keyboard.press("Meta+g");
  assert.equal(await diff.locator("mark.current-match").first().textContent(), "jitter");
  await page.keyboard.press("Meta+Shift+g");
  await find.fill("Transient connection");
  await page.keyboard.press("Meta+g");
  assert.equal(await retries.getAttribute("aria-current"), "true");
  assert.equal((await diff.locator("mark.current-match").allTextContents()).join(""), "Transient connection");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+ArrowDown");
  const gap = count => diff.getByRole("button", { name: `Show ${count} unchanged lines`, exact: true });
  await gap(15).click();
  await diff.getByText("// unchanged line 16", { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => contextReads[0].base), hashes[2]);

  await diff.getByRole("button", { name: "Show 20 unchanged lines below the previous hunk" }).click();
  await diff.getByText("// unchanged line 54", { exact: true }).first().waitFor();
  assert.equal(await diff.getByText("// unchanged line 55", { exact: true }).count(), 0);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/context-reveal.png" });
  }
  await diff.getByRole("button", { name: "Show 100 of 126 unchanged lines" }).click();
  await diff.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await diff.getByRole("button", { name: "Show 26 unchanged lines", exact: true }).waitFor();
  await retry.click();
  await diff.getByRole("button", { name: "Hide expanded lines" }).first().click();
  await page.keyboard.press("Meta+Shift+d");
  assert.equal(await dialog.getByRole("combobox", { name: "Diff layout" }).inputValue(), "unified");
  await diff.locator(".patch.unified").first().waitFor();
  assert.equal(await diff.getByText("// unchanged line 16", {exact:true}).count(), 0);
  await page.evaluate(context => {
    window.contextOverride = { ...context, after: context.after.replace("// unchanged line 16", "// newer edit") };
  }, context);
  await page.keyboard.press("Meta+r");
  await gap(15).click();
  await diff.getByText("These lines no longer match both sides of the diff.").waitFor();
  assert.equal(await diff.getByText("// newer edit").count(), 0);
  await page.evaluate(() => { window.contextOverride = null; });
  // A failed read is not cached: another reveal in the same file reads again.
  await page.keyboard.press("Meta+r");
  await page.evaluate(() => { window.contextError = "File is being saved."; });
  await gap(15).click();
  await diff.getByText("File is being saved.").waitFor();
  await page.evaluate(() => { window.contextError = null; });
  const failedReads = await page.evaluate(() => contextReads.length);
  await diff.getByRole("button", { name: "Show unchanged lines", exact: true }).click();
  await diff.getByRole("button", { name: "Show unchanged lines", exact: true }).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => contextReads.length), failedReads + 1);
  assert.equal(await diff.getByText("File is being saved.").count(), 1);
  await dialog.getByRole("searchbox", { name: "Filter files" }).fill("notes not present");
  await diff.getByText("No files match this filter.").waitFor();
  await dialog.getByRole("button", { name: "Unpushed" }).click();
  await dialog.getByRole("button", { name: "Load older commits" }).click();
  await dialog.getByRole("button", { name: /Keep retry defaults near their tests/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => unpushedReads.at(-1)), {
    kind: "unpushed", offset: 2, head: hashes[0],
    unpushed_base: { kind: "upstream", hashes: hashes[2] },
  });
  await dialog.getByRole("button", { name: /Improve connection error messages/ }).click();
  await page.evaluate(notesPatch => pendingCommit[1]({ ok: true, patch: notesPatch }), notesPatch);
  await diff.getByText("# Retrying a connection").waitFor();
  await page.evaluate(transportPatch => pendingCommit[0]({ ok: true, patch: transportPatch }), transportPatch);
  assert.equal(await diff.getByText("# Retrying a connection").count(), 1);
  await dialog.getByRole("button", { name: "History" }).click();
  const graph = dialog.locator(".changes-commit").first().locator("svg");
  assert.equal(await graph.locator("line").count(), 2);
  assert.ok(await dialog.locator(".changes-commit-ref.commit-head").getByText("connection-retries").isVisible());
  await dialog.getByRole("button", { name: "Load older commits" }).click();
  await dialog.locator(".changes-commit-ref.commit-tag").getByText("v1.2.0").waitFor();
  assert.deepEqual(await page.evaluate(() => historyReads.at(-1)), {
    kind: "history", offset: firstPage.length, head: hashes[0],
  });
  assert.ok(await dialog.locator(".changes-commit").nth(firstPage.length).locator("svg line").count());
  await dialog.getByRole("button", { name: /Add transport configuration/ }).click();
  await page.evaluate(({ transportPatch, hashes }) => pendingCommit[3]({
    ok: true, patch: transportPatch, base_commit: hashes[1], revision: hashes[2],
    message: "Establish defaults for the transport before turning retries on.",
  }), { transportPatch, hashes });
  await diff.locator(".patch.unified").first().waitFor();
  await dialog.getByText("Establish defaults for the transport before turning retries on.").waitFor();
  assert.match(await dialog.locator("[data-commit-metadata]").innerText(), /morgan@example\.test/);
  await gap(9).click();
  await diff.getByText("// unchanged line 1", {exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(() => [contextReads.at(-1).base, contextReads.at(-1).revision]), hashes.slice(1));
  const commitRow = dialog.locator(".changes-commit").first();
  const commitSize = await commitRow.evaluate(el => getComputedStyle(el).fontSize);
  await page.keyboard.press("Meta+=");
  assert.equal(await commitRow.evaluate(el => getComputedStyle(el).fontSize), commitSize);
  await page.keyboard.press("Meta+0");
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/history.png" });
  }
  // Refresh reloads the older page that holds the selected commit.
  const selectedSubject = () => dialog.locator('.changes-commit[aria-current="true"]').innerText();
  await page.keyboard.press("Meta+r");
  await page.waitForFunction(count => document.querySelectorAll("#desktop-changes .changes-commit").length === count,
    firstPage.length + secondPage.length);
  assert.match(await selectedSubject(), /Add transport configuration/);
  // A held arrow key loads only the commit where it stops.
  const commitReads = await page.evaluate(() => pendingCommit.length);
  await dialog.locator('.changes-commit[aria-current="true"]').focus();
  // One task, as auto-repeat sends them: three separate presses can be over 150 ms apart on a busy CI runner.
  await page.evaluate(() => {
    for (let step = 0; step < 3; step++) document.activeElement.dispatchEvent(new KeyboardEvent("keydown",
      { key: "ArrowUp", repeat: step > 0, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(count => pendingCommit.length > count, commitReads);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => pendingCommit.length), commitReads + 1);
  assert.match(await selectedSubject(), /Record why a connection failed/);
  const fileDivider = dialog.getByRole("separator", { name: "File list width" });
  const historyDivider = dialog.getByRole("separator", { name: "History height" });
  const dragDivider = async (divider, dx, dy) => {
    const box = await divider.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  const paneSize = async divider => Number(await divider.getAttribute("aria-valuenow"));
  const originalWidth = await paneSize(fileDivider);
  await dragDivider(fileDivider, 80, 0);
  assert.equal(await paneSize(fileDivider), originalWidth + 80);
  await fileDivider.press("ArrowLeft");
  const newWidth = originalWidth + 70;
  assert.equal(await paneSize(fileDivider), newWidth);
  const originalHeight = await paneSize(historyDivider);
  await dragDivider(historyDivider, 0, 60);
  assert.equal(await paneSize(historyDivider), originalHeight + 60);
  await historyDivider.press("ArrowUp");
  const newHeight = originalHeight + 50;
  assert.equal(await paneSize(historyDivider), newHeight);
  assert.deepEqual(await page.evaluate(() => [
    Number(localStorage.getItem("desktopDiffFileListWidth")), Number(localStorage.getItem("desktopDiffHistoryHeight")),
  ]), [newWidth, newHeight]);
  await fileDivider.press("Shift+ArrowRight");
  assert.equal(await paneSize(fileDivider), newWidth + 40);
  await fileDivider.press("Shift+ArrowLeft");
  assert.equal(await paneSize(fileDivider), newWidth);
  // A cancelled drag puts the size back and saves nothing.
  await fileDivider.evaluate(el => {
    const at = el.getBoundingClientRect(), x = at.x + at.width / 2, y = at.y + at.height / 2;
    const send = (type, dx) => el.dispatchEvent(new PointerEvent(type, { pointerId: 9, isPrimary: true, button: 0, clientX: x + dx, clientY: y, bubbles: true }));
    el.setPointerCapture = el.releasePointerCapture = () => {};
    send("pointerdown", 0);
    send("pointermove", 50);
    send("pointercancel", 50);
  });
  assert.equal(await paneSize(fileDivider), newWidth);
  assert.equal(await page.evaluate(() => Number(localStorage.getItem("desktopDiffFileListWidth"))), newWidth);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await historyDivider.hover();
    await page.screenshot({ path: ".build/changes-splitters.png" });
  }
  const commitList = dialog.locator("[data-commits]");
  const commitScroll = () => commitList.evaluate(el => el.scrollTop);
  await historyDivider.press("Home");
  await commitList.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await commitScroll() > 0);
  await dialog.getByRole("button", { name: "Working tree" }).click();
  await dialog.getByRole("button", { name: "History" }).click();
  assert.equal(await commitScroll(), 0);
  assert.equal(await commitList.locator(".changes-commit").first().getAttribute("aria-current"), "true");
  await dialog.getByRole("button", { name: "Load older commits" }).click();
  await commitList.locator(".changes-commit").last().getByText("Add transport configuration").waitFor();
  // The older page scrolls into view, so the click is not silent.
  assert.ok(await commitScroll() > 0);
  await dragDivider(historyDivider, 0, newHeight - 90);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.evaluate(transportPatch => pendingCommit.at(-1)({
      ok: true, patch: transportPatch, message: "Vary the delay so concurrent clients do not retry together.",
    }), transportPatch);
    await diff.locator(".patch").first().waitFor();
    await page.screenshot({ path: ".build/history-top.png" });
  }
  await page.evaluate(() => { window.sourceAvailability = { working: false, unpushed: false, history: true }; });
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await dialog.getByRole("button", { name: "History", pressed: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Working tree" }).count(), 0);
  assert.equal(await dialog.getByRole("button", { name: "Unpushed" }).count(), 0);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.evaluate(notesPatch => pendingCommit.at(-1)({ ok: true, patch: notesPatch }), notesPatch);
    await diff.getByText("# Retrying a connection").waitFor();
    await page.screenshot({ path: ".build/changes-history-only.png" });
  }
  await page.evaluate(() => { sourceAvailability.history = false; });
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await diff.getByText("No working-tree edits or commits.").waitFor();
  assert.equal(await dialog.getByRole("navigation", { name: "Review source" }).count(), 0);
  await page.evaluate(() => { sourceAvailability.working = true; });
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await dialog.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "History" }).count(), 0);
  assert.ok(await historyDivider.isHidden());
  assert.equal(await paneSize(fileDivider), newWidth);
  const deletedPatch = `diff --git a/a-obsolete.txt b/a-obsolete.txt
deleted file mode 100644
--- a/a-obsolete.txt
+++ /dev/null
@@ -1 +0,0 @@
-obsolete setting
`;
  const modifiedPatch = (path, additions, deletions) => [
    `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
    `@@ -1,${deletions} +1,${additions} @@`,
    ...Array.from({ length: deletions }, (_, i) => `-${path} previous entry ${i + 1}`),
    ...Array.from({ length: additions }, (_, i) => `+${path} entry ${i + 1}`),
    "",
  ].join("\n");
  const largePatch = modifiedPatch("b-generated.txt", 751, 750);
  const atLimitPatch = modifiedPatch("c-at-limit.txt", 750, 750);
  await page.evaluate(patch => { window.workingPatchOverride = patch; }, deletedPatch + largePatch + atLimitPatch);
  await dialog.getByRole("button", { name: "Refresh" }).click();
  const notes = diff.locator(".changes-collapsed-note");
  const deleted = notes.filter({ hasText: "Deleted file" });
  const oversized = notes.filter({ hasText: /Large diff — 1.501 changed lines/ });
  const codeLine = text => diff.locator(".diff-code").filter({ hasText: text });
  await deleted.waitFor();
  await oversized.waitFor();
  await codeLine(/^c-at-limit\.txt previous entry 1$/).waitFor();
  assert.equal(await codeLine(/^b-generated\.txt previous entry 1$/).count(), 0);
  assert.equal(await codeLine("obsolete setting").count(), 0);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await page.screenshot({ path: ".build/changes-default-collapse.png" });
  }
  await deleted.getByRole("button", { name: "Show diff" }).click();
  await codeLine("obsolete setting").waitFor();
  await oversized.getByRole("button", { name: "Show diff" }).click();
  await codeLine(/^b-generated\.txt previous entry 1$/).waitFor();
  const largeHeader = diff.locator(".changes-stream-heading").filter({ hasText: "b-generated.txt" });
  await largeHeader.getByRole("button", { name: "Collapse file" }).click();
  await oversized.waitFor();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
});

async function installRemoteChangesCore(page, { platform = "mac", legacy = false } = {}) {
  const fixture = demoBrowserFixture({ desktop: true });
  if (!legacy) Object.assign(fixture.sessions[0], { name: "Connection retries", branch: "connection-retries" });
  await page.addInitScript(({ fixture, commits, firstPage, secondPage, transportPatch, notesPatch, context, platform, legacy }) => {
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = platform !== "windows";
    localStorage.setItem("host", "127.0.0.1:52661");
    const { sessions, views, git } = fixture;
    const core = window.remoteCore = { reads: [], watches: 0, failures: [], legacy };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        core.watches++;
        args.snapshots.onmessage({ sessions, views });
        return new Promise((_, reject) => { core.disconnect = () => reject("Disconnected"); });
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") return new Promise(() => {});
      if (method === "local_changes") core.reads.push({ method });
      if (method !== "session_action") return;
      const action = args.action;
      const { id, request } = action.args || {};
      if (action.method === "Diff") core.reads.push(action);
      if (action.method !== "Changes") return git[id]?.[action.method] || {};
      core.reads.push(action);
      if (core.holdNextChanges) {
        core.holdNextChanges = false;
        return new Promise((_, reject) => { core.rejectPendingChanges = reject; });
      }
      if (core.legacy) throw 'unknown method "Changes"';
      if (core.failures.includes(request.kind)) throw "Git could not read the worktree.";
      const base = commits[2].hash;
      if (core.combined) {
        const [tip, previous, upstream] = commits;
        if (request.kind === "unpushed") return {
          commits: request.offset ? [{ ...previous, parents: [base] }] : [{ ...tip, parents: [previous.hash] }],
          more: !request.offset, head: tip.hash, unpushed_base: { kind: "upstream", hashes: base }, basis: "Compared with upstream",
        };
        if (request.kind === "range" && !core.noRange)
          return { ok: true, base_commit: base, revision: tip.hash, patch: notesPatch + transportPatch };
        if (request.kind === "commit") return request.hash === previous.hash
          ? { ok: true, revision: previous.hash, base_commit: upstream.hash, patch: notesPatch }
          : { ok: true, revision: tip.hash, base_commit: previous.hash, patch: transportPatch };
      }
      switch (request.kind) {
        case "working": return {
          ok: true, supports_ignored: core.supportsIgnored,
          ignored_paths: request.include_ignored ? [".env.local"] : [],
          patch: (core.clean ? "" : core.unborn ? notesPatch : transportPatch) +
            (request.include_ignored ? notesPatch.replaceAll("docs/retries.md", ".env.local") : ""), truncated: false,
          base_commit: core.unborn ? "4b825dc642cb6eb9a060e54bf8d69288fbee4904" : base, revision: null,
        };
        case "unpushed":
        case "history": {
          if (core.unborn) return { commits: [], more: false, basis: "No commits yet." };
          const history = request.kind === "history";
          if (!history && core.emptyUnpushed) return { commits: [], more: false };
          return {
            commits: (request.offset ? secondPage : firstPage).slice(),
            head: commits[0].hash,
            more: !request.offset,
            basis: history ? "Branch history" : "Compared with upstream",
            unpushed_base: history ? null : { kind: "upstream", hashes: base },
          };
        }
        case "commit": return { ok: true, patch: request.hash === base ? notesPatch : transportPatch,
          truncated: false, base_commit: base, revision: request.hash, message: "Bound the delay between retries." };
        case "context": return context;
        // A core older than the two-commit request refuses the unknown kind this way.
        case "range": throw "Unknown changes request.";
        default: throw Error("Unexpected Changes request.");
      }
    } } };
  }, { fixture, commits, firstPage, secondPage, transportPatch, notesPatch, context, platform, legacy });
  await gotoStoredApp(page, { csp: true });
  page.setDefaultTimeout(5000);
  await page.locator('#sessions .row[data-session-id="0"]').click();
}

for (const [name, platform, userAgent] of [["Mac", "mac", "Macintosh"], ["Windows", "windows", "Windows NT 10.0"], ["Ubuntu", "ubuntu", "X11; Linux x86_64"]]) {
  test(`${name}: diff shortcut opens built-in Changes on a remote worktree`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent });
    if (platform === "mac") await emulateMacMenuKeys(page);
    await installRemoteChangesCore(page, { platform });
    await page.locator("#desktop-changes-open").focus();
    if (platform === "mac") {
      await page.waitForFunction(() => window.menu?.actions.changes && !menu.externalDiff);
      assert.ok(await page.evaluate(() => moomuxSessionCommand("changes", menu.revision)));
    } else await page.keyboard.press("Control+d");
    await page.locator("#desktop-changes .changes-file[title='src/transport/retry.ts']").waitFor();
  });
  test(`${name}: show ignored files in Working tree`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
    await installRemoteChangesCore(page, { platform });
    await page.evaluate(() => { remoteCore.supportsIgnored = true; });
    await page.getByRole("button", { name: "Changes", exact: true }).click();
    const dialog = page.locator("#desktop-changes");
    const button = name => dialog.getByRole("button", { name, exact: true });
    const ignored = dialog.locator(".changes-file[title='.env.local']");
    await button("File list options").click();
    assert.equal(await ignored.count(), 0);
    await button("Show ignored files").click();
    await ignored.waitFor();
    assert.equal(await ignored.locator("[aria-label=ignored]").textContent(), "!");
    await dialog.locator(".changes-file[title='src/transport/retry.ts']").waitFor();
    await button("File list options").click();
    assert.equal(await button("Show ignored files").getAttribute("aria-pressed"), "true");
    if (process.env.IGNORED_CAPTURE && platform === "mac") await page.screenshot({ path: ".build/ignored.png" });
    await page.evaluate(() => { remoteCore.clean = true; });
    await button("Show ignored files").click();
    await ignored.waitFor({ state: "detached" });
    await dialog.locator("[data-diff]").getByText("No working-tree edits.").waitFor();
    await button("File list options").click();
    await button("Show ignored files").click();
    await ignored.waitFor();
    await button("History").click();
    await button("File list options").click();
    assert.equal(await button("Show ignored files").count(), 0);
  });

  test(`${name}: review all unpushed changes across pages`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
    await installRemoteChangesCore(page, { platform });
    await page.evaluate(() => { remoteCore.combined = true; });
    await page.getByRole("button", { name: "Changes", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
    const button = name => dialog.getByRole("button", { name, exact: true });
    await button("Unpushed").click();
    await button("All changes").click();
    await dialog.getByText("# Retrying a connection").waitFor();
    await dialog.locator(".changes-file[title='src/transport/retry.ts']").waitFor();
    assert.equal(await dialog.locator("[data-commits]").isVisible(), false);
    assert.deepEqual(await page.evaluate(() => remoteCore.reads.slice(-2).map(read => read.args.request)), [
      { kind: "unpushed", head: hashes[0], offset: 1, unpushed_base: { kind: "upstream", hashes: hashes[2] } },
      { kind: "range", from: hashes[2], to: hashes[0] },
    ]);
    await dialog.getByText(/2 unpushed commits/).waitFor();
    if (process.env.UNPUSHED_CAPTURE && name === "Mac") {
      for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `.build/${engine[0]}-${colorScheme[0]}.png` });
      }
    }
    // The existing remote core has commit reads but no range request.
    await page.evaluate(() => { remoteCore.noRange = true; });
    await button("Refresh").click();
    await dialog.getByText("# Retrying a connection").waitFor();
    assert.equal(await dialog.locator(".changes-file").count(), 2);
    await button("Show commits").click();
    await dialog.getByRole("button", { name: /Make retry delays predictable/ }).waitFor();
    await dialog.locator(".changes-file[title='src/transport/retry.ts']").waitFor();
    assert.equal(await dialog.locator(".changes-file").count(), 1);
    await button("History").click();
    assert.equal(await button("All changes").count(), 0);
  });
}

test("remote Changes shows raw patches, paged history and context from the session's core", async t => {
  const browser = await launchBrowser({ showScrollbars: Boolean(process.env.DESKTOP_CHANGES_CAPTURE) });
  t.after(() => browser.close());
  for (const [platform, userAgent] of [["windows", "Windows NT 10.0"], ["mac", "Macintosh"], ["ubuntu", "X11; Linux x86_64"]]) {
    await t.test(platform, async t => {
      const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
      t.after(() => page.close());
      await installRemoteChangesCore(page, { platform });
      await page.evaluate(() => { remoteCore.emptyUnpushed = true; });
      const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
      await page.getByRole("button", { name: "Changes", exact: true }).click();
      const button = name => dialog.getByRole("button", { name, exact: true });
      await dialog.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
      assert.equal(await button("Unpushed").count(), 0);
      await button("File list options").click();
      await button("Flat list").and(page.locator(":focus")).waitFor();
      assert.equal(await button("Only bookmarked files").count(), 0);
      if (process.env.DESKTOP_CHANGES_CAPTURE) {
        await mkdir(".build", { recursive: true });
        await page.screenshot({ path: `.build/changes-${platform}.png` });
      }
      await page.keyboard.press("Escape");
      await page.evaluate(() => { remoteCore.emptyUnpushed = false; });
      await button("Refresh").click();
      await button("Unpushed").waitFor();
      const diff = dialog.locator("[data-diff]");
      const path = "src/transport/retry.ts";
      const lastRead = () => page.evaluate(() => remoteCore.reads.at(-1));
      const checkContext = async revision => {
        await button("Show 15 unchanged lines").click();
        await diff.getByText("// unchanged line 16", { exact: true }).first().waitFor();
        assert.deepEqual(await lastRead(), { method: "Changes", args: { id: "0",
          request: { kind: "context", base: hashes[2], revision, path, old_path: path } } });
      };
      await checkContext(null);
      for (const kind of ["unpushed", "history"]) {
        await button(kind === "history" ? "History" : "Unpushed").click();
        await dialog.getByText("Bound the delay between retries.").waitFor();
        await checkContext(hashes[0]);
        await button("Load older commits").click();
        await dialog.getByRole("button", { name: /Add transport configuration/ }).waitFor();
        assert.deepEqual(await lastRead(), { method: "Changes", args: { id: "0", request: {
          kind, offset: firstPage.length, head: hashes[0],
          ...(kind === "unpushed" && { unpushed_base: { kind: "upstream", hashes: hashes[2] } }),
        } } });
      }
      await dialog.getByRole("button", { name: /Add transport configuration/ }).click();
      await diff.getByText("# Retrying a connection").waitFor();
      if (process.env.DESKTOP_CHANGES_CAPTURE) {
        await dialog.getByRole("button", { name: /Make retry delays predictable/ }).click();
        await diff.getByText("const exponential", { exact: false }).first().waitFor();
        await mkdir(".build", { recursive: true });
        await page.screenshot({ path: `.build/remote-${platform}.png` });
      }
      assert.equal(await page.evaluate(() => remoteCore.reads.every(call => call.method === "Changes")), true);
    });
  }
});

test("remote Changes explains a core without two-commit compare and stops offering it", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1260, height: 800 } });
  await installRemoteChangesCore(page);
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByRole("button", { name: "History", exact: true }).click();
  const rows = dialog.locator(".changes-commit");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Meta"] });
  const note = "The Moomux core on this computer can’t compare two commits yet. Update it there to use Compare commits.";
  await dialog.getByText(note).first().waitFor();
  assert.equal(await dialog.getByText("Unknown changes request.").count(), 0);
  assert.equal(await dialog.locator("[data-compared]").count(), 0);
  // The gesture is gone: another modified click reads the commit, not a range.
  await rows.nth(2).click({ modifiers: ["Meta"] });
  await dialog.getByText("Bound the delay between retries.").waitFor();
  assert.equal((await page.evaluate(() => remoteCore.reads.at(-1))).args.request.kind, "commit");
});

test("remote Changes attributes ordinary Git errors and handles an unborn repository", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await installRemoteChangesCore(page);
  await page.evaluate(() => { remoteCore.failures = ["working"]; });
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  const button = name => dialog.getByRole("button", { name, exact: true });
  await dialog.getByText("Couldn’t check: Working tree.").waitFor();
  await dialog.getByRole("button", { name: "Unpushed", pressed: true }).waitFor();
  await button("History").waitFor();

  await page.evaluate(() => { remoteCore.failures = ["working", "history", "unpushed"]; });
  await button("Refresh").click();
  await dialog.getByText("Couldn’t check: Working tree, Unpushed, History.").waitFor();
  assert.equal(await button("File list options").count(), 0);
  assert.equal(await dialog.getByRole("searchbox", { name: "Filter files" }).count(), 0);
  assert.equal(await page.evaluate(() => remoteCore.reads.every(call => call.method === "Changes")), true);

  await page.evaluate(() => {
    remoteCore.failures = [];
    remoteCore.unborn = true;
    remoteCore.reads.length = 0;
  });
  await button("Refresh").click();
  await dialog.locator("[data-diff]").getByText("# Retrying a connection").waitFor();
  assert.equal(await button("Unpushed").count(), 0);
  assert.equal(await button("History").count(), 0);
  assert.equal(await button("Load older commits").count(), 0);
  assert.deepEqual(await page.evaluate(() => remoteCore.reads.map(({ method, args }) => [method, args.request])), [
    ["Changes", { kind: "working" }], ["Changes", { kind: "unpushed", offset: 0 }], ["Changes", { kind: "history", offset: 0 }],
  ]);
});

test("an older core gets one Changes request per connection and serves Diff on every open or refresh", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await installRemoteChangesCore(page, { legacy: true });
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByText(/Comparison provided by the connected computer/).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Unpushed" }).count(), 0);
  await dialog.locator('.changes-file[title="bench/render.toml"]').click();
  await dialog.locator(".patch .added .diff-code").getByText("frames = 120", { exact: true }).waitFor();
  const reads = () => page.evaluate(() => remoteCore.reads.map(call => call.method));
  const comparison = dialog.getByText(/Comparison provided by the connected computer/);
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await comparison.waitFor();
  assert.deepEqual((await reads()).slice(-2), ["Diff", "Diff"]);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await comparison.waitFor();
  assert.equal((await reads()).filter(name => name === "Changes").length, 1);
  await page.clock.install();
  await page.evaluate(() => remoteCore.disconnect());
  await page.clock.runFor(2000);
  await page.waitForFunction(() => remoteCore.watches === 2);
  await page.evaluate(() => { remoteCore.reads.length = 0; });
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await comparison.waitFor();
  assert.deepEqual(await reads(), ["Changes", "Diff"]);
});

test("an in-flight Changes probe from an older core cannot select Diff after reconnect", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await installRemoteChangesCore(page, { legacy: true });
  await page.evaluate(() => { remoteCore.holdNextChanges = true; });
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await page.waitForFunction(() => Boolean(remoteCore.rejectPendingChanges));
  await page.clock.install();
  await page.evaluate(() => {
    remoteCore.disconnect();
    remoteCore.legacy = false;
  });
  await page.clock.runFor(2000);
  await page.waitForFunction(() => remoteCore.watches === 2);
  await page.evaluate(() => remoteCore.rejectPendingChanges('unknown method "Changes"'));
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByText("Couldn’t check: Working tree, Unpushed, History.").waitFor();
  await dialog.getByRole("button", { name: "Refresh" }).click();
  await dialog.getByRole("button", { name: "Working tree", pressed: true }).waitFor();
  await dialog.getByRole("button", { name: "Unpushed", exact: true }).waitFor();
  await dialog.getByRole("button", { name: "History", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => remoteCore.reads.map(({ method, args }) => [method, args.request.kind])), [
    ["Changes", "working"], ["Changes", "working"], ["Changes", "unpushed"], ["Changes", "history"],
  ]);
});

test("a local desktop falls back to the core's comparison when local Git cannot read the session", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await installDemoBrowser(page, { desktop: true });
  await page.addInitScript(() => {
    window.moomuxLocalSocket = true;
    localStorage.setItem("host", "");
    window.localReads = 0;
    const core = window.__TAURI__.core, invoke = core.invoke;
    core.invoke = (method, args) => method === "local_changes"
      ? (localReads++, Promise.reject(Error("The selected session has no local worktree.")))
      : invoke(method, args);
  });
  await gotoStoredApp(page);
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
  await dialog.getByText(/Comparison provided by the connected computer/).waitFor();
  assert.equal(await page.evaluate(() => localReads), 3);
  assert.equal(await dialog.getByText(/Couldn’t check/).count(), 0);
  await dialog.locator('.changes-file[title="bench/render.toml"]').click();
  await dialog.locator(".patch .added .diff-code").getByText("frames = 120", {exact:true}).waitFor();
});

test("Diff settings control the viewer and remember desktop preferences", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", colorScheme: "dark", viewport: { width: 1100, height: 760 } });
  await emulateMacMenuKeys(page);
  await installDemoBrowser(page, { desktop: true });
  await gotoStoredApp(page, { csp: true });
  page.setDefaultTimeout(5000);
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const openDiffSettings = async () => {
    await page.getByRole("button", { name: "Workspace options" }).click();
    await page.locator("#settings").click();
    await settings.getByRole("button", { name: "Diff", exact: true }).click();
  };
  await openDiffSettings();
  const layout = settings.getByRole("combobox", { name: "Layout", exact: true });
  const wrap = settings.getByRole("checkbox", { name: "Wrap long lines" });
  const size = settings.getByRole("slider", { name: "Diff font size" });
  const syntax = settings.getByRole("checkbox", { name: "Syntax highlighting" });
  const whitespace = settings.getByRole("checkbox", { name: "Show whitespace-only changes" });
  assert.equal(await layout.inputValue(), "split");
  assert.equal(await wrap.isChecked(), false);
  assert.equal(await size.inputValue(), "12");
  assert.equal(await syntax.isChecked(), true);
  assert.equal(await whitespace.isChecked(), true);
  if (process.env.DESKTOP_CHANGES_CAPTURE) {
    await mkdir(".build", { recursive: true });
    await page.screenshot({ path: ".build/diff-settings.png" });
  }
  await layout.selectOption("unified");
  await wrap.check();
  await size.press("ArrowRight");
  await size.press("ArrowRight");
  await syntax.uncheck();
  await whitespace.uncheck();
  await settings.getByText("14 pt", { exact: true }).waitFor();
  await settings.getByRole("button", { name: "Done" }).click();
  await page.locator('#sessions .row[data-session-id="0"]').click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  const changes = page.getByRole("dialog", { name: "Changes", exact: true });
  const diff = changes.locator("[data-diff]");
  await diff.locator(".patch.unified.wrap").first().waitFor();
  assert.equal(await diff.locator("[class^=syntax-]").count(), 0);
  assert.equal(await changes.getByRole("checkbox", { name: "Ignore whitespace" }).isChecked(), true);
  assert.equal(await diff.evaluate(el => getComputedStyle(el).getPropertyValue("--diff-font-size")), "14px");
  await page.keyboard.press("Meta+=");
  await changes.getByRole("button", { name: "Close", exact: true }).click();
  await openDiffSettings();
  assert.equal(await size.inputValue(), "15");
});
