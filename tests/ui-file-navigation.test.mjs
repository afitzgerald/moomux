import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser, textStyleSize } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

const root = "/worktrees/parked";
const demo = demoBrowserFixture().git;

async function openChanges(t, result = {
  patch: "diff --git a/first.txt b/first.txt\ndiff --git a/second.txt b/second.txt",
}, {openPatch = true, reloads = false} = {}) {
  const page = await browser.newPage({
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, hasTouch: true,
  });
  t.after(() => page.close());
  await page.addInitScript(({ root, result }) => {
    if (!localStorage.getItem("host")) localStorage.setItem("host", "fixture.example");
    window.diffResult = result;
    window.calls = [];
    window.reads = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      window.calls.push(command === "session_action" ? args.action : { method: command });
      switch (command) {
        case "switch_computer": return;
        case "sweep_phone_browsers": return;
        case "take_pairing_links": return [];
        case "watch":
          args.snapshots.onmessage({
            sessions: ["Offline work", "Other work"].map((name, i) => ({
              id: String(7 + i), name, project: "Tools", worktree_path: root,
            })),
            views: { 7: { state: "parked" }, 8: { state: "parked" } },
          });
          return new Promise(() => {});
        case "session_action":
          if (args.action.method === "Themes") return { themes: [] };
          if (args.action.method === "Config") return { cfg: { projects: { Tools: {} } } };
          if (["WorktreeStatus", "ChangeSummary"].includes(args.action.method)) return { ok: false };
          if (args.action.method === "Changes") throw 'unknown method "Changes"';
          if (args.action.method === "Diff") return {
            ok: true, base: "main", ...window.diffResult,
          };
          if (["ReadFile", "ReadBaseFile"].includes(args.action.method)) return new Promise((resolve, reject) => {
            window.reads.push({ resolve, reject });
          });
      }
      throw Error(`Unexpected call: ${args?.action?.method || command}`);
    } } };
  }, { root, result });
  if (reloads) await gotoStoredApp(page);
  else await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Offline work: parked").waitFor();
  await page.waitForFunction(() => calls.some(c => c.method === "Themes"));
  assert.deepEqual(await actionTrace(page), [{ method: "Config" }, { method: "Themes" }]);
  await button("Offline work: parked").tap();
  assert.ok(await button("Attach terminal").isHidden());
  await button("Actions…").tap();
  await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
  await page.locator("#diff-sheet[open]").waitFor();
  await page.waitForFunction(() => !document.getElementById("diff-refresh").disabled);
  const files = page.locator("#diff-list [data-list-path] button[data-open-diff]");
  if (openPatch && await files.count()) await files.first().tap();
  return { page, button };
}

async function refreshLegacyDiff(page, result) {
  const before = await page.evaluate(result => {
    window.diffResult = result;
    return calls.filter(call => call.method === "Diff").length;
  }, result);
  await page.getByRole("button", { name: "Refresh Changes", exact: true }).tap();
  await page.waitForFunction(before => calls.filter(call => call.method === "Diff").length > before
    && !document.getElementById("diff-refresh").disabled, before);
}

test("iPhone opens the ordered file list first, then the selected diff, Back and Done", async t => {
  const {page, button} = await openChanges(t, demo["0"].Diff, {openPatch:false});
  const list = page.locator("#diff-list");
  assert.deepEqual(await list.locator("[data-list-path]").evaluateAll(rows => rows.map(row=>row.dataset.listPath)),
    ["bench/render.toml", "terminal.toml"]);
  assert.ok(await page.locator("#diff-reader-more").isHidden(), "More is only on the file reader");
  assert.ok(await page.locator(".diff-lines").first().isHidden());
  const selected = button("Show diff for terminal.toml");
  await selected.tap();
  await page.getByRole("heading", {name:"terminal.toml",exact:true}).first().waitFor();
  assert.ok(await list.isHidden());
  assert.equal(await page.locator(".reader-stepper:visible").count(), 1);
  const region = page.getByRole("region", {name:"Changes in terminal.toml"});
  assert.equal(await region.locator(".added .diff-code").textContent(), 'renderer = "webgl"');
  const selectedTop = await region.evaluate(el=>el.closest("[data-review-path]").getBoundingClientRect().top);
  const headingBottom = await page.locator("#diff-heading").evaluate(el=>el.getBoundingClientRect().bottom);
  assert.ok(Math.abs(selectedTop-headingBottom)<3, "the selected file starts directly below the pinned page heading");
  const back = button("Back to changed files");
  const more = button("More");
  const [backBox, moreBox] = await Promise.all([back.boundingBox(), more.boundingBox()]);
  assert.equal(backBox.y + backBox.height / 2, moreBox.y + moreBox.height / 2);
  for (const control of [back, more]) {
    assert.deepEqual(await control.evaluate(el => {
      const glyph = getComputedStyle(el, "::before");
      return [glyph.position, glyph.top, glyph.right, glyph.bottom, glyph.left];
    }), ["absolute", "0px", "0px", "0px", "0px"]);
  }
  if (process.env.IPHONE_CHANGES_HEADER_EVIDENCE) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: process.env.IPHONE_CHANGES_HEADER_EVIDENCE });
  }
  await button("Collapse terminal.toml").tap();
  assert.ok(await region.isHidden());
  await button("Expand terminal.toml").tap();
  assert.ok(await region.isVisible());
  await button("Back to changed files").tap();
  assert.ok(await page.locator("#diff-reader-more").isHidden());
  assert.ok(await selected.evaluate(el=>el===document.activeElement));
  assert.equal(await list.getByRole("button", {name:/^Mark viewed /}).count(), 0);
  assert.ok(await list.getByRole("heading",{name:"Uncommitted",exact:true}).isVisible());
  await selected.tap();
  assert.ok(await button("Next file").isDisabled());
  await button("Previous file").tap();
  await page.getByRole("heading",{name:"render.toml", exact:true, level:2}).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await list.isVisible());
  await selected.tap();
  await button("Done").dispatchEvent("click"); // hidden on touch
  assert.ok(await page.locator("#diff-sheet").isHidden());
  assert.equal(await page.locator("#heading").innerText(),"Offline work");
  assert.deepEqual((await actionTrace(page)).map(a=>a.method),["Config","Themes","Changes","Diff"]);
});

