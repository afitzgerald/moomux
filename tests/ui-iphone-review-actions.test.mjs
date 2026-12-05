import { openPhoneRowDetails, swipePhoneRow } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("iPhone Git actions: inspect without attaching; review opens only the intended live pane", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, userAgent: "iPhone", isMobile: true, hasTouch: true,
  });
  const fixture = demoBrowserFixture();
  const { sessions } = fixture;
  // The canonical fixture has a populated diff and a terminal; hold Review
  // until the test explicitly acknowledges or refuses the command.
  await page.addInitScript(({ sessions, views, git }) => {
    localStorage.setItem("host", "demo");
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      window.calls.push(args?.action || { method, request: args?.request });
      if (method === "watch") {
        window.goOffline = () => args.snapshots.onmessage({ err: "Disconnected" });
        window.parkSession = id => {
          views[id].state = "parked";
          args.snapshots.onmessage({ sessions, views });
        };
        args.snapshots.onmessage({ sessions, views });
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") return new Promise(() => {});
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "Config") return { cfg: { projects: { Moomux: {}, MergeRight: { kind: "plain" } } } };
      if (action.method === "Changes") throw 'unknown method "Changes"';
      if (action.method === "Diff") {
        if (window.delayDiff) await new Promise(resolve => { window.finishDiff = resolve; });
        return git[action.args.id].Diff;
      }
      if (action.method === "Review") return new Promise((resolve, reject) => {
        window.finishReview = error => {
          delete window.finishReview;
          if (error) reject(Error(error));
          else resolve({});
        };
      });
    } } };
  }, fixture);
  await page.goto(appUrl);
  const cdp = await page.context().newCDPSession(page);
  const button = name => page.getByRole("button", { name, exact: true });
  const live = button(`${sessions[0].name}: needs-input`);
  const parked = button(`${sessions[2].name}: parked`);
  const logs = () => page.evaluate(() => calls.filter(c =>
    ["Review", "Diff", "attach"].includes(c.method)).map(c => [c.method, (c.args || c.request).id]));
  async function cancelSwipe(row, distance) {
    const box = await row.boundingBox();
    const point = d => [{ x: box.x + 12 + d, y: box.y + box.height / 2 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0) });
    for (const f of [.25, .5, .75, 1]) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(distance * f) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  }
  const shot = async name => {
    if (process.env.PHONE_REVIEW_EVIDENCE) {
      await page.screenshot({ path: `${process.env.PHONE_REVIEW_EVIDENCE}/${name}.png` });
    }
  };
  await live.waitFor();
  await openPhoneRowDetails(page, sessions[3].name);
  assert.ok(await button("View Changes").isDisabled());
  assert.ok(await button("Review in tmux").isDisabled());
  await button("‹ Sessions").tap();
  await cancelSwipe(live, 300);
  assert.deepEqual(await logs(), []);
  assert.equal(await page.locator(".row-action-tray").count(), 0);
  await swipePhoneRow(parked, 85);
  assert.deepEqual(await page.locator(".row-action-tray button").allTextContents(), ["Changes"]);
  await button("Changes").tap();
  await button("Show diff for reconnect.txt").waitFor();
  await button("Close").dispatchEvent("click"); // hidden on touch
  assert.ok(await parked.isVisible());
  await parked.tap();
  assert.ok(await button("Review in tmux").isDisabled());
  await button("View Changes").tap();
  await button("Close").dispatchEvent("click"); // hidden on touch
  await button("‹ Sessions").tap();
  await openPhoneRowDetails(page, sessions[0].name);
  assert.ok(await button("Review in tmux").isEnabled());
  await shot("detail");
  await button("View Changes").tap();
  await button("Show diff for terminal.toml").waitFor();
  await button("Close").dispatchEvent("click"); // hidden on touch
  assert.deepEqual(await logs(), [["Diff", "2"], ["Diff", "2"], ["Diff", "0"]]);
  assert.deepEqual(await page.evaluate(() => calls.filter(c => c.method === "Changes")), [
    { method: "Changes", args: { id: "2", request: { kind: "working" } } },
  ]);
  await button("Review in tmux").tap();
  await page.waitForFunction(() => !!window.finishReview);
  await button("‹ Sessions").tap();
  await page.evaluate(() => window.finishReview());
  assert.ok(await live.isVisible());
  assert.deepEqual((await logs()).slice(3), [["Review", "0"]]);
  await swipePhoneRow(live, 85);
  assert.deepEqual(await page.locator(".row-action-tray button").allTextContents(), ["Changes", "Review"]);
  await shot("swipe");
  await button("Review").tap();
  await page.evaluate(() => window.finishReview());
  await page.locator(".xterm-helper-textarea").waitFor({ state: "attached" });
  assert.deepEqual((await logs()).slice(3), [["Review", "0"], ["Review", "0"], ["attach", "0"]]);
  await button("‹ Sessions").tap();
  await openPhoneRowDetails(page, sessions[1].name);
  await button("Review in tmux").tap();
  await page.evaluate(() => window.finishReview("Review refused"));
  const refusal = page.getByRole("alertdialog");
  await refusal.getByText(/Review refused/).waitFor();
  await refusal.getByRole("button", { name: "OK" }).tap();
  await button("Review in tmux").tap();
  await page.evaluate(() => { window.parkSession("1"); window.finishReview(); });
  assert.ok(await button("Review in tmux").isDisabled());
  assert.deepEqual((await logs()).slice(6), [["Review", "1"], ["Review", "1"]]);
  await button("‹ Sessions").tap();
  await swipePhoneRow(parked, 300);
  await button("Show diff for reconnect.txt").waitFor();
  assert.deepEqual((await logs()).slice(8), [["Diff", "2"]]);
  await button("Close").dispatchEvent("click"); // hidden on touch
  await page.setViewportSize({ width: 320, height: 568 });
  await live.tap();
  const changes = button("View Changes");
  const bounds = await changes.boundingBox();
  assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= 320);
  const surface = await page.locator(".terminal-surface").elementHandle();
  const before = (await logs()).length;
  await changes.tap();
  await button("Show diff for terminal.toml").tap();
  await button("Done").dispatchEvent("click"); // hidden on touch
  await page.waitForFunction(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
  assert.ok(await surface.evaluate(node => node === document.querySelector(".terminal-surface")));
  assert.deepEqual((await logs()).slice(before), [["Diff", "0"]]);

  // A response requested by this pane must not open over the next selection.
  await page.evaluate(() => { window.delayDiff = true; });
  await changes.tap();
  await page.waitForFunction(() => !!window.finishDiff);
  await page.locator("#diff-sheet[open] [data-close]").dispatchEvent("click");
  await button("‹ Sessions").tap();
  await parked.tap();
  await page.evaluate(() => window.finishDiff());
  await page.waitForFunction(() => !document.querySelector("#phone-changes").disabled);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await button("‹ Sessions").tap();
  await button(`${sessions[3].name}: done`).tap();
  await page.locator(".terminal-surface").waitFor();
  assert.ok(await changes.isDisabled());
  await button("‹ Sessions").tap();
  await live.tap();
  await page.evaluate(() => window.goOffline());
  assert.ok(await changes.isDisabled());
});
