import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

const { version } = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
const release = (version, text) => ({ version, sections: [{ title: "Changed", items: [text] }] });
for (const phone of [false, true]) test(`${phone ? "iPhone" : "Mac"}: independent app and core notes across launches, updates and offline`, async t => {
  const browser = await launchBrowser({ updated: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: phone ? "iPhone" : "Macintosh",
    viewport: { width: phone ? 393 : 1040, height: 840 } });
  await page.addInitScript(phone => {
    window.moomuxDesktop = !phone;
    localStorage.setItem("host", "fixture.invalid");
    // This install last read the notes of core 1.0.8.
    if (!localStorage.getItem("WhatsNew.lastSeenCoreVersion")) localStorage.setItem("WhatsNew.lastSeenCoreVersion", "1.0.8");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.tick = fields => args.snapshots.onmessage({ sessions: [], views: {}, ...fields });
        return new Promise(() => {});
      }
      if (cmd === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  }, phone);
  const app = page.locator("#app-notes"), core = page.locator("#core-notes");
  const sheet = page.locator("#mac-notes-sheet");
  const done = sheet.getByRole("button", { name: "Done" });
  const coreNotes = phone ? core : sheet;
  const update = page.locator(phone ? "#core-update" : "#mac-core-update");
  const isOpen = panel => panel.evaluate(el => el.open);
  const publish = fields => page.evaluate(data => window.tick(data), fields);
  const notes = (...releases) => ({ whats_new: { version: releases[0].version, releases } });
  const r9 = release("1.0.9", "Current fixture note");
  const old = release("1.0.8", "Already read");
  const initial = notes(r9, old);
  async function openPhoneNotes() {
    if (!phone) return;
    // After an update, new app notes open this sheet by themselves.
    if (await page.locator("#phone-notes").isVisible()) return;
    assert.ok(await app.isHidden(), "notes do not occupy space on the session list");
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "What’s New" }).click();
    await page.getByRole("dialog", { name: "What’s New" }).waitFor();
  }
  if (!phone) {
    // Keep the offline fallback from winning the race to open About on a slow runner.
    await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  }
  await gotoStoredApp(page);
  if (phone) {
    await openPhoneNotes();
    assert.ok(await isOpen(app));
    assert.ok((await app.innerText()).includes(version));
    assert.ok(await core.isHidden());
  } else {
    assert.ok(await sheet.isHidden());
    assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), "0.0.1");
    // Vue ignores events stamped no later than a handler's attachment, which a frozen clock never advances.
    await page.clock.resume();
    await page.locator("#mac-workspace-options").click();
    await page.locator("#about").click();
    await publish(initial);
    assert.ok(await sheet.isHidden(), "the active sheet takes precedence");
    await page.locator("#about-sheet button").click();
    await sheet.waitFor();
    assert.deepEqual(await sheet.getByRole("heading", { level: 3 }).allTextContents(), ["Moomux", "Core"]);
  }
  await publish(initial);
  assert.ok(await isOpen(coreNotes));
  assert.doesNotMatch(await coreNotes.innerText(), /Already read/);
  await (phone ? core.locator("summary") : done).click();
  await publish(initial);
  assert.equal(await isOpen(coreNotes), false);
  await page.reload();
  await openPhoneNotes();
  // Opened from the menu, the seen notes show expanded; collapse them again.
  assert.equal(await isOpen(app), phone);
  if (phone) await app.locator("summary").click();
  await publish(initial);
  assert.equal(await isOpen(core), false);
  const raw = '<img src=x onerror="document.body.dataset.ran=1"> [link](file:///example)';
  await publish({ ...notes(release("1.0.11", raw), release("1.0.10", "Intermediate release"), r9),
    update_available: { current: "1.0.11", latest: "1.0.12" } });
  assert.ok(await isOpen(coreNotes));
  assert.ok((await coreNotes.innerText()).includes(raw));
  assert.match(await coreNotes.innerText(), /Intermediate release/);
  assert.doesNotMatch(await coreNotes.innerText(), /Current fixture note/);
  assert.equal(await coreNotes.locator("img, a").count(), 0);
  assert.equal(await (phone ? update : update.locator("summary")).textContent(), "Core reports an update: 1.0.11 → 1.0.12");
  if (phone) assert.equal(await update.evaluate(el => getComputedStyle(el).textAlign), "center");
  if (!phone) {
    await done.click();
    await page.evaluate(() => dispatchEvent(new Event("moomux-release-history")));
    assert.match(await sheet.innerText(), /Current fixture note/);
    await done.click();
    const advertised = { current: "0.6.99", latest: "0.6.106", url: "https://example.invalid/update",
      command: "untrusted command" };
    await publish({ update_available: advertised });
    assert.equal(await isOpen(update), false);
    await update.locator("summary").click();
    await publish({ update_available: advertised });
    assert.ok(await isOpen(update));
    assert.match(await update.innerText(), /computer running moomux serve/);
    assert.match(await update.innerText(), /brew update && brew upgrade moomux/);
    assert.doesNotMatch(await update.innerText(), /example\.invalid|untrusted command/);
    assert.equal(await update.locator("a, button, form").count(), 0);
    if (process.env.CORE_UPDATE_EVIDENCE) await page.screenshot({ path: `${process.env.CORE_UPDATE_EVIDENCE}/core.png` });
    await update.locator("summary").click();
    await publish({ update_available: advertised });
    assert.equal(await isOpen(update), false);
    for (const info of [undefined, null, [], {}, { current: "dev", latest: "0.6.106" },
      { current: "0.6.106", latest: "0.6.106" }, { current: "0.6.106", latest: "0.6.99" },
      { current: "0.6.99", latest: "0.6.106.1" }, { current: "0.6.99", latest: "https://example.invalid" }]) {
      await publish({ update_available: info });
      assert.ok(await update.isHidden(), JSON.stringify(info));
    }
    await publish({ update_available: advertised });
    await update.locator("summary").click();
  }
  if (process.env.RELEASE_NOTES_EVIDENCE) {
    await page.screenshot({ path: `${process.env.RELEASE_NOTES_EVIDENCE}/${phone ? "iphone" : "mac"}.png` });
  }
  await publish({ err: "offline" });
  assert.ok(await core.isHidden());
  assert.ok(await update.isHidden());
  if (!phone) await page.locator("#mac-workspace-options").click();
  await (phone ? app.locator("summary") : page.locator("#mac-notes-history")).click();
  assert.ok(await isOpen(phone ? app : sheet));
  if (!phone) assert.doesNotMatch(await sheet.innerText(), /Current fixture note/);
  await publish({ whats_new: { version: "1.0.12", releases: [] } });
  assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenCoreVersion")), "1.0.11");
  // The next preview launch has an older installed-build watermark.
  await page.evaluate(() => localStorage.setItem("WhatsNew.lastSeenVersion", "0.0.9"));
  await page.reload();
  await openPhoneNotes();
  if (!phone) {
    await page.clock.runFor(2000);
    await sheet.waitFor(); // No Watch answer: fall back to bundled notes.
    await publish(notes(release("1.0.12", "Late core release")));
    assert.match(await sheet.innerText(), /Moomux[\s\S]*Late core release/);
    assert.equal(await page.locator("dialog[open]").count(), 1);
  }
  assert.ok(await isOpen(phone ? app : sheet));
  assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), version);
});