test("iPhone Changes keeps a dotfile's leading punctuation in the reader", async t => {
  const path = ".gitignore";
  const file = {path, status:"modified", additions:1, deletions:0, patch:"@@ -1 +1,2 @@\n *.tmp\n+scratch/"};
  const {page} = await openChanges(t, {hunkwork_files:[file], uncommitted:[path]});
  const title = page.locator(".reader-file-header h3 > :first-child");
  assert.equal(await title.textContent(), path);
  assert.ok(await title.evaluate(el => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    const x = offset => {
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      return range.getBoundingClientRect().left;
    };
    return x(0) < x(1);
  }), "the dot must paint before the first letter");
});

test("Changed Files scales path and count styles while unified patch lines retain their code size", async t => {
  const directory = "shared/components/".repeat(5) + "renderer";
  const name = "session-diff-configuration-for-the-terminal.swift";
  const path = `${directory}/${name}`;
  const code = "    let message = \"" + "long value ".repeat(14) + "\"";
  const file = {path, status:"modified", additions:1, deletions:1,
    patch:`@@ -1 +1 @@ func configure()\n-old\n+${code}`};
  const {page, button} = await openChanges(t, {hunkwork_files:[file], uncommitted:[path]}, {openPatch:false});
  const font = selector => page.locator(selector).evaluate(el => {
    const {fontSize, fontWeight, fontFamily, fontVariantNumeric} = getComputedStyle(el);
    return {size:parseFloat(fontSize), weight:fontWeight, family:fontFamily, digits:fontVariantNumeric};
  });
  // An engine with Apple's text styles (WebKit) sizes the list and header from them (the iPhone's Text Size,
  // the macOS sizes in Playwright's WebKit). Chromium uses the rem fallback, which the root size scales.
  async function expectFont(selector, size, mono = false, textStyle) {
    size = textStyle && await textStyleSize(page, textStyle, null) || size;
    const style = await font(selector);
    assert.ok(Math.abs(style.size - size) < .01, `${selector}: ${style.size} vs ${size}`);
    assert.equal(style.weight, "400");
    assert.equal(style.family.includes("monospace"), mono);
  }
  async function expectEllipsis(selector, direction) {
    assert.ok(await page.locator(selector).evaluate((el, dir) => {
      const style = getComputedStyle(el);
      return style.textOverflow === "ellipsis" && style.whiteSpace === "nowrap" &&
        style.direction === dir && el.scrollWidth > el.clientWidth && el.clientWidth > 0;
    }, direction), selector);
  }
  const evidence = process.env.IPHONE_GIT_TYPE_DIR;
  for (const [width, scale] of [[402, 1], [320, 2]]) {
    await page.setViewportSize({width, height:816});
    // Chromium's relative fallback stands in for WebKit's content-size category, which a page cannot raise.
    await page.evaluate(scale => document.documentElement.style.fontSize = `${14 * scale}px`, scale);
    const open = "#diff-list [data-open-diff]";
    await expectFont(`${open} strong`, 17 * scale, true, "body");
    await expectFont(`${open} small`, 12 * scale, false, "caption1");
    await expectFont(`${open} .diff-list-counts`, 12 * scale, false, "caption1");
    assert.equal((await font(`${open} .diff-list-counts`)).digits, "tabular-nums");
    const countColors = await page.locator(`${open} .diff-list-counts > span`).evaluateAll(counts =>
      counts.map(el => [el.textContent, getComputedStyle(el).color]));
    assert.deepEqual(countColors.map(([text]) => text), ["+1", "−1"]);
    assert.notEqual(countColors[0][1], countColors[1][1]);
    await expectEllipsis(`${open} strong`, "ltr");
    await expectEllipsis(`${open} small`, "rtl");
    if (evidence) await page.screenshot({path:`${evidence}/files-${width}.png`});
    await button(`Show diff for ${path}`).tap();
    await expectFont(".reader-file-header h3 button", 13 * scale, true, "footnote");
    await expectEllipsis(".reader-file-header h3 button", "rtl");
    await expectFont(".reader-file-header small", 12 * scale, false, "caption1");
    assert.equal((await font(".reader-file-header small")).digits, "tabular-nums");
    await expectFont(".diff-range", 11, true);
    await expectFont(".added .diff-number:visible", 10, true);
    await expectFont(".added .diff-mark", 12, true);
    await expectFont(".added .diff-code", 12, true);
    assert.equal(await page.locator(".added .diff-code").textContent(), code);
    assert.ok(await page.locator(".patch").evaluate(el => {
      const row = el.querySelector(".added");
      return el.scrollWidth > el.clientWidth && row.offsetHeight === el.querySelector(".removed").offsetHeight &&
        el.closest("dialog").scrollWidth === el.closest("dialog").clientWidth;
    }), "long code stays on one horizontally scrollable line inside the patch");
    if (evidence) await page.screenshot({path:`${evidence}/diff-${width}.png`});
    await button("Back to changed files").tap();
  }
});

function reply(page, index, name, text) {
  const response = { path: `${root}/${name}`, data: Buffer.from(text).toString("base64") };
  return page.evaluate(([i, result]) => window.reads[i].resolve(result), [index, response]);
}

