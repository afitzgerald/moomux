import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

// The session list's markup is what the stylesheets target. The Vue list must keep emitting
// the shapes, colours and emoji hooks the imperative list drew.
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

const states = ["working", "needs-input", "background", "done", "parked", "unknown"];
for (const [platform, userAgent] of [["Mac", "Macintosh"], ...phoneUserAgents]) {
  test(`${platform}: the list keeps state icons, project emoji, folder headings, pins and badges`, async t => {
    const desktop = platform === "Mac";
    const page = await browser.newPage({ userAgent, viewport: { width: desktop ? 960 : 393, height: 900 } });
    t.after(() => page.close());
    await page.addInitScript(({ desktop, states }) => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "studio.example");
      localStorage.setItem("showProjectEmoji", "true");
      const sessions = states.map((state, i) => ({ id: String(i), name: `Row ${state}`, project: "Alpha", folder: i < 3 ? "Release" : undefined,
        pinned: i === 1, tmux_session: `t${i}`, worktree_path: `/w/${i}`, agent: "claude", created_at: "2026-11-28T16:00:00Z",
        pr: i === 3 ? "https://github.example/o/r/pull/4" : undefined }));
      const views = Object.fromEntries(sessions.map((s, i) => [s.id, { state: states[i], git_ok: true, pr: i === 3 ? { state: "MERGED" } : undefined }]));
      const rows = { Alpha: sessions.map(s => ({ id: s.id, ...(s.folder ? { folder: s.folder } : {}) })) };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") { args.snapshots.onmessage({ sessions, views, rows }); return new Promise(() => {}); }
        if (method === "session_action") {
          if (args.action.method === "Config") return { project_emoji: { Alpha: "🌵" }, cfg: { projects: { Alpha: {} }, folders: { Release: {} } } };
          if (args.action.method === "Themes") return { themes: [] };
          if (args.action.method === "GhosttyConfig") return {};
        }
      } } };
    }, { desktop, states });
    await gotoStoredApp(page);
    const list = page.locator("#sessions");
    await list.locator(".project-emoji").first().waitFor();

    // Every state draws its own coloured glyph.
    assert.deepEqual(await list.locator(".row .agent-state").evaluateAll(els => els.map(el => [el.className, el.querySelector("use").getAttribute("href")])),
      states.map(state => [`agent-state state-${state}`, `#glyph-${state}`]));
    const colours = await list.locator(".row .agent-state").evaluateAll(els => els.map(el => getComputedStyle(el).color));
    assert.ok(new Set(colours).size >= 4, `state colours should differ: ${colours}`);

    // The project heading carries its emoji inside the disclosure; the folder heading a folder icon before its name.
    assert.equal(await list.locator("h2 > .list-disclosure > .project-emoji").textContent(), "🌵");
    assert.equal(await list.locator("h2 > .list-disclosure").getAttribute("aria-expanded"), "true");
    assert.equal(await list.locator(".session-folder > .folder-action-header h3 > .list-disclosure > .folder-icon + span").textContent(), "Release");
    assert.equal(await list.locator(".session-folder .row.in-folder").count(), 3);
    assert.ok(await list.locator(".folder-action-header > .folder-more").count() >= 2);

    // Pin and badge hooks.
    assert.equal(await list.locator(".row .row-pin").count(), 1);
    assert.equal(await list.locator(".row .row-badge.done svg.filled").count(), 1);
    if (!desktop) assert.equal(await list.locator(".session-with-details > .row").count(), states.length);
  });
}
