import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

const desktops = [
  ["Mac", "Macintosh"], ["Windows", "Windows NT 10.0"], ["Ubuntu", "X11; Linux x86_64"],
];
for (const [platform, userAgent] of [...desktops, ...phoneUserAgents]) {
  test(`${platform} streams terminal output through xterm.js after upgrading`, async t => {
    const desktop = desktops.some(([name]) => name === platform);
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