test("iPhone previews a Markdown working-tree file from Changes", async t => {
  const { page, button } = await openChanges(t, {
    patch: "diff --git a/guide.md b/guide.md",
  });
  const text = "# Working-tree guide\n\nRead **this version**.";
  await button("guide.md").tap();
  await reply(page, 0, "guide.md", text);
  const reader = page.getByRole("dialog", { name: "guide.md" });
  await reader.getByRole("heading", { name: "Working-tree guide" }).waitFor();
  await reader.getByRole("button", { name: "View source" }).tap();
  assert.equal(await reader.locator("#file-content").textContent(), text);
  await button("Back to diff").tap();
  await reader.waitFor({ state: "hidden" });
  await verifyCalls(page, ["guide.md"]);
});

const pinned = "0123456789abcdef0123456789abcdef01234567";
test("Hunkwork file replies render hunks, binary and mode-only files while preserving raw metadata", async t => {
  const files = [
    { path: "new.js", previousPath: "old.js", status: "renamed", binary: false, additions: 1, deletions: 1,
      patch: "@@ -7 +7 @@\n-const n = 1;\n+const n = 2;" },
    { path: "flag", status: "modified", binary: false, additions: 0, deletions: 0, patch: "" },
    { path: "gone.bin", status: "removed", binary: true, additions: 0, deletions: 0, patch: null },
  ];
  const patch = "diff --git a/old.js b/new.js\nsimilarity index 75%\nrename from old.js\nrename to new.js\n" +
    `--- a/old.js\n+++ b/new.js\n${files[0].patch}\n` +
    "diff --git a/flag b/flag\nold mode 100644\nnew mode 100755\n" +
    "diff --git a/gone.bin b/gone.bin\ndeleted file mode 100644\nBinary files a/gone.bin and /dev/null differ\n";
  const { page, button } = await openChanges(t, {patch, hunkwork_files: files, uncommitted: ["old.js"]});
  const change = page.getByRole("region", {name: "Uncommitted", exact: true});
  assert.equal(await change.locator(".patch .added .diff-code").innerText(), "const n = 2;");
  assert.equal(await change.locator(".patch .added .diff-number").last().textContent(), "7");
  assert.ok(await change.locator(".syntax-keyword").count() > 0);
  await button("Back to changed files").tap();
  await button("Show diff for gone.bin").tap();
  assert.ok(await page.getByText("Binary file.", {exact: true}).isVisible());
  assert.equal(await button("gone.bin").count(), 0);
  await button("Previous file").tap();
  await page.getByRole("region", { name: "Changes in flag" }).waitFor();
  assert.ok(await page.getByText("This file has no text changes.").isVisible());
  await page.getByText("Original Git patch").click();
  assert.equal(await page.locator("[data-original-patch] pre").innerText(), patch);
});

test("iPhone Markdown preview reads the renamed file at the pinned commit and renders inert revisions", async t => {
  const patch = "diff --git a/old.md b/new.md\nsimilarity index 100%\nrename from old.md\nrename to new.md\n";
  const { page, button } = await openChanges(t, { patch, commit: pinned });
  const network = [], sandboxLoads = [];
  page.on("request", req => {
    if (/^https?:/.test(req.url())) network.push(req.url());
    if (req.url().endsWith("/mermaid-frame.html")) sandboxLoads.push(req.url());
  });
  assert.equal(await button("Preview Markdown").count(), 1);
  await button("More").tap();
  const options = page.getByRole("group", { name: "File review options" });
  const rendered = options.getByRole("button", { name: "Show Rendered, Before and After" });
  assert.ok(await rendered.isVisible());
  assert.ok(await options.getByRole("button", { name: "Find" }).isDisabled());
  assert.ok(await options.getByRole("checkbox", { name: "Hide Whitespace Changes" }).isDisabled());
  if (process.env.IPHONE_CHANGES_MORE_EVIDENCE) {
    await page.screenshot({ path: `${process.env.IPHONE_CHANGES_MORE_EVIDENCE}/markdown-more.png` });
  }
  await rendered.tap();
  assert.equal(await page.locator("#diff-reader-menu:popover-open").count(), 0);
  assert.deepEqual((await actionTrace(page)).slice(-2), [
    { method: "ReadBaseFile", args: { id: "7", path: "old.md", commit: pinned } },
    { method: "ReadFile", args: { id: "7", path: `${root}/new.md` } },
  ]);
  assert.equal(sandboxLoads.length, 0, "opening a patch must not load Mermaid");
  const text = "# Original\n\nA **bold** statement.";
  await page.evaluate(([commit, data]) => reads[0].resolve({ ok: true, commit, data }), [pinned, Buffer.from(text).toString("base64")]);
  const invalid = "not a diagram";
  const interactive = 'flowchart LR\nA-->B\nclick B "https://fixture.invalid/click"';
  const html = 'flowchart TD\nA["<img src=https://fixture.invalid/label>"]';
  const diagrams = ["graph TD; A-->B", invalid, interactive, html].map(source => `\`\`\`mermaid\n${source}\n\`\`\``).join("\n\n");
  await reply(page, 1, "new.md", "# New\n\n<img src='https://fixture.invalid/raw'>\n\n![Diagram](https://fixture.invalid/image) [click](https://fixture.invalid/)\n\n" + diagrams);
  const preview = page.getByRole("dialog", { name: "new.md" });
  await preview.getByRole("button", { name: "Before" }).tap();
  await preview.getByRole("heading", { name: "Original" }).waitFor();
  assert.equal(await preview.locator(".file-preview-markdown strong").textContent(), "bold");
  await preview.getByRole("button", { name: "After" }).tap();
  const diagram = preview.getByRole("img", { name: "Mermaid diagram" });
  await diagram.waitFor({ timeout: 10000 });
  await preview.locator("iframe").waitFor({ state: "detached" });
  assert.ok(await diagram.evaluate(el => el.src.startsWith("data:image/png;base64,") && el.naturalWidth > 10 && el.naturalHeight > 10));
  assert.deepEqual(await preview.locator("pre code").allTextContents(), [invalid, interactive, html].map(source => source + "\n"));
  assert.equal(await preview.locator("script,iframe,svg,style,a,link").count(), 0);
  assert.equal(await preview.locator("img").count(), 1);
  assert.ok((await preview.innerText()).includes("<img src="));
  assert.deepEqual(network, []);
  assert.equal(sandboxLoads.length, 1, "one local renderer for all fences in this revision");
  if (process.env.IPHONE_MARKDOWN_EVIDENCE) await page.screenshot({path: `${process.env.IPHONE_MARKDOWN_EVIDENCE}/preview.png`});
  await button("Back to diff").tap();
  assert.ok(await button("Preview Markdown").isVisible());
  assert.ok(await button("More").evaluate(el => el === document.activeElement));
});

