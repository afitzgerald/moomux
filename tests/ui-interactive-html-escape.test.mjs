import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { browserType, launchOptions } from "./ui-browser.mjs";

test("Escape requests closing the interactive HTML viewer", async t => {
  // This page has an opaque origin. It cannot run the app's storage setup.
  const browser = process.env.MOOMUX_TEST_BROWSER
    ? await browserType.connect(process.env.MOOMUX_TEST_BROWSER)
    : await browserType.launch(launchOptions);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const keys = await readFile(new URL("../src-tauri/src/terminal-preview-keys.js", import.meta.url), "utf8");
  await page.addInitScript({ content: keys });
  await page.route("https://preview.test/**", route => route.fulfill({
    contentType: "text/html",
    headers: { "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; sandbox allow-scripts" },
    body: `<input><script>
      window.addEventListener("keydown", event => event.stopImmediatePropagation(), true);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    </script>`,
  }));
  await page.goto("https://preview.test/");
  await page.locator("input").focus();
  await page.keyboard.press("Enter");
  assert.equal(page.url(), "https://preview.test/");
  await page.keyboard.press("Escape");
  await page.waitForURL("https://preview.test/close", { timeout: 5000 });
});
