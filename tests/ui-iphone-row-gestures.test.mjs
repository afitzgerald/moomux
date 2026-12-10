import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import test from "node:test";
import { appUrl, engine, launchBrowser, phoneUserAgents, touchscreen } from "./ui-browser.mjs";
import { sendTouches } from "./ui-phone-row-details.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} trailing swipe reveals row actions; only explicit selection or a full swipe acts`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true,
      viewport: { width: 393, height: 780 } });
    await page.addInitScript(() => {
      localStorage.setItem("host", "fixture");
      window.calls = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          const sessions = Array.from({ length: 40 }, (_, i) => ({ id: String(i), name: `Row ${i}`, project: "Test" }));
          window.sessions = sessions;
          window.publish = () => args.snapshots.onmessage({ sessions, views: Object.fromEntries(sessions.map(({ id }) =>
            [id, { state: id === "1" ? "parked" : "working" }])) });
          publish();
        }
        if (method === "attach") {
          calls.push(["attach", args.request.id]);
          return new Promise(() => {});
        }
        if (method === "session_action") {
          const { method, args: { id, on } } = args.action;
          // Passive Details may read Git status; neither read changes the row.
          if (method === "WorktreeStatus" || method === "ChangeSummary") return {};
          calls.push([method, id, on]);
          sessions.find(s => s.id === id)[method === "SetSessionPinned" ? "pinned" : "archived"] = on;
          publish();
        }
      } } };
    });
    await page.goto(appUrl);
    const button = name => page.getByRole("button", { name, exact: true });
    const live = button("Row 0: working");
    const cdp = await touchscreen(page);
    async function gesture(row, dx, dy, finish = "touchEnd") {
      // Back and list scrolling animate; touching a moving or offscreen row misses it.
      await row.scrollIntoViewIfNeeded();
      const r = await row.evaluate(async el => {
        let bounds = el.getBoundingClientRect();
        for (let still = 0; still < 3;) {
          await new Promise(requestAnimationFrame);
          const next = el.getBoundingClientRect();
          still = next.x === bounds.x && next.y === bounds.y ? still + 1 : 0;
          bounds = next;
        }
        const { x, y, width, height } = bounds;
        return { x, y, width, height };
      });
      assert.ok(r.width && r.height, "gesture target has no box");
      const x = dx < -180 ? r.x + r.width - 4 : r.x + r.width / 2, y = r.y + r.height / 2;
      await sendTouches(cdp, [["touchStart", [{ x, y }]],
        ...[0.25, 0.5, 0.75, 1].map(step => ["touchMove", [{ x: x + dx * step, y: y + dy * step }]]), [finish]]);
    }
    const calls = () => page.evaluate(() => window.calls);
    const tray = page.getByRole("group", { name: "Actions for Row 0", exact: true });
    await gesture(live, -84, 3);
    assert.deepEqual(await tray.getByRole("button").allTextContents(), ["Details", "Pin", "Archive"]);
    assert.ok(await live.isVisible());
    assert.deepEqual(await calls(), []);
    await tray.getByRole("button", { name: "Details" }).tap();
    assert.equal(await page.locator("#heading").innerText(), "Row 0");
    assert.deepEqual(await calls(), []);
    await page.locator("#back").tap();
    await gesture(live, -285, 0, "touchCancel");
    assert.ok(await tray.isHidden());
    await gesture(live, -84, 0);
    await gesture(tray.getByRole("button", { name: "Details" }), 65, 0);
    assert.ok(await tray.isHidden());
    await gesture(live, 70, 0);
    await gesture(live, -25, 0);
    assert.ok(await live.isVisible());
    if (engine === "webkit") await page.evaluate(() => {
      window.moves = [];
      addEventListener("touchmove", event => moves.push(event.defaultPrevented));
    });
    await gesture(button("Row 5: working"), -13, -112);
    if (engine === "chromium") {
      // The browser scrolls after it acknowledges the touches.
      await page.waitForFunction(() => document.querySelector("#sessions").scrollTop > 0);
    } else {
      // WebKit's test touches never scroll natively. Check what lets the browser scroll: the row
      // allows vertical panning and every move reaches the window uncancelled.
      assert.match(await button("Row 5: working").evaluate(el => getComputedStyle(el).touchAction), /pan-y|auto|manipulation/);
      assert.deepEqual(await page.evaluate(() => moves), [false, false, false, false]);
    }
    assert.ok(await page.getByRole("group", { name: "Actions for Row 5", exact: true }).isHidden());
    assert.deepEqual(await calls(), []);
    await live.focus();
    await page.keyboard.press("Tab");
    assert.ok(await button("Details for Row 0").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Enter");
    assert.ok(await button("Attach terminal").isVisible());
    await page.locator("#back").tap();
    await button("Row 1: parked").tap();
    assert.ok(await button("Attach terminal").isHidden());
    assert.deepEqual(await calls(), []);
    await page.locator("#back").tap();
    await gesture(live, -84, 0);
    await button("Pin").tap();
    assert.deepEqual(await calls(), [["SetSessionPinned", "0", true]]);
    await gesture(button("Row 0: working, pinned"), -84, 0);
    await button("Unpin").tap();
    await gesture(live, -285, 0);
    assert.ok(await live.isHidden());
    await setListFilter(page, "Archived Only", true);
    await gesture(live, -84, 1);
    await tray.getByRole("button", { name: "Unarchive" }).tap();
    await setListFilter(page, "Archived Only", false);
    assert.deepEqual(await calls(), [
      ["SetSessionPinned", "0", true], ["SetSessionPinned", "0", false],
      ["SetSessionArchived", "0", true], ["SetSessionArchived", "0", false],
    ]);
    await gesture(live, -84, 0);
    await tray.getByRole("button", { name: "Archive" }).tap();
    await setListFilter(page, "Archived Only", true);
    await gesture(live, -285, 0);
    assert.deepEqual((await calls()).slice(4), [
      ["SetSessionArchived", "0", true], ["SetSessionArchived", "0", false],
    ]);
    await setListFilter(page, "Archived Only", false);
    await gesture(button("Row 1: parked"), -84, 0);
    await page.getByRole("group", { name: "Actions for Row 1", exact: true }).getByRole("button", { name: "Details" }).tap();
    assert.ok(await button("Attach terminal").isHidden());
    await page.locator("#back").tap();
    await live.tap();
    assert.deepEqual((await calls()).filter(([method]) => method === "attach"), [["attach", "0"]]);
  });
}
