import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Ubuntu on its local core against the Mac baseline (docs/platform-parity.md):
// Pair phone, the diff tool setting and the inspector's Diff Tool button.
test("Ubuntu on the local core can pair a phone and open a session in its diff tool", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", viewport: { width: 1200, height: 800 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    localStorage.setItem("host", "");
    window.launches = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", name: "Local", project: "Demo", worktree_path: "/home/demo/wt" }],
          views: { 7: { state: "parked" } } });
        return new Promise(() => {});
      }
      if (cmd === "open_local_diff_tool") launches.push(args);
      if (cmd !== "session_action") return [];
      if (args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
    } } };
  });
  await gotoStoredApp(page);
  await page.locator("#mac-workspace-options").click();
  await page.locator("#settings").click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  assert.ok(await page.locator("#pair-phone").isVisible());
  // Tools shows the diff tool, but not the Mac-only MergeRight routing.
  assert.ok(await page.locator("#desktop-tools-settings").isVisible());
  assert.ok(await page.getByLabel("Open PRs in MergeRight").isHidden());
  await page.locator("#diff-tool-path").fill("meld");
  await page.locator("#settings-sheet").getByRole("button", { name: "Done" }).click();

  await page.locator('#sessions .row[data-session-id="7"]').click();
  await page.locator("#inspector-diff-tool").click();
  await page.waitForFunction(() => launches.length === 1);
  const [launch] = await page.evaluate(() => launches);
  assert.equal(launch.id, "7");
  assert.equal(launch.executable, "meld");
});