test("iPhone Markdown handles absent sides, omitted empty bytes and an unverified base without a branch-tip read", async t => {
  const cases = [
    { patch: "--- /dev/null\n+++ b/a.md\n@@ -0,0 +1 @@\n+a\n", method: "ReadFile", absent: "Added file" },
    { patch: "--- a/a.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n", method: "ReadBaseFile", absent: "Deleted file", commit: pinned },
    { patch: "--- a/a.md\n+++ b/a.md\n@@ -1 +1 @@\n-a\n+b\n", method: "ReadFile", absent: "Base commit unavailable", commit: "main" },
  ];
  const { page, button } = await openChanges(t, { patch: cases[0].patch, commit: cases[0].commit });
  const methods = ["Config", "Themes", "Changes", "Diff"];
  for (const [index, { patch, method, absent, commit }] of cases.entries()) {
    if (index > 0) {
      await button("Back to diff").tap();
      await refreshLegacyDiff(page, { patch, commit });
      methods.push("Diff");
    }
    await button("Preview Markdown").tap();
    methods.push(method);
    assert.deepEqual((await actionTrace(page)).map(a => a.method), methods);
    await page.evaluate(([base, path, commit]) => reads.at(-1).resolve(base ? { ok: true, commit } : { path }),
      [method === "ReadBaseFile", `${root}/a.md`, pinned]);
    const preview = page.getByRole("dialog", { name: "a.md" });
    await preview.getByText("Empty file", { exact: true }).waitFor();
    if (absent === "Base commit unavailable") {
      await preview.getByRole("button", { name: "Before" }).tap();
    } else {
      assert.equal(await preview.getByRole("group", { name: "Markdown revision" }).count(), 0);
      assert.equal(await preview.locator(".file-preview-pane:visible").count(), 1);
    }
    assert.ok(await preview.getByText(absent, { exact: true }).isVisible());
  }
});

test("iPhone Markdown rejects an unconfirmed revision and keeps the patch accessible on older cores", async t => {
  const patch = "--- a/a.md\n+++ b/a.md\n@@ -1 +1 @@\n-before\n+after\n";
  const { page, button } = await openChanges(t, { patch, commit: pinned });
  await button("Preview Markdown").tap();
  const preview = page.getByRole("dialog", { name: "a.md" });
  await page.evaluate(() => reads[0].resolve({ ok: true, commit: "f".repeat(40), data: btoa("wrong tip") }));
  await reply(page, 1, "a.md", "Current text");
  await preview.getByRole("button", { name: "Before" }).tap();
  await preview.getByText(/did not confirm the requested commit/).waitFor();
  assert.doesNotMatch(await preview.innerText(), /wrong tip/);
  await button("Back to diff").tap();
  await button("Preview Markdown").tap();
  await page.evaluate(() => reads[2].reject("unknown method: ReadBaseFile"));
  await preview.getByRole("button", { name: "Before" }).tap();
  await preview.getByText(/unknown method/).waitFor();
  await button("Back to diff").tap();
  await reply(page, 3, "a.md", "# late revision");
  assert.equal(await preview.count(), 0);
  assert.ok(await page.getByRole("region", { name: "Changes in a.md" }).isVisible());
});

test("iPhone groups local paths under either side of a rename and keeps navigation on the new path", async t => {
  // Pure move from Swift SessionDiff.demo(), plus a real Git rename/edit patch.
  const rename = "diff --git a/old.go b/new.go\nsimilarity index 100%\nrename from old.go\nrename to new.go\n";
  const edited = rename.replace("100%", "83%") + [
    "index 5cfd6fd..e90a609 100644", "--- a/old.go", "+++ b/new.go", "@@ -2,5 +2,5 @@ package demo",
    " ", " // Before the move.", " func answer() int {", "-\treturn 41", "+\treturn 42", " }", "",
  ].join("\n");
  for (const [path, patch] of [["old.go", rename], ["new.go", edited]]) {
    const { page, button } = await openChanges(t, {
      ...demo["0"].Diff, patch: demo["0"].Diff.patch + patch, uncommitted: [path, "bench/render.toml", "omitted.txt"],
    });
    const sections = page.locator("#changed-files > section");
    assert.deepEqual(await sections.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))),
      ["Uncommitted", "Committed on this branch · against main"]);
    assert.deepEqual(await sections.first().locator("h3 button").allTextContents(), ["bench/render.toml", "new.go"]);
    assert.deepEqual(await sections.last().locator("h3 button").allTextContents(), ["terminal.toml"]);
    assert.ok(await sections.first().getByText(/Renamed from old.go/).isVisible());
    await button("Next file").tap();
    if (patch === edited) assert.equal(await sections.first().locator('[data-review-path="new.go"] .added .diff-code').textContent(), "\treturn 42");
    await button("new.go").tap();
    await verifyCalls(page, ["new.go"]);
    await button("Back to diff").tap();
    assert.ok(await sections.first().getByRole("region", { name: "Changes in bench/render.toml" }).isVisible());
  }
});

test("iPhone shows a branch-only patch even when there are no local files", async t => {
  const { page } = await openChanges(t, demo["1"].Diff);
  assert.ok(await page.locator("#changed-files").getByText("No uncommitted changes", { exact: true }).isVisible());
  const branch = page.getByRole("region", { name: "Committed on this branch · against main" });
  assert.deepEqual(await branch.locator("h3 button").allTextContents(), ["scrollback.toml"]);
});

