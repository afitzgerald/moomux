import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { emulateMacMenuKeys, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

const desktopUserAgents = [
  ["Mac", "Macintosh"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"],
];
const paths = ["docs/alpha.md", "docs/beta.md", "docs/gamma.md"];
const patchFor = (path, text) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${text}\n`;
const workingPatch = text => paths.map(path => patchFor(path, `${path} ${text}`)).join("");
const filesFor = text => paths.map(path => ({
  path, status: "modified", binary: false, additions: 1, deletions: 1,
  patch: `@@ -1 +1 @@\n-old\n+${path} ${text}`,
}));
const shot = process.env.VIEWED_SHOT;

async function shoot(page, name) {
  if (!shot) return;
  await mkdir(".build", { recursive: true });
  await page.screenshot({ path: `.build/${name}.png` });
}

for (const [name, userAgent] of desktopUserAgents) {
  test(`${name}: Changes marks files viewed, Next advances, an edited file comes back`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
    const mac = userAgent === "Macintosh";
    if (mac) await emulateMacMenuKeys(page);
    const fixture = demoBrowserFixture({ desktop: true });
    await page.addInitScript(({ fixture, patch }) => {
      window.moomuxDesktop = window.moomuxLocalSocket = true;
      window.moomuxSandboxed = true;
      window.workingPatch = patch;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") args.snapshots.onmessage(fixture);
        if (["watch", "attach"].includes(method)) return new Promise(() => {});
        if (method === "take_pairing_links") return [];
        if (method === "session_action") return {};
        if (method !== "local_changes") return;
        if (args.request.kind === "working") return { ok: true, patch: window.workingPatch };
        return { commits: [], more: false };
      } } };
    }, { fixture, patch: workingPatch("first") });
    await gotoStoredApp(page, { csp: true });
    page.setDefaultTimeout(5000);
    await page.locator('#sessions .row[data-session-id="0"]').click();
    await page.getByRole("button", { name: "Changes", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
    const box = path => dialog.getByRole("checkbox", { name: `Viewed ${path}` });
    await box(paths[2]).waitFor();
    const viewedStates = () => Promise.all(paths.map(path => box(path).isChecked()));
    assert.deepEqual(await viewedStates(), [false, false, false]);

    // The checkbox marks a file.
    await box(paths[2]).check();
    assert.deepEqual(await viewedStates(), [false, false, true]);

    // The toolbar control marks the selected file.
    await dialog.locator(`.changes-file[title="${paths[0]}"]`).click();
    const toggle = dialog.getByRole("button", { name: "Viewed", exact: true });
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await toggle.click();
    assert.deepEqual(await viewedStates(), [false, false, true]);

    // Next marks alpha viewed and skips to beta, the next unviewed file.
    await page.keyboard.press(mac ? "Meta+l" : "Control+l");
    assert.deepEqual(await viewedStates(), [true, false, true]);
    assert.equal(await dialog.locator(`.changes-file[title="${paths[1]}"]`).getAttribute("aria-current"), "true");
    if (mac) await shoot(page, "viewed-mac");

    // A file edited after it was marked comes back unviewed.
    await page.evaluate(patch => { window.workingPatch = patch; },
      workingPatch("first").replace(`+${paths[0]} first`, `+${paths[0]} second`));
    await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
    await box(paths[0]).waitFor();
    await page.waitForFunction(() => document.querySelector(".changes-row-viewed"));
    assert.deepEqual(await viewedStates(), [false, false, true]);
  });
}

for (const [name, userAgent] of phoneUserAgents) {
  test(`${name}: Changes marks files viewed, Next advances, an edited file comes back`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, hasTouch: true, isMobile: true, colorScheme: "dark",
      viewport: { width: 393, height: 852 } });
    await page.addInitScript(({ files }) => {
      localStorage.setItem("host", "fixture.invalid");
      const session = { id: "7", name: "Field guide", project: "Weekend walks", branch: "field-guide", worktree_path: "/worktrees/guide" };
      window.workingFiles = files;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          args.snapshots.onmessage({ sessions: [session], views: { 7: { id: "7", state: "parked", git_ok: true, dirty: true } } });
          return new Promise(() => {});
        }
        if (method === "take_pairing_links") return [];
        if (method !== "session_action") return;
        switch (args.action.method) {
          case "Config": return { cfg: { projects: { "Weekend walks": {} } } };
          case "Themes": return { themes: [] };
          case "WorktreeStatus": return { ok: true, dirty: true, unpushed: false };
          case "ChangeSummary": return { ok: true, files: 3, commits: 0 };
          case "Changes": return { ok: true, patch: null, hunkwork_files: window.workingFiles, truncated: false, base_commit: "a".repeat(40) };
          default: return {};
        }
      } } };
    }, { files: filesFor("first") });
    await gotoStoredApp(page, { csp: true });
    page.setDefaultTimeout(5000);
    await page.getByRole("button", { name: "Field guide: parked", exact: true }).tap();
    await page.getByRole("button", { name: "Actions…", exact: true }).tap();
    await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Changes", exact: true });
    const mark = path => sheet.getByRole("button", { name: `Viewed ${path}`, exact: true });
    const states = () => Promise.all(paths.map(async path => (await mark(path).getAttribute("aria-pressed")) === "true"));
    await mark(paths[2]).waitFor();
    assert.deepEqual(await states(), [false, false, false]);

    await mark(paths[2]).tap();
    assert.deepEqual(await states(), [false, false, true]);

    // Next from alpha marks it viewed and skips to beta.
    await sheet.getByRole("button", { name: `Show diff for ${paths[0]}`, exact: true }).tap();
    await sheet.getByRole("region", { name: `Changes in ${paths[0]}`, exact: true }).waitFor();
    await sheet.getByRole("button", { name: "Next file", exact: true }).first().tap();
    await sheet.getByRole("region", { name: `Changes in ${paths[1]}`, exact: true }).waitFor();
    await sheet.getByRole("button", { name: "Back to changed files", exact: true }).tap();
    assert.deepEqual(await states(), [true, false, true]);
    if (name === "iPhone") await shoot(page, "viewed-phone");

    // A file edited after it was marked comes back unviewed.
    await page.evaluate(() => { window.workingFiles = window.workingFiles.map((file, i) =>
      i ? file : { ...file, patch: file.patch.replace("first", "second") }); });
    await sheet.getByRole("button", { name: "Refresh Changes", exact: true }).tap();
    await page.waitForFunction(() => document.querySelector("[data-viewed-toggle][aria-pressed=false]"));
    assert.deepEqual(await states(), [false, false, true]);
  });
}
