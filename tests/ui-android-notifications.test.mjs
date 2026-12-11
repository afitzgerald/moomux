import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Android background refresh (phone_refresh.rs, PhoneRefresh.kt) shares the iPhone's page side:
// saved computers sync to the native poll, a tapped notification opens its session, and banners
// while the app is open skip the session on screen.
test("Android syncs saved computers for background refresh and opens a tapped notification's session", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 },
  });
  await page.addInitScript(() => {
    window.moomuxPhoneRefresh = true;
    localStorage.host = "studio.invalid";
    localStorage.computers = JSON.stringify(["studio.invalid"]);
    window.calls = [];
    window.banners = [];
    window.refreshJob = [];
    window.moomuxAndroidRefresh = { postMessage: m => refreshJob.push(m) };
    window.moomuxAndroidNotices = { postMessage: notices => banners.push(notices) };
    let route = null;
    window.tapNotice = id => {
      route = { token: 7, host: "studio.invalid", id };
      dispatchEvent(new Event("moomux-phone-notice"));
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      calls.push([command, args]);
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "w", name: "Waiting", project: "Demo" }],
          views: { w: { state: "needs-input" } } });
        return new Promise(() => {});
      }
      if (command === "attach") return new Promise(() => {});
      if (command === "phone_notice_route") return route;
      if (command === "claim_phone_notice") {
        const claimed = route?.token === args.token;
        if (claimed) route = null;
        return claimed;
      }
      if (command === "take_pairing_links") return [];
      return {};
    } } };
  });
  await gotoStoredApp(page);
  await page.waitForFunction(() => calls.some(([c]) => c === "sync_phone_refresh_hosts"));
  const sync = await page.evaluate(() => calls.find(([c]) => c === "sync_phone_refresh_hosts")[1]);
  assert.deepEqual(sync.hosts, ["studio.invalid"]);
  assert.equal(await page.evaluate(() => refreshJob.at(-1)), "schedule");

  await page.getByRole("button", { name: "Waiting: needs-input" }).waitFor();
  await page.evaluate(() => tapNotice("w"));
  await page.waitForFunction(() => calls.some(([c, a]) => c === "attach" && a.request.id === "w"));
  assert.ok(await page.evaluate(() => calls.some(([c, a]) => c === "claim_phone_notice" && a.token === 7)));

  // Banners while the app is open: Rust leaves out the session on screen, so the page reports it.
  await page.waitForFunction(() => calls.some(([c, a]) => c === "set_phone_visible" && a.id === "w"));
  assert.deepEqual(await page.evaluate(() => calls.findLast(([c]) => c === "set_phone_visible")[1]),
    { host: "studio.invalid", id: "w" });
  // Rust computes the banners and the page hands them to MainActivity.
  const notices = JSON.stringify({ post: [{ host: "studio.invalid", id: "x" }], cancel: [] });
  await page.evaluate(detail => dispatchEvent(new CustomEvent("moomux-android-notices", { detail })), notices);
  assert.deepEqual(await page.evaluate(() => banners), [notices]);
});

test("Android cancels the background refresh job while no computer is saved", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 },
  });
  await page.addInitScript(() => {
    window.moomuxPhoneRefresh = true;
    localStorage.computers = JSON.stringify([]);
    window.refreshJob = [];
    window.moomuxAndroidRefresh = { postMessage: m => refreshJob.push(m) };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      return command === "take_pairing_links" ? [] : {};
    } } };
  });
  await gotoStoredApp(page);
  await page.waitForFunction(() => refreshJob.length > 0);
  assert.deepEqual(await page.evaluate(() => refreshJob), ["cancel"]);
});