test("iPhone file navigation follows list order after refresh and Done returns to the origin", async t => {
  const { page, button } = await openChanges(t, demo["0"].Diff, { reloads: true });
  const sheet = page.locator("#diff-sheet");
  await button("Back to changed files").tap();
  await button("Show diff for bench/render.toml").tap();
  assert.ok(await button("Previous file").isDisabled());
  await button("Next file").tap();
  await page.getByRole("heading", { name: "terminal.toml", exact: true, level: 2 }).waitFor();
  await button("Refresh Changes").tap();
  await page.waitForFunction(() => !document.getElementById("diff-refresh").disabled);
  assert.ok(await button("Next file").isDisabled());
  await button("Previous file").tap();
  await page.getByRole("heading", { name: "render.toml", exact: true, level: 2 }).waitFor();
  await button("Done").dispatchEvent("click"); // hidden on touch
  assert.ok(await sheet.isHidden());
  assert.equal(await page.locator("#heading").innerText(), "Offline work");
});

test("iPhone refresh and file Back preserve the visible patch position when earlier files change height", async t => {
  const sample = demo["1"].Diff.patch;
  const patchFor = name => sample.replaceAll("scrollback.toml", name);
  const paths = Array.from({ length: 12 }, (_, i) => `file-${i}.toml`);
  const { page, button } = await openChanges(t, { patch: paths.map(patchFor).join("") });
  const sheet = page.locator("#diff-sheet");
  const path = paths[6];
  const row = sheet.locator(`[data-review-path="${path}"]`);
  await row.evaluate(el => el.scrollIntoView({ block: "start" }));
  const position = () => row.evaluate(el => el.getBoundingClientRect().top - el.closest("dialog").getBoundingClientRect().top);
  const before = await position();
  const scroll = await sheet.evaluate(el => el.scrollTop);
  assert.ok(scroll > 0 && before > 0 && before < 90, "row lands just below the page heading");
  await page.evaluate(extra => { window.diffResult.patch = extra + window.diffResult.patch; }, patchFor("added.toml"));
  await button("Refresh Changes").tap();
  await sheet.locator('[data-review-path="added.toml"]').waitFor({ state: "attached" });
  assert.ok(Math.abs(await position() - before) <= 2, "the same file stays at the same viewport offset");
  assert.ok(await sheet.evaluate(el => el.scrollTop) > scroll, "offset accounts for the inserted file");
  await row.getByRole("button", { name: path, exact: true }).tap();
  await reply(page, 0, path, "file contents");
  await button("Back to diff").tap();
  assert.ok(Math.abs(await position() - before) <= 2, "Back returns to the reviewed file");
  await button("Done").dispatchEvent("click"); // hidden on touch
  assert.equal(await page.locator("#heading").innerText(), "Offline work");
});

