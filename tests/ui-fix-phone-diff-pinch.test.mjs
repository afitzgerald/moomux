import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

const patch = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";

test("iPhone diff text pinches between 8 and 28 pt and persists as diffCodeSize", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, hasTouch: true });
  await page.addInitScript(patch => {
    localStorage.setItem("host", "fixture.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "take_pairing_links") return [];
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", name: "Work", project: "Tools", worktree_path: "/w" }],
          views: { 7: { state: "parked" } } });
        return new Promise(() => {});
      }
      if (command === "session_action") {
        if (args.action.method === "Changes") throw 'unknown method "Changes"';
        if (args.action.method === "Diff") return { ok: true, base: "main", patch };
        if (args.action.method === "Themes") return { themes: [] };
        if (args.action.method === "Config") return { cfg: { projects: { Tools: {} } } };
        return { ok: false };
      }
    } } };
  }, patch);
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Work: parked").tap();
  await button("Actions…").tap();
  await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
  await page.locator("#diff-sheet[open]").waitFor();
  await page.locator("#diff-list [data-list-path] button[data-open-diff]").first().tap();
  const lines = page.locator(".diff-lines").first();
  await lines.waitFor();
  const size = () => lines.evaluate(el => getComputedStyle(el).getPropertyValue("--diff-font-size").trim());
  assert.equal(await size(), "12px");
  const cdp = await page.context().newCDPSession(page);
  const box = await lines.boundingBox();
  const cy = box.y + Math.min(box.height / 2, 40), cx = box.x + box.width / 2;
  async function pinch(from, to) {
    const points = d => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + (to - from) * i / 10) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  await pinch(40, 60); // scale 1.5: four whole 0.1 steps after float truncation
  assert.equal(await size(), "16px");
  assert.equal(await page.evaluate(() => localStorage.getItem("diffCodeSize")), "16");
  await pinch(100, 10); // far below the floor
  assert.equal(await size(), "8px");
  assert.equal(await page.evaluate(() => localStorage.getItem("diffCodeSize")), "8");
});