test("Android: unseen app notes open their sheet once at launch, and stay in the menu", async t => {
  const browser = await launchBrowser({ updated: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 412, height: 915 },
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36" });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd) {
      if (cmd === "watch") return new Promise(() => {});
      if (cmd === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  });
  const sheet = page.getByRole("dialog", { name: "What’s New" });
  const seen = () => page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion"));
  await gotoStoredApp(page);
  await sheet.waitFor();
  assert.ok((await sheet.innerText()).includes(version));
  assert.equal(await seen(), version);
  // On touch, Done is hidden; a tap on the dimmed backdrop closes the sheet.
  await page.mouse.click(200, 300);
  await sheet.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByRole("button", { name: "List options" }).waitFor();
  assert.ok(await sheet.isHidden(), "read notes do not open again");
  await page.getByRole("button", { name: "List options" }).click();
  await page.getByRole("button", { name: "What’s New" }).click();
  await sheet.waitFor();
});

const platforms = [
  { name: "mac", userAgent: "Macintosh", desktop: true },
  { name: "windows", userAgent: "Windows NT 10.0", desktop: true },
  { name: "ubuntu", userAgent: "X11; Ubuntu; Linux x86_64", desktop: true },
  { name: "iphone", userAgent: "iPhone", desktop: false },
  { name: "android", userAgent: "Linux; Android 16; Mobile", desktop: false },
];
for (const { name, userAgent, desktop } of platforms) test(`${name}: group Core notes by PR title when no category is supplied`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: desktop ? { width: 1040, height: 840 } : { width: 393, height: 840 } });
  const sections = [
    { title: "New", items: ["Show full Git changes for remote sessions"] },
    { title: "Other changes", items: ["feat: Send chat messages to a Claude session",
      "fix(ipc): Detach idle tmux clients on disconnect", "Update the macOS CLI icon"] },
    { title: "", items: ["feat(chat)!: Stream a Claude session as read-only chat"] },
  ];
  await page.addInitScript(({ desktop, sections }) => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "fixture.invalid");
    // The core was updated since its notes were last read, so the desktop sheet opens by itself.
    localStorage.setItem("WhatsNew.lastSeenCoreVersion", "0.6.125");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {},
          whats_new: { version: "0.6.126", releases: [{ version: "0.6.126", sections }] } });
        return new Promise(() => {});
      }
      if (cmd === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  }, { desktop, sections });
  await gotoStoredApp(page);
  if (!desktop) {
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "What’s New" }).click();
  }
  const sheet = page.getByRole("dialog", { name: "What’s New" });
  const body = sheet.locator(desktop ? ".mac-notes-body section" : "#core-notes > div");
  await body.waitFor();
  assert.deepEqual(await body.locator("strong, li").allTextContents(), [
    "New", "Show full Git changes for remote sessions", "Send chat messages to a Claude session",
    "Stream a Claude session as read-only chat",
    "Fixed", "Detach idle tmux clients on disconnect",
    "Other changes", "Update the macOS CLI icon",
  ]);
  if (process.env.RELEASE_NOTES_EVIDENCE) {
    await page.screenshot({ path: `${process.env.RELEASE_NOTES_EVIDENCE}/notes-${name}.png` });
  }
});
