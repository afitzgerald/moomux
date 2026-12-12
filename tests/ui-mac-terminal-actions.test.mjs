import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("Mac terminal Actions rejects a stale shortcut and returns input to the originating pane", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh"});
  await installDemoBrowser(page, {desktop:true});
  await page.addInitScript(() => {
    window.moomuxNativeMacMenus = true;
    window.webkit = {messageHandlers:{moomuxSessionMenu:{postMessage(state) {
      window.shortcutState = state;
    }}}};
  });
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="0"]').click();
  await page.waitForFunction(() => window.shortcutState?.actions["terminal-actions"]);
  const instance = await page.evaluate(() => calls.find(call => call.method === "attach").request.instance);
  const shortcut = revision => page.evaluate(revision =>
    moomuxSessionCommand("terminal-actions", revision ?? shortcutState.revision), revision);
  await page.keyboard.type("k");
  await page.keyboard.press("Tab");
  const dialog = page.locator("#manage-sheet");
  assert.equal(await shortcut("previous-revision"), false);
  assert.ok(await dialog.isHidden());
  assert.equal(await shortcut(), true);
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "manage-title");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea"));
  await page.keyboard.type("x");
  await page.waitForFunction(() => calls.some(c => c.method === "keys" && c.data.includes(120)));
  const traffic = await page.evaluate(() => calls.filter(c => ["attach","detach","keys"].includes(c.method)));
  assert.deepEqual(traffic.filter(c => c.method !== "keys").map(c => [c.method,c.request.instance]), [["attach",instance]]);
  assert.deepEqual(traffic.filter(c => c.method === "keys").flatMap(c => {
    assert.equal(c.instance, instance);
    return c.data;
  }), [107,9,120]);
  await revealSearch(page);
  await page.locator("#search").focus();
  assert.equal(await shortcut(), false);
  assert.ok(await dialog.isHidden());
});
