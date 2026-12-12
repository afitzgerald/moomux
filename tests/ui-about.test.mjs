import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { tagline } from "../ui/brand.mjs";

for (const phone of [false, true]) test(`${phone ? "iPhone" : "Mac"} About shows bundled notices offline`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: phone ? "iPhone" : "Macintosh",
    viewport: { width: phone ? 390 : 960, height: 790 } });
  await page.context().setOffline(true);
  await page.addInitScript(phone => {
    window.moomuxDesktop = window.moomuxLocalSocket = !phone;
    localStorage.setItem("host", "fixture.invalid");
    window.__TAURI__ = { core: { Channel: class {}, invoke: async () => new Promise(() => {}) } };
  }, phone);
  await page.goto(appUrl);
  const button = page.getByRole("button", { name: "About…" });
  await page.getByRole("button", { name: phone ? "List options" : "Workspace options" }).click();
  await button.click();
  const frame = page.frameLocator("#about-sheet iframe");
  const config = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
  await frame.getByText(`Moomux · Version ${config.version}`).waitFor();
  await frame.getByText(tagline, { exact: true }).waitFor();
  const license = frame.locator("details").filter({ has: frame.getByText("Moomux · MIT", { exact: true }) });
  await license.locator("summary").click();
  await license.locator("pre").waitFor();
  const mit = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
  assert.equal(await license.locator("pre").textContent(), mit);
  await license.locator("summary").click();
  await frame.locator("summary").filter({ hasText: "@xterm/xterm" }).click();
  await frame.getByText(/Christopher Jeffrey/).waitFor();
  const native = await frame.locator("details").filter({ has: frame.getByText("Apple native components", { exact: true }) }).textContent();
  assert.match(native, /Tauri Programme within The Commons Conservancy/);
  assert.match(native, /objc2 v0\.6\.5: MIT \(MIT selected; upstream tag objc2-0\.6\.5\)/);
  assert.match(native, /Copyright 2026 Mads Marquart/);
  assert.match(native, /Copyright \(c\) Steven Sheldon/);
  assert.doesNotMatch(native, /contains no standalone notice/);
  const hunkLicense = (await readFile(new URL("../node_modules/@afitzgerald/hunkwork-web/LICENSE", import.meta.url), "utf8")).trim();
  assert.ok(native.includes("hunkwork v0.1.0\n\n" + hunkLicense));
  const web = frame.locator("details").filter({ has: frame.locator("summary", { hasText: "@afitzgerald/hunkwork-web" }) });
  assert.equal((await web.locator("pre").textContent()).trim(), hunkLicense);
  assert.equal(await frame.locator("a,script").count(), 0);
  if (process.env.HYGIENE_EVIDENCE) {
    await page.screenshot({ path: `${process.env.HYGIENE_EVIDENCE}/${phone ? "iphone" : "mac"}.png` });
  }
  // Focus is restored by the dialog's queued close event.
  await page.evaluate(() => {
    window.aboutClosed = new Promise(resolve =>
      document.querySelector("#about-sheet").addEventListener("close", () => resolve(), { once: true }));
  });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.evaluate(() => window.aboutClosed);
  const trigger = page.getByRole("button", { name: phone ? "List options" : "Workspace options" });
  assert.ok(await trigger.evaluate(el => document.activeElement === el));
});