test("iPhone finds literal occurrences across structured files", async t => {
  const part = (path, hunk) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunk}\n`;
  const first = part("a.[].txt", "@@ -1,2 +1,2 @@ .[]\n keep .[]\n-old .[] .[]\n+new");
  const gap = Array.from({ length: 8 }, (_, i) => part(`mid${i}.txt`, "@@ -1 +1 @@\n-old\n+new")).join("");
  const last = part("z.txt", "@@ -1 +1 @@\n-old\n+NEW .[]\n\\ No newline at end of file");
  const { page, button } = await openChanges(t, { patch: first + gap + last });
  const sheet = page.locator("#diff-sheet");
  await button("Collapse a.[].txt").tap();
  assert.equal(await button("Find").count(), 1, "structured diff offers Find");
  const more = button("More");
  const options = sheet.getByRole("group", { name: "File review options" });
  const menuFind = options.getByRole("button", { name: "Find" });
  const box = await more.boundingBox();
  assert.ok(box.x + box.width / 2 > 393 / 2 && box.y < 58 && box.width >= 44 && box.height >= 44);
  await more.tap();
  assert.ok(await menuFind.isVisible());
  assert.equal(await options.getByRole("button", { name: "Show Rendered, Before and After" }).count(), 0);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#diff-reader-menu").isHidden());
  assert.equal(await sheet.getAttribute("data-diff-route"), "page");
  await more.tap();
  if (process.env.IPHONE_CHANGES_MORE_EVIDENCE) {
    await page.screenshot({ path: `${process.env.IPHONE_CHANGES_MORE_EVIDENCE}/file-more.png` });
  }
  await menuFind.tap();
  assert.ok(await page.locator("#diff-reader-menu").isHidden());
  const input = sheet.getByRole("searchbox", { name: "Find in changes" });
  const find = sheet.locator(".diff-find");
  const focused = () => input.evaluate(el => document.activeElement === el);
  const active = sheet.locator("mark.current-match").first();
  const position = () => active.evaluate(el => [el.closest("[data-review-path]").dataset.reviewPath,
    el.closest(".diff-row").querySelector(".diff-mark").textContent]);
  assert.ok(await focused());
  await input.fill(".[]");
  await sheet.getByText("1 of 4", { exact: true }).waitFor();
  assert.deepEqual(await position(), ["a.[].txt", ""]);
  assert.ok(await button("Collapse a.[].txt").isVisible());
  await button("Previous Match").tap();
  await sheet.getByText("4 of 4", { exact: true }).waitFor();
  assert.deepEqual(await position(), ["z.txt", "+"]);
  assert.ok(await active.evaluate(el => {
    const match = el.getBoundingClientRect(), dialog = el.closest("dialog");
    return dialog.scrollTop > 0 && match.top >= dialog.getBoundingClientRect().top &&
      match.bottom <= dialog.querySelector(".diff-actions").getBoundingClientRect().top;
  }));
  if (process.env.IPHONE_FIND_EVIDENCE) await page.screenshot({ path: `${process.env.IPHONE_FIND_EVIDENCE}/find.png` });
  await button("Next Match").tap();
  await sheet.getByText("1 of 4", { exact: true }).waitFor();
  await button("Next Match").tap();
  await sheet.getByText("2 of 4", { exact: true }).waitFor();
  assert.deepEqual(await position(), ["a.[].txt", "−"]);
  await button("Next Match").tap();
  await sheet.getByText("3 of 4", { exact: true }).waitFor();
  assert.deepEqual(await position(), ["a.[].txt", "−"]);
  assert.ok(await focused());
  await input.fill("nEw");
  await find.getByText("1 of 10", { exact: true }).waitFor();
  await input.press("Shift+Enter");
  await find.getByText("10 of 10", { exact: true }).waitFor();
  await input.press("Enter");
  await find.getByText("1 of 10", { exact: true }).waitFor();
  const middle = sheet.locator('[data-review-path="mid4.txt"]');
  await middle.evaluate(el => el.scrollIntoView({ block: "start" }));
  const scroll = await sheet.evaluate(el => el.scrollTop);
  await input.fill(".[]");
  assert.equal(await active.count(), 0, "typing in a file without matches does not jump out of it");
  assert.equal(await sheet.evaluate(el => el.scrollTop), scroll);
  await button("Previous Match").tap();
  await sheet.getByText("3 of 4", { exact: true }).waitFor();
  await button("Next Match").tap();
  await sheet.getByText("4 of 4", { exact: true }).waitFor();
  await input.fill("No newline");
  await sheet.getByText("No matches", { exact: true }).waitFor();
  assert.ok(await button("Next Match").isDisabled());
  assert.ok(await button("Previous Match").isDisabled());
  await input.fill("");
  assert.equal(await active.count(), 0);
  assert.ok(await sheet.getByText("No matches", { exact: true }).isHidden());
  await button("Close find").tap();
  assert.ok(await input.isHidden());
  assert.ok(await button("Find").isVisible());
  assert.ok(await more.evaluate(el => el === document.activeElement));
});

test("iPhone hides only paired whitespace edits and keeps file totals and Find", async t => {
  const patch = "--- a/mixed\n+++ b/mixed\n@@ -9,3 +15,3 @@\n ctx\n- hit\n-old hit\n+\thit\n+new hit\n" +
    "--- a/indent\n+++ b/indent\n@@ -1,2 +1,2 @@\n ctx\n- x hit\n+x  hit\n";
  const { page, button } = await openChanges(t, { patch });
  const sheet = page.locator("#diff-sheet");
  const options = sheet.getByRole("group", { name: "File review options" });
  const checkbox = options.getByRole("checkbox", { name: "Hide Whitespace Changes" });
  const toggle = sheet.locator("#diff-whitespace");
  const find = sheet.locator(".diff-find");
  async function switchWhitespace(checked) {
    await button("More").tap();
    assert.equal(await checkbox.isChecked(), !checked);
    const label = options.getByText("Hide Whitespace Changes", { exact: true });
    assert.ok((await label.boundingBox()).height >= 44, "the full menu row is a touch target");
    await label.tap();
    assert.ok(await page.locator("#diff-reader-menu").isHidden());
    assert.equal(await toggle.isChecked(), checked);
  }
  await button("Find").tap();
  await sheet.getByRole("searchbox").fill("hit");
  await sheet.getByText("1 of 6", { exact: true }).waitFor();
  await switchWhitespace(true);
  assert.equal(await page.evaluate(() => localStorage.getItem("hidesWhitespaceChanges")), "true");
  await find.getByText("1 of 2", { exact: true }).waitFor();
  const mixed = sheet.locator('[data-review-path="mixed"]');
  assert.equal(await mixed.locator("h3 small").textContent(), "+2 −2");
  assert.deepEqual(await mixed.locator(".diff-row:visible :is(.diff-number,.diff-mark,.diff-code)").allTextContents(),
    ["9", "15", "", "ctx", "11", "", "−", "old hit", "", "17", "+", "new hit"]);
  assert.ok(await sheet.getByText("Only whitespace changed", { exact: true }).isVisible());
  await button("Previous Match").tap();
  await find.getByText("2 of 2", { exact: true }).waitFor();
  assert.equal(await sheet.locator("mark.current-match").evaluate(el => el.closest(".diff-code").textContent), "new hit");
  await switchWhitespace(false);
  await sheet.getByText("6 of 6", { exact: true }).waitFor();
  await switchWhitespace(true);
  if (process.env.IPHONE_WHITESPACE_EVIDENCE) await page.screenshot({ path: `${process.env.IPHONE_WHITESPACE_EVIDENCE}/filtered.png` });
  await page.evaluate(() => { window.diffResult.patch = "diff --git a/blob b/blob\nBinary files differ\n"; });
  await button("Refresh Changes").tap();
  await sheet.getByText(/Binary files differ/).waitFor();
  assert.ok(await toggle.isHidden());
  assert.ok(await page.locator("#diff-reader-more").isHidden());
  assert.equal(await sheet.locator("#patch").textContent(), "diff --git a/blob b/blob\nBinary files differ\n");
});

const twoHunks = "--- a/src.txt\n+++ b/src.txt\n@@ -1,0 +2 @@\n+inserted\n@@ -4,2 +5,2 @@\n kept\n-old\n+updated\n";

test("iPhone reveals verified worktree context with both gutters; search and marks remain patch-based", async t => {
  // An insertion shifts old 2–3 to new 3–4; the next hunk begins at old 4/new 5.
  const { page, button } = await openChanges(t, { patch: twoHunks });
  const show = button("Show 2 unchanged lines");
  assert.equal(await show.count(), 1);
  await show.tap();
  await reply(page, 0, "src.txt", "one\r\ninserted\r\ngap one\r\ngap two\r\nkept\r\nupdated\r\n");
  const gap = page.getByRole("region", { name: "Unchanged lines" });
  assert.deepEqual(await gap.locator(".diff-number,.diff-code").allTextContents(), ["2", "3", "gap one", "3", "4", "gap two"]);
  await button("Find").tap();
  await page.getByRole("searchbox", { name: "Find in changes" }).fill("gap");
  await page.getByText("No matches", { exact: true }).waitFor();
  await button("Close find").tap();
  await verifyCalls(page, ["src.txt"]);
  if (process.env.IPHONE_CONTEXT_EVIDENCE) await page.screenshot({ path: `${process.env.IPHONE_CONTEXT_EVIDENCE}/expanded.png` });
});

test("iPhone refuses stale or unavailable context and ignores a response from a dismissed review", async t => {
  const { page, button } = await openChanges(t, { patch: twoHunks });
  const show = button("Show 2 unchanged lines");
  const sheet = page.locator("#diff-sheet");
  assert.equal(await show.count(), 1);
  await show.tap();
  await reply(page, 0, "src.txt", "one\ninserted\nWRONG\nWRONG\nkept\nlater edit\n");
  await sheet.getByText("Worktree no longer matches this patch.").waitFor();
  assert.doesNotMatch(await sheet.innerText(), /WRONG/);
  await button("Refresh Changes").tap();
  await show.tap();
  await page.evaluate(() => reads[1].reject("File unavailable"));
  await sheet.getByText("Context unavailable.").waitFor();
  await button("Refresh Changes").tap();
  await show.tap();
  await button("Done").dispatchEvent("click"); // hidden on touch
  await button("Actions…").tap();
  await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
  await button("Show diff for src.txt").tap();
  await reply(page, 2, "src.txt", "one\ninserted\nlate\nlate\nkept\nupdated\n");
  assert.ok(await show.isEnabled());
  assert.doesNotMatch(await sheet.innerText(), /late/);
  await page.evaluate(() => { diffResult.patch = "--- a/deleted\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n"; });
  await button("Refresh Changes").tap();
    await sheet.getByRole("region", { name: "Changes in deleted" }).waitFor();
  assert.equal(await sheet.getByRole("button", { name: /unchanged lines/ }).count(), 0);
});

test("iPhone keeps unknown Diff metadata distinct from a clean worktree", async t => {
  const { uncommitted, ...legacy } = demo["1"].Diff;
  const { page } = await openChanges(t, legacy);
  const sheet = page.locator("#diff-sheet");
  for (const [result, heading] of [
    [legacy, "Changed files"],
    [{ ...legacy, base: "HEAD" }, "Uncommitted changes only"],
    [{ ...legacy, base: null, uncommitted }, "Other changed files"],
  ]) {
    if (result !== legacy) await refreshLegacyDiff(page, result);
    const region = page.getByRole("region", { name: heading, exact: true });
    assert.ok(await region.getByRole("region", { name: "Changes in scrollback.toml" }).isVisible());
    assert.doesNotMatch(await sheet.innerText(), /No uncommitted changes|Committed on this branch|Against HEAD/);
  }
  for (const result of [{ base: null, patch: "" }, { base: "main", patch: "", truncated: true }, { ok: false }]) {
    await refreshLegacyDiff(page, result);
    assert.doesNotMatch(await sheet.innerText(), /no changes|no uncommitted|against HEAD/i);
  }
});

test("iPhone can close the Changes card when the diff is empty", async t => {
  const { page, button } = await openChanges(t, { base: "origin/release", patch: "" });
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains("touch-input")));
  await page.getByText("No differences returned against origin/release.").waitFor();
  assert.ok(await button("Back from changes").isHidden(), "the card has no header chevron");
  if (process.env.IPHONE_EMPTY_CHANGES_EVIDENCE) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: process.env.IPHONE_EMPTY_CHANGES_EVIDENCE });
  }
  await button("Close").tap();
  await page.locator("#diff-sheet").waitFor({ state: "hidden" });
});

test("iPhone reviews the complete files before the truncation boundary and shows the omitted-files footer", async t => {
  const path = "bench/render.toml";
  const result = { ...demo["0"].Diff, truncated: true, uncommitted: [path, "omitted.txt"] };
  const { page, button } = await openChanges(t, result, { openPatch: false });
  const sheet = page.locator("#diff-sheet");
  const list = sheet.locator("#diff-list");
  const footer = sheet.getByText("Too large to send whole — the files after these were left out.");
  assert.deepEqual(await list.locator("[data-list-path]").evaluateAll(rows => rows.map(row => row.dataset.listPath)),
    [path, "terminal.toml"]);
  assert.ok(await footer.isVisible());
  assert.ok(await sheet.locator("#patch").isHidden());
  const evidence = process.env.IPHONE_TRUNCATED_EVIDENCE;
  if (evidence) await page.screenshot({ path: `${evidence}/truncated-list.png` });
  await button(`Show diff for ${path}`).tap();
  assert.equal(await sheet.getByRole("region", { name: `Changes in ${path}` }).locator(".added .diff-code").innerText(),
    "frames = 120");
  assert.ok(await footer.isHidden());
  assert.ok(await button("Find").isVisible());
  if (evidence) await page.screenshot({ path: `${evidence}/truncated-review.png` });
  await button("Back to changed files").tap();
  assert.ok(await list.getByRole("heading", { name: "Uncommitted", exact: true }).isVisible());
  assert.ok(await footer.isVisible());

  await page.evaluate(() => { window.diffResult.truncated = false; });
  await button("Refresh Changes").tap();
  await footer.waitFor({ state: "hidden" });
  await button(`Show diff for ${path}`).tap();
  assert.ok(await sheet.getByRole("region", { name: `Changes in ${path}` }).isVisible());
});

test("iPhone shows a truncation footer when even the first file exceeded the cap", async t => {
  const { page } = await openChanges(t, { base: "HEAD", patch: "", truncated: true, uncommitted: ["omitted.txt"] });
  const sheet = page.locator("#diff-sheet");
  assert.equal(await sheet.getAttribute("data-diff-route"), "list");
  assert.ok(await sheet.getByText("Too large to send — the first file alone is over the limit.").isVisible());
  assert.equal(await sheet.locator("[data-list-path]").count(), 0);
  assert.ok(await sheet.locator("#patch").isHidden());
  if (process.env.IPHONE_TRUNCATED_EVIDENCE) {
    await page.screenshot({ path: `${process.env.IPHONE_TRUNCATED_EVIDENCE}/truncated-empty.png` });
  }
});

test("iPhone lists the parsed files of a truncated reply that carries no patch text", async t => {
  const path = "bench/render.toml";
  const file = { path, status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1,2 @@\n frames = 60\n+frames = 120" };
  const { page } = await openChanges(t, { base: "HEAD", patch: "", truncated: true, hunkwork_files: [file], uncommitted: [path] },
    { openPatch: false });
  const sheet = page.locator("#diff-sheet");
  await sheet.locator(`[data-list-path="${path}"]`).waitFor();
  assert.ok(await sheet.getByText("Too large to send whole — the files after these were left out.").isVisible());
  assert.equal(await sheet.getByText("Too large to send — the first file alone is over the limit.").count(), 0);
});

test("iPhone bounds rendering work for large patches while preserving a verified truncated file list", async t => {
  const patch = `diff --git a/file b/file\n--- a/file\n+++ b/file\n@@ -1 +1,3000 @@\n-before\n${"+after\n".repeat(3000)}`;
  const { page, button } = await openChanges(t, { patch, truncated: true });
  const sheet = page.locator("#diff-sheet");
  assert.equal(await sheet.getByRole("region", { name: "Changes in file" }).textContent(), patch);
  assert.equal(await sheet.locator(".diff-lines").count(), 0);
  assert.ok(await button("Next file").isDisabled());
  await page.evaluate(() => { window.diffResult.truncated = false; });
  await button("Refresh Changes").tap();
  await sheet.locator("#patch").waitFor();
  assert.equal(await sheet.locator("#patch").textContent(), patch);
  assert.equal(await sheet.locator("[data-list-path], .diff-lines").count(), 0);
});

for (const [kind, result] of Object.entries({
  "incomplete hunk": { truncated: true, patch: "--- a/file\n+++ b/file\n@@ -1 +1,2 @@\n-before\n+after\n" },
  "path mismatch": { truncated: true, patch: "diff --git a/other b/other\n--- a/file\n+++ b/file\n@@ -1 +1 @@\n-before\n+after\n" },
  binary: { patch: "diff --git a/file b/file\nBinary files a/file and b/file differ\n" },
})) {
  test(`iPhone: ${kind} patch keeps the original text and current-file action`, async t => {
    const { page, button } = await openChanges(t, result);
    assert.ok(await page.locator("#patch").isVisible());
    assert.equal(await page.locator("#patch").textContent(), result.patch);
    assert.equal(await page.locator(".diff-lines").count(), 0);
    if (result.truncated) {
      assert.ok(await page.getByText("The patch was truncated. The received text is shown below.").isVisible());
      assert.ok(await page.locator("#diff-list").isHidden());
    }
    await button("file").tap();
    await verifyCalls(page, ["file"]);
  });
}

function actionTrace(page) {
  return page.evaluate(() => window.calls.filter(({ method }) =>
    !["switch_computer", "sweep_phone_browsers", "take_pairing_links", "watch", "WorktreeStatus", "ChangeSummary"].includes(method)));
}

async function verifyCalls(page, names) {
  assert.deepEqual(await actionTrace(page), [
    { method: "Config" },
    { method: "Themes" },
    { method: "Changes", args: { id: "7", request: { kind: "working" } } },
    { method: "Diff", args: { id: "7" } },
    ...names.map(name => ({ method: "ReadFile", args: { id: "7", path: `${root}/${name}` } })),
  ]);
}

for (const stale of ["success", "error"]) {
  test(`iPhone: late ReadFile ${stale} cannot replace the next file`, async t => {
    const { page, button } = await openChanges(t);
    await button("first.txt").tap();
    assert.equal(await page.locator("#file-status").innerText(), "Loading…");
    await button("Back to diff").tap();
    await button("second.txt").tap();
    const text = "Second file\ncafé ☕\n";
    await reply(page, 1, "second.txt", text);
    if (stale === "success") await reply(page, 0, "first.txt", "Old contents");
    else await page.evaluate(() => window.reads[0].reject("old error"));
    assert.ok(await page.getByRole("dialog", { name: "second.txt" }).isVisible());
    assert.equal(await page.locator("#file-content").textContent(), text);
    assert.equal(await page.locator("#file-status").textContent(), "");
    await button("Back to diff").tap();
    await button("Close").dispatchEvent("click"); // hidden on touch
    await button("‹ Sessions").tap();
    assert.ok(await button("Offline work: parked").isVisible());
    await verifyCalls(page, ["first.txt", "second.txt"]);
  });
}

test("iPhone: backing out ignores a late read; a current error can be retried", async t => {
  const { page, button } = await openChanges(t);
  await button("first.txt").tap();
  await button("Back to diff").tap();
  await reply(page, 0, "first.txt", "Discard this reply");
  assert.ok(await page.locator("#file-sheet").isHidden());
  assert.equal(await page.locator("#file-content").textContent(), "");
  await button("first.txt").tap();
  await page.evaluate(() => window.reads[1].reject("File unavailable"));
  assert.equal(await page.locator("#file-status").innerText(), "File unavailable");
  await button("Back to diff").tap();
  await button("first.txt").tap();
  assert.equal(await page.locator("#file-status").innerText(), "Loading…");
  await reply(page, 2, "first.txt", "");
  assert.equal(await page.locator("#file-status").innerText(), "Empty file");
  await verifyCalls(page, ["first.txt", "first.txt", "first.txt"]);
});
