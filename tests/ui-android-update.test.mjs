import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, appVersion, launchBrowser } from "./ui-browser.mjs";

const android = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const feed = tags => tags.map(tag_name => ({ tag_name }));

for (const [name, userAgent, releases, shown] of [
  ["newer android release", android, feed(["mac-v99.0.0", "desktop-v99.0.0", "android-v99.0.0"]), true],
  ["same version", android, feed(["mac-v99.0.0", `android-v${appVersion}`]), false],
  ["desktop releases only", android, feed(["mac-v99.0.0", "desktop-v99.0.0"]), false],
  ["iPhone", iphone, feed(["android-v99.0.0"]), false],
]) test(`Android update notice: ${name}`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
  await page.route(/api\.github\.com\/repos\/afitzgerald\/moomux-tauri\/releases/, route =>
    route.fulfill({ json: releases, headers: { "access-control-allow-origin": "*" } }));
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.opened = [];
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id, url } = JSON.parse(data);
        if (url) opened.push(url);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      },
    };
    window.moomuxAndroidClipboard = { postMessage() {} };
    window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage?.({ data: "[]" })); } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") { args.snapshots.onmessage({ sessions: [], views: {} }); return new Promise(() => {}); }
      if (args?.action?.method === "Config") return { cfg: { projects: {} } };
      if (args?.action?.method === "Themes") return { themes: [] };
    } } };
  });
  await page.goto(appUrl);
  const notice = page.locator("#mac-app-update");
  if (shown) {
    await notice.locator("summary").waitFor();
    assert.ok((await notice.locator("summary").textContent()).includes(`${appVersion} → 99.0.0`));
    await notice.locator("summary").click();
    if (process.env.ANDROID_UPDATE_SHOT) await page.screenshot({ path: process.env.ANDROID_UPDATE_SHOT });
    await notice.getByRole("link", { name: "release page" }).click();
    await page.waitForFunction(() => opened.length === 1);
    assert.deepEqual(await page.evaluate(() => opened),
      ["https://github.com/afitzgerald/moomux-tauri/releases/tag/android-v99.0.0"]);
  } else {
    await page.waitForTimeout(500);
    assert.equal(await notice.isHidden(), true);
  }
});
