import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Windows and Ubuntu against the Mac sidebar (docs/platform-parity.md): row menu, Ctrl-click
// selection, double-click attach, busy indicator, refused-action alert, terminal font and
// Ctrl +/−/0 text size.
const platforms = [
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Cascadia Mono"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", "DejaVu Sans Mono"],
];
for (const [platform, userAgent, font] of platforms) test(`${platform} has the Mac's row menu, multi-selection, double-click attach, busy feedback, alerts, font and zoom`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    const sessions = ["a", "b", "c"].map(id => ({ id, name: id, project: "Demo", worktree_path: `/demo/${id}` }));
    const views = Object.fromEntries(sessions.map(s => [s.id, { state: "working" }]));
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") { args.snapshots.onmessage({ sessions, views }); return new Promise(() => {}); }
      if (cmd === "attach") {
        calls.push(["attach", args.request.id]);
        args.bytes.onmessage(new TextEncoder().encode("Fixture pane"));
        return new Promise(() => {});
      }
      if (cmd !== "session_action") return [];
      const { method, args: data } = args.action;
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "KillTmux") {
        if (window.refuse) throw Error("Fixture refusal");
        calls.push([method, data.id]);
        return new Promise(resolve => { window.finishKill = resolve; });
      }
    } } };
  });
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  const menu = page.getByRole("menu");
  await row("a").waitFor();

  // Right-click opens the row menu; Kill tmux shows the busy indicator until the core replies.
  await row("a").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Kill tmux", exact: true }).click();
  const ask = page.locator("#action-confirmation");
  await ask.getByText("Kill tmux for a?").waitFor();
  assert.deepEqual(await page.evaluate(() => calls.filter(c => c[0] === "KillTmux")), []);
  await ask.getByRole("button", { name: "Kill tmux", exact: true }).click();
  await page.locator("#mac-busy").filter({ hasText: "Killing tmux" }).waitFor();
  await page.evaluate(() => finishKill({}));
  await page.locator("#mac-busy").filter({ hasText: "Killing tmux" }).waitFor({ state: "hidden" });

  // A refused kill stays in the confirmation, as a refused delete does.
  await page.evaluate(() => { window.refuse = true; });
  await row("b").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Kill tmux", exact: true }).click();
  await ask.getByRole("button", { name: "Kill tmux", exact: true }).click();
  await ask.getByText("Fixture refusal").waitFor();
  await ask.getByRole("button", { name: "Cancel" }).click();

  // Double-click attaches.
  await row("c").dblclick();
  await page.waitForFunction(() => calls.some(([cmd, id]) => cmd === "attach" && id === "c"));
  const fontSize = () => page.locator(".xterm-rows").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  await page.locator(".xterm-rows").getByText("Fixture pane").waitFor();
  const start = await fontSize();
  assert.match(await page.locator(".xterm-rows").evaluate(el => getComputedStyle(el).fontFamily), new RegExp(font));
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("Control+=");
  await page.waitForFunction(size => parseFloat(getComputedStyle(document.querySelector(".xterm-rows")).fontSize) > size, start);
  await page.keyboard.press("Control+0");
  await page.waitForFunction(size => parseFloat(getComputedStyle(document.querySelector(".xterm-rows")).fontSize) === size, start);
  // Ctrl-click selects several rows; the menu then acts on all of them. Chromium on a Mac host
  // turns a Control-click into a right-click, so send the Windows click directly.
  const ctrlClick = id => row(id).evaluate(el => el.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
  await ctrlClick("a");
  await ctrlClick("b");
  await row("b").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Delete [23] Sessions…$/ }).waitFor();

  assert.ok(start > 0);
});
