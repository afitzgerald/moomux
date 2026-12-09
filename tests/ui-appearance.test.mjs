import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Settings → Appearance defaults to System, and Light or Dark overrides the system on every platform.
for (const [name, options, openSettings] of [
  ["Mac", { userAgent: "Macintosh", viewport: { width: 1040, height: 840 } },
    async page => { await page.locator("#mac-workspace-options").click();
      await page.getByRole("button", { name: "Settings…", exact: true }).click();
      await page.locator("#settings-categories").getByRole("button", { name: "Appearance" }).click(); }],
  ["iPhone", { userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true },
    async page => { await page.locator("#phone-settings").evaluate(d => d.showModal()); }],
]) test(`Appearance setting: ${name}`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ ...options, colorScheme: "dark" });
  await page.addInitScript(desktop => {
    if (desktop) window.moomuxDesktop = true;
    localStorage.setItem("host", "a.example");
    window.appearanceCalls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(m, a) {
      if (m === "set_appearance") window.appearanceCalls.push(a.mode);
      if (m === "watch") return new Promise(() => {});
      if (m === "take_pairing_links") return [];
      if (m === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  }, name === "Mac");
  await gotoStoredApp(page);
  const scheme = () => page.evaluate(() => getComputedStyle(document.body).colorScheme + " " +
    getComputedStyle(document.body).backgroundColor);
  const select = page.locator(name === "Mac" ? "#app-appearance" : "#phone-app-appearance");
  // System is the default, and the native chrome already follows the system.
  await page.waitForLoadState("load");
  assert.deepEqual(await page.evaluate(() => window.appearanceCalls), []);
  const systemDark = await scheme();

  await openSettings(page);
  assert.equal(await select.inputValue(), "system");
  await select.selectOption("light");
  assert.equal(await page.evaluate(() => localStorage.getItem("appearance")), "light");
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "light");
  assert.notEqual(await scheme(), systemDark, "Light overrides a dark system");
  await select.selectOption("dark");
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "dark");
  await select.selectOption("system");
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "");
  assert.equal(await scheme(), systemDark);
  assert.deepEqual(await page.evaluate(() => window.appearanceCalls), ["light", "dark", "system"]);

  // A saved choice applies at launch.
  await page.evaluate(() => localStorage.setItem("appearance", "light"));
  await page.reload();
  await page.waitForFunction(() => window.appearanceCalls.join() === "light");
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "light");
});
