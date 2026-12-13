import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

const base = "b".repeat(40);
const guidePatch = `diff --git a/docs/guide.md b/docs/guide.md
--- a/docs/guide.md
+++ b/docs/guide.md
@@ -1,2 +1,2 @@
 # Guide
-Old **retry** text.
+New **retry** text.
`;

test("desktop Changes previews Markdown before and after and opens the working file on every desktop", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const userAgent of ["Macintosh", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]) {
    await t.test(userAgent, async t => {
      const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
      t.after(() => page.close());
      const fixture = demoBrowserFixture({ desktop: true });
      await page.addInitScript(({ fixture, guidePatch, base }) => {
        window.moomuxDesktop = window.moomuxLocalSocket = true;
        window.moomuxSandboxed = true;
        window.actions = [];
        window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
          if (method === "watch") args.snapshots.onmessage(fixture);
          if (["watch", "attach"].includes(method)) return new Promise(() => {});
          if (method === "take_pairing_links") return [];
          if (method === "session_action") {
            actions.push(args.action);
            if (args.action.method === "ReadFile") {
              return { path: args.action.args.path, data: btoa("# Guide\nNew **retry** text.\n") };
            }
            return {};
          }
          if (method !== "local_changes") return;
          const { kind } = args.request;
          if (kind === "working") return { ok: true, patch: guidePatch, base_commit: base };
          if (kind === "context") return { before: "# Guide\nOld **retry** text.\n", after: "# Guide\nNew **retry** text.\n" };
          return { commits: [], more: false };
        } } };
      }, { fixture, guidePatch, base });
      await gotoStoredApp(page, { csp: true });
      await page.locator('#sessions .row[data-session-id="0"]').click();
      await page.getByRole("button", { name: "Changes", exact: true }).click();
      // Opening Changes can take over five seconds on a busy macOS runner. Keep the shorter timeout for the review itself.
      page.setDefaultTimeout(5000);
      const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
      const guide = dialog.locator('.changes-file[title="docs/guide.md"]');
      await guide.click();
      await dialog.getByRole("button", { name: "Preview Markdown" }).click();
      const preview = page.getByRole("dialog", { name: "docs/guide.md" });
      await preview.locator(".file-preview-pane.after .file-preview-markdown strong").waitFor();
      assert.ok(await preview.getByRole("button", { name: "After", pressed: true }).isVisible());
      assert.equal(await preview.locator(".file-preview-pane.before").isVisible(), false);
      await preview.getByRole("button", { name: "Before" }).click();
      await preview.locator(".file-preview-pane.before .file-preview-markdown strong").waitFor();
      assert.equal(await preview.locator(".file-preview-pane.before .file-preview-markdown strong").textContent(), "retry");
      assert.ok((await preview.locator(".file-preview-pane.before").innerText()).includes("Old retry text."));
      assert.equal(await preview.locator(".file-preview-pane.after").isVisible(), false);
      await preview.getByRole("button", { name: "After" }).click();
      assert.ok((await preview.locator(".file-preview-pane.after").innerText()).includes("New retry text."));
      assert.equal(await preview.locator("script,iframe,a,style,link").count(), 0);
      const os = userAgent.includes("Windows") ? "win" : userAgent.includes("Ubuntu") ? "ubuntu" : "mac";
      const screenshot = process.env.MARKDOWN_SHOTS ? `${process.env.MARKDOWN_SHOTS}/md-${os}.png`
        : os === "mac" && process.env.MAC_MD_SHOT;
      if (screenshot) {
        await mkdir(".build", { recursive: true });
        await page.screenshot({ path: screenshot });
      }
      await preview.getByRole("button", { name: "Back to diff" }).click();
      await guide.click({ button: "right" });
      await dialog.getByRole("button", { name: "Open file" }).click();
      const sheet = page.locator("#file-sheet");
      await sheet.getByRole("heading", { name: "Guide", level: 1 }).waitFor();
      assert.equal(await sheet.locator("strong").textContent(), "retry");
      assert.deepEqual(await page.evaluate(() => actions.filter(action => action.method === "ReadFile")),
        [{ method: "ReadFile", args: { id: "0", path: `${fixture.sessions[0].worktree_path}/docs/guide.md` } }]);
      if (process.env.FILE_READER_SHOTS) await page.screenshot({ path: `${process.env.FILE_READER_SHOTS}/file-${os}.png` });
      await sheet.getByRole("button", { name: "View source" }).click();
      assert.equal(await sheet.locator("#file-content").textContent(), "# Guide\nNew **retry** text.\n");
      await sheet.getByRole("button", { name: "Back to diff" }).click();
      assert.ok(await dialog.isVisible());
    });
  }
});
