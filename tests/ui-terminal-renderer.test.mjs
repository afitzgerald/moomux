import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

const desktops = [
  ["Mac", "Macintosh"], ["Windows", "Windows NT 10.0"], ["Ubuntu", "X11; Linux x86_64"],
];
for (const [platform, userAgent] of [...desktops, ...phoneUserAgents]) {
  const desktop = desktops.some(([name]) => name === platform);

  async function checkCodexMouse(t, startFresh) {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, hasTouch: !desktop, isMobile: !desktop,
      viewport: desktop ? { width: 1200, height: 780 } : { width: 402, height: 874 } });
    await page.addInitScript(({ desktop, startFresh }) => {
      window.moomuxDesktop = desktop;
      window.moomuxPhoneRefresh = !desktop;
      localStorage.setItem("host", "fixture.invalid");
      window.input = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") args.snapshots.onmessage({
          sessions: [{ id: "1", name: "Width", project: "Test", agent: startFresh ? "claude" : "codex" }],
          views: { 1: { state: startFresh ? "parked" : "working" } },
        });
        if (method === "session_action") {
          if (args.action.method === "AgentOptions") return { agents: [{ name: "codex" }] };
          return { cfg: {} };
        }
        if (method === "attach") {
          // Codex requests all mouse movement, including motion with no button down.
          window.cols = args.request.cols;
          args.bytes.onmessage(new TextEncoder().encode("\x1b[?1049h\x1b[?1003h\x1b[?1006hhttps://example.test/doc\r\nReady"));
          return new Promise(() => {});
        }
        if (method === "keys") input.push(new TextDecoder().decode(Uint8Array.from(args.data)));
      } } };
    }, { desktop, startFresh });
    await gotoStoredApp(page);
    await page.locator('#sessions .row[data-session-id="1"]').click();
    if (startFresh) {
      // Leave the parked snapshot in place until after the terminal opens.
      await page.locator(".parked-picker summary").click();
      await page.locator(".parked-picker").getByRole("button", { name: "codex" }).click();
    }
    await page.locator(".xterm-rows").getByText("Ready", { exact: true }).waitFor();
    const row = await page.locator(".xterm-rows > div").first().boundingBox();
    const cellWidth = row.width / await page.evaluate(() => window.cols);
    const move = (col, line) => page.mouse.move(row.x + (col - 0.5) * cellWidth, row.y + (line - 0.5) * row.height);
    await move(3, 1);
    await page.locator(".xterm-cursor-pointer").waitFor();
    await move(4, 2);
    // A hover report alone would resize the shared tmux window to this client's width.
    assert.deepEqual(await page.evaluate(() => input), []);
    await page.mouse.down();
    await move(8, 2);
    await page.mouse.up();
    await page.waitForFunction(() => input.at(-1)?.endsWith("m"));
    assert.deepEqual(await page.evaluate(() => input), ["\x1b[<0;4;2M", "\x1b[<32;8;2M", "\x1b[<0;8;2m"]);
  }
  test(`${platform} keeps Codex hover local and sends clicks and drags to tmux`, t => checkCodexMouse(t, false));
  test(`${platform} keeps hover local when starting fresh with Codex`, t => checkCodexMouse(t, true));

  test(`${platform} streams terminal output through xterm.js after upgrading`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent,
      viewport: desktop ? { width: 1000, height: 780 } : { width: 390, height: 844 } });
    await installDemoBrowser(page, { desktop });
    await page.addInitScript(() => {
      localStorage.setItem("macTerminalRenderer", "native");
      localStorage.setItem("phoneUseGhostty", "true");
      window.moomuxPhoneRefresh = true;
    });
    await gotoStoredApp(page);
    await page.locator('#sessions .row[data-session-id="0"]').click();
    await page.locator(".xterm-rows").getByText("Moomux terminal trial", { exact: true }).waitFor();
    const calls = await page.evaluate(() => window.calls);
    const attaches = calls.filter(call => call.method === "attach");
    assert.equal(attaches.length, 1);
    assert.equal(attaches[0].request.id, "0");
    assert.equal(Object.hasOwn(attaches[0].request, "native"), false);
    assert.ok(!calls.some(call => call.method === "GhosttyConfig"));
    assert.equal(await page.locator(".xterm-accessibility").count(), 0);
  });
}

for (const [platform, userAgent] of [["Mac", "Macintosh"], ["iPhone", "iPhone"]]) {
  test(`${platform} follows VoiceOver and honors an explicit screen reader setting`, async t => {
    const desktop = platform === "Mac";
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent,
      viewport: desktop ? { width: 1000, height: 780 } : { width: 390, height: 844 } });
    await installDemoBrowser(page, { desktop });
    await page.addInitScript(() => { window.moomuxVoiceOver = true; });
    await gotoStoredApp(page);
    const session = page.locator('#sessions .row[data-session-id="0"]');
    await session.click();
    const accessibility = page.locator(".xterm-accessibility");
    const reader = page.locator("#terminal-screen-reader");
    const voiceOver = enabled => page.evaluate(enabled => {
      window.moomuxVoiceOver = enabled;
      window.dispatchEvent(new Event("moomux-voice-over"));
    }, enabled);
    const setPreference = enabled => reader.evaluate((control, enabled) => {
      control.checked = enabled;
      control.dispatchEvent(new Event("change"));
    }, enabled);
    await accessibility.getByRole("listitem").filter({ hasText: /^Moomux terminal trial$/ }).waitFor({ state: "attached" });
    await voiceOver(false);
    await accessibility.waitFor({ state: "detached" });
    await voiceOver(true);
    await accessibility.waitFor({ state: "attached" });
    assert.equal(await page.evaluate(() => localStorage.getItem("terminalScreenReader")), null);

    await setPreference(false);
    await voiceOver(true);
    await accessibility.waitFor({ state: "detached" });
    assert.ok(!await reader.isChecked());
    await page.reload();
    await session.click();
    await page.locator(".xterm-rows").getByText("Moomux terminal trial", { exact: true }).waitFor();
    assert.equal(await accessibility.count(), 0);

    await setPreference(true);
    await voiceOver(false);
    await accessibility.waitFor({ state: "attached" });
    assert.ok(await reader.isChecked());
  });
}
