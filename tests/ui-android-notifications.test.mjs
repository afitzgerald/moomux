import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Android background refresh (phone_refresh.rs, PhoneRefresh.kt) shares the iPhone's page side:
// saved computers sync to the native poll, and a tapped notification opens its session.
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

  await page.getByRole("button", { name: "Waiting: needs-input" }).waitFor();
  await page.evaluate(() => tapNotice("w"));
  await page.waitForFunction(() => calls.some(([c, a]) => c === "attach" && a.request.id === "w"));
  assert.ok(await page.evaluate(() => calls.some(([c, a]) => c === "claim_phone_notice" && a.token === 7)));
});
