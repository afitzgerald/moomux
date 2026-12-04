import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

// xterm.js sends Return for Shift+Return. The terminal sends Esc Return, the agents' newline.
test("Mac xterm.js sends Esc Return for Shift+Return", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await installDemoBrowser(page, { desktop: true });
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="0"]').click();
  await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea"));
  await page.keyboard.type("a");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  const sent = () => calls.filter(c => c.method === "keys").flatMap(c => c.data);
  await page.waitForFunction(`(${sent})().includes(98) && (${sent})().at(-1) === 13`);
  assert.deepEqual(await page.evaluate(sent), [97, 27, 13, 98, 13]);
});
