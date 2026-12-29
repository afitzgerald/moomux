import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Desktop parity with the phones (docs/platform-parity.md): the row menu inserts terminal
// snippets with the key bar's list and code, and Kill tmux asks first, for one session or a batch.
const platforms = [
  ["Mac", "Macintosh"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"],
];
for (const [platform, userAgent] of platforms) test(`${platform} row menu inserts terminal snippets and confirms Kill tmux`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    const sessions = ["a", "b", "c"].map(id => ({ id, name: id, project: "Demo", worktree_path: `/demo/${id}`, agent: id === "c" ? "codex" : "claude" }));
    const views = Object.fromEntries(sessions.map(s => [s.id, { state: "working" }]));
    views.b.state = "unknown";
    views.c.state = "unknown";
    window.calls = [];
    window.keys = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") { args.snapshots.onmessage({ sessions, views }); return new Promise(() => {}); }
      if (cmd === "attach") {
        args.bytes.onmessage(new TextEncoder().encode("Fixture pane"));
        return new Promise(() => {});
      }
      if (cmd === "keys") keys.push(args.data);
      if (cmd !== "session_action") return [];
      const { method, args: data } = args.action;
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "KillTmux") calls.push([method, data.id]);
      return {};
    } } };
  });
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  const menu = page.getByRole("menu", { name: /^Actions for/ });
  const item = name => menu.getByRole("menuitem", { name, exact: true });
  const shots = process.env.MAC_SNIPPETS_SHOT;
  await row("a").waitFor();

  // No pane, no snippets: the key bar they come from is not there either.
  await row("a").click({ button: "right" });
  assert.equal(await item("Snippets").count(), 0);
  await page.keyboard.press("Escape");

  await row("a").dblclick();
  await page.locator(".xterm-rows").getByText("Fixture pane").waitFor();
  const sent = () => page.evaluate(() => keys.splice(0));
  const bytes = text => [...Buffer.from(text)];
  async function insert(id, title) {
    await row(id).click({ button: "right" });
    await item("Snippets").hover();
    await page.getByRole("menuitem", { name: title, exact: true }).click();
  }
  await row("a").click({ button: "right" });
  await item("Snippets").hover();
  await page.getByRole("menuitem", { name: "Edit Snippets…" }).waitFor();
  if (shots) await page.screenshot({ path: `${shots}/${platform.toLowerCase()}-snippets.png` });
  // The first Escape closes the submenu, the second the menu.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });

  // Same list and bytes as the key bar: a submitting snippet sends Return, "/spawn " does not.
  await insert("a", "/clear");
  assert.deepEqual(await sent(), [bytes("/clear"), [13]]);
  await insert("a", "/spawn…");
  assert.deepEqual(await sent(), [bytes("/spawn ")]);

  // Kill tmux asks first. Cancel kills nothing; confirm kills that session.
  const ask = page.locator("#action-confirmation");
  await row("b").click({ button: "right" });
  if (shots) await page.screenshot({ path: `${shots}/${platform.toLowerCase()}-exited-agent.png` });
  await item("Kill tmux").click();
  await ask.getByText("Kill tmux for b?").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/${platform.toLowerCase()}-kill.png` });
  await ask.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(await page.evaluate(() => calls), []);
  await row("b").click({ button: "right" });
  await item("Kill tmux").click();
  await ask.getByRole("button", { name: "Kill tmux", exact: true }).click();
  await page.waitForFunction(() => calls.length === 1);
  assert.deepEqual(await page.evaluate(() => calls), [["KillTmux", "b"]]);

  // A batch asks once for the whole selection.
  const modifier = platform === "Mac" ? "metaKey" : "ctrlKey";
  await row("a").evaluate((el, key) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, [key]: true })), modifier);
  await row("c").evaluate((el, key) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, [key]: true })), modifier);
  await page.locator(".mac-batch").getByText("2 selected").waitFor();
  await row("c").click({ button: "right" });
  await item("Kill tmux").click();
  const batch = page.locator("dialog[open]");
  await batch.getByText("Kill tmux for 2 selected sessions?").waitFor();
  assert.equal((await page.evaluate(() => calls)).length, 1);
  await batch.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await page.evaluate(() => calls)).length, 1);
  await row("c").click({ button: "right" });
  await item("Kill tmux").click();
  await batch.getByRole("button", { name: "Kill tmux", exact: true }).click();
  await page.waitForFunction(() => calls.length === 3);
  assert.deepEqual((await page.evaluate(() => calls)).slice(1).map(c => c[1]).sort(), ["a", "c"]);
});
