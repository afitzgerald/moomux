import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Next and previous tmux window on every desktop; the Mac menu's commands as Ctrl shortcuts on
// Windows and Ubuntu (docs/platform-parity.md).
const platforms = [
  ["Mac", "Macintosh", "Meta"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Control"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", "Control"],
];
for (const [platform, userAgent, mod] of platforms) test(`${platform} switches tmux windows and runs session shortcuts`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    const sessions = ["a", "b"].map(id => ({ id, name: id, project: "Demo", worktree_path: `/demo/${id}` }));
    const views = Object.fromEntries(sessions.map(s => [s.id, { state: "working" }]));
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") { args.snapshots.onmessage({ sessions, views }); return new Promise(() => {}); }
      if (cmd === "attach") {
        args.bytes.onmessage(new TextEncoder().encode("Fixture pane"));
        return new Promise(() => {});
      }
      if (cmd !== "session_action") return [];
      const { method, args: data } = args.action;
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "SelectWindow") calls.push([method, data.delta]);
      return {};
    } } };
  });
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  await row("a").waitFor();
  await row("a").dblclick();
  await page.locator(".xterm-rows").getByText("Fixture pane").waitFor();

  // Inside the terminal, only the window keys act.
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press(`${mod}+PageDown`);
  await page.keyboard.press(`${mod}+PageUp`);
  await page.waitForFunction(() => calls.length === 2);
  assert.deepEqual(await page.evaluate(() => calls), [["SelectWindow", 1], ["SelectWindow", -1]]);

  if (platform === "Mac") return; // AppKit's menu owns the rest.
  await row("a").focus();
  await page.keyboard.press("Control+ArrowDown");
  await row("b").and(page.locator("[aria-current=true]")).waitFor();
  await row("b").focus(); // A new selection moves focus to its terminal.
  await page.keyboard.press("Control+ArrowUp");
  await row("a").and(page.locator("[aria-current=true]")).waitFor();
  await row("a").focus();
  await page.keyboard.press("Control+t");
  await page.locator("#edit-session-sheet[open]").waitFor();
  await page.keyboard.press("Escape");
  // Closing the sheet hands focus back to the terminal from its close event; let that land first.
  await page.waitForFunction(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
  await row("a").focus();
  await page.keyboard.press("Control+Shift+K");
  await page.locator("#action-confirmation").getByText("Kill tmux for a?").waitFor();
});
