import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { engine, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

for (const platform of ["iPhone", "Android"]) {
  test(`${platform}: overflow actions and Refresh use the shared controls without stealing row gestures`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      userAgent: platform, viewport: { width: 393, height: 700 }, isMobile: true, hasTouch: true,
    });
    await page.addInitScript(platform => {
      localStorage.setItem("host", "fixture");
      localStorage.setItem("row-menu-pilot", "off");
      localStorage.setItem("toolbar-refresh-pilot", "off");
      const sessions = Array.from({ length: 9 }, (_, i) => ({ id: String(i), name: `Session ${i}`, project: "Workspace" }));
      window.calls = [];
      let publish;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          publish = () => args.snapshots.onmessage({
            sessions: structuredClone(sessions),
            views: Object.fromEntries(sessions.map(({ id }) => [id, { state: "working" }])),
          });
          window.removeRow = id => { sessions.splice(sessions.findIndex(s => s.id === id), 1); publish(); };
          publish();
          return new Promise(() => {});
        }
        if (method === "refresh_watch") {
          calls.push("refresh");
          return new Promise(resolve => { window.finishRefresh = resolve; });
        }
        if (method === "attach") calls.push(`attach:${args.request.id}`);
        if (method !== "session_action") return;
        const { method: action, args: parameters } = args.action;
        if (action === "SetSessionPinned") {
          sessions.find(({ id }) => id === parameters.id).pinned = parameters.on;
          calls.push(`pin:${parameters.id}`);
          publish();
        }
        return {};
      } } };
    }, platform);
    await gotoStoredApp(page, { csp: true });
    // Safe-area insets come from CDP Emulation.setSafeAreaInsetsOverride; WebKit has no override, so
    // there the menu must stay inside the bare viewport instead.
    const inset = engine === "chromium" ? { top: 54, right: 10, bottom: 30, left: 10 } : { top: 0, right: 0, bottom: 0, left: 0 };
    if (engine === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: inset });
    }
    const trigger = n => page.getByRole("button", { name: `Actions for Session ${n}`, exact: true });
    const menu = n => page.getByRole("menu", { name: `Actions for Session ${n}`, exact: true });
    const capture = async name => {
      const dir = process.env.PHONE_CONTROLS_CAPTURE_DIR;
      if (dir) await page.screenshot({ path: join(dir, `${platform.toLowerCase()}-${name}.png`) });
    };
    const calls = () => page.evaluate(() => window.calls);
    await trigger(0).tap();
    await menu(0).waitFor();
    assert.equal(await trigger(0).getAttribute("aria-expanded"), "true");
    const target = await trigger(0).boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44);
    const pin = menu(0).getByRole("menuitem", { name: "Pin" });
    assert.ok((await pin.boundingBox()).height >= 44);
    await capture("row-menu");
    // Tapping another row outside the menu dismisses it without attaching that row.
    const last = page.locator('.row[data-session-id="8"]');
    const box = await last.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await menu(0).waitFor({ state: "hidden" });
    assert.deepEqual(await calls(), []);
    await trigger(8).tap();
    await menu(8).waitFor();
    const lowerMenu = await menu(8).boundingBox();
    assert.ok(lowerMenu.y >= inset.top && lowerMenu.y + lowerMenu.height <= 700 - inset.bottom);
    await menu(8).getByRole("menuitem", { name: "Pin" }).tap();
    await menu(8).waitFor({ state: "hidden" });
    assert.deepEqual(await calls(), ["pin:8"]);
    await trigger(0).focus();
    await page.keyboard.press("Enter");
    await menu(0).waitFor();
    if (platform === "Android") {
      assert.equal(await page.evaluate(() => window.moomuxAndroidBack()), true);
    } else await page.keyboard.press("Escape");
    await menu(0).waitFor({ state: "hidden" });
    assert.equal(await trigger(0).evaluate(el => document.activeElement === el), true);
    await trigger(0).tap();
    await menu(0).waitFor();
    await page.evaluate(() => removeRow("0"));
    await menu(0).waitFor({ state: "hidden" });
    assert.deepEqual(await calls(), ["pin:8"]);

    const options = page.getByRole("button", { name: "List options" });
    await options.tap();
    const refresh = page.getByRole("button", { name: "Refresh Sessions", exact: true });
    assert.equal(await refresh.getAttribute("data-pilot-toolbar-refresh"), "");
    assert.ok((await refresh.boundingBox()).height >= 44);
    await capture("refresh");
    await refresh.tap();
    assert.equal(await refresh.getAttribute("aria-busy"), "true");
    await refresh.tap();
    await options.tap();
    function pull(cancel = false) {
      return page.locator("#sessions").evaluate((list, cancel) => {
        list.scrollTop = 0;
        const touch = (clientX, clientY) => new Touch({ identifier: 0, target: list, clientX, clientY });
        const drag = (name, touches) => list.dispatchEvent(new TouchEvent(name, { touches }));
        drag("touchstart", [touch(100, 100)]);
        drag("touchmove", [touch(103, 200)]);
        const height = document.getElementById("phone-pull-refresh").style.height;
        drag(cancel ? "touchcancel" : "touchend", []);
        return height;
      }, cancel);
    }
    assert.equal(await pull(), "0px");
    assert.deepEqual(await calls(), ["pin:8", "refresh"]);
    await page.evaluate(() => finishRefresh());
    await page.waitForFunction(() => !document.getElementById("phone-refresh").hasAttribute("aria-busy"));
    await pull(true);
    assert.deepEqual(await calls(), ["pin:8", "refresh"]);
    await pull();
    assert.deepEqual(await calls(), ["pin:8", "refresh", "refresh"]);
    await page.evaluate(() => finishRefresh());
  });
}
