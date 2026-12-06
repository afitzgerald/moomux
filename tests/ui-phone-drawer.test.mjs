import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("iPhone drawers: a grab handle, drag down to close, refusal respected, backdrop tap closes", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  await page.addInitScript(() => {
    localStorage.setItem("host", "a.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(m, a) {
      if (m === "watch") { a.snapshots.onmessage({ sessions: [{ id: "0", name: "T", project: "p" }], views: { 0: { state: "working" } } }); return new Promise(() => {}); }
      if (m === "take_pairing_links") return [];
      if (m === "session_action") return a.action.method === "Config" ? { cfg: { projects: { p: {} } } } : {};
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "T: working" }).waitFor();
  const sheet = page.locator("#chooser");
  const open = () => sheet.evaluate(d => d.showModal());
  // Drag from just below the sheet's top edge.
  const drag = distance => sheet.evaluate((d, distance) => {
    const top = d.getBoundingClientRect().top + 12, x = 200;
    const touch = y => new Touch({ identifier: 1, target: d, clientX: x, clientY: y });
    const fire = (type, y, elapsed) => {
      const event = new TouchEvent(type, {
        bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
      });
      Object.defineProperty(event, "timeStamp", { value: elapsed });
      d.dispatchEvent(event);
    };
    // Give the gesture 300 ms of event time, so a short pull is not a flick.
    fire("touchstart", top, 0);
    for (let i = 1; i <= 10; i++) fire("touchmove", top + distance * i / 10, i * 30);
    fire("touchend", top + distance, 300);
  }, distance);

  await open();
  assert.equal(await sheet.locator(".drawer-grabber").count(), 1);
  // Nothing (not even the hidden Done/Close) may widen a drawer: WebKit scrolls it sideways on focus.
  for (const id of ["phone-settings", "phone-notes", "phone-usage-sheet", "chooser", "about-sheet", "notice-history"]) {
    assert.equal(await page.evaluate(id => { const d = document.getElementById(id), was = d.open;
      if (!was) d.showModal(); const wide = d.scrollWidth - d.clientWidth; if (!was) d.close(); return wide; }, id), 0, id);
  }
  // A swipe up from the header strip scrolls the content: the drawer must not cancel it.
  assert.equal(await sheet.evaluate(d => {
    const top = d.getBoundingClientRect().top + 12;
    const touch = y => new Touch({ identifier: 1, target: d, clientX: 200, clientY: y });
    const fire = (type, y) => d.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
    }));
    fire("touchstart", top + 40);
    const scrolled = fire("touchmove", top + 20) && fire("touchmove", top);
    fire("touchend", top);
    return scrolled;
  }), true, "an upward swipe is not prevented");
  // Content scrolled down: a pull near the top scrolls it back instead of closing the sheet.
  assert.equal(await sheet.evaluate(d => {
    const list = Object.assign(document.createElement("div"), { innerHTML: '<div style="height:600px"></div>' });
    list.style.cssText = "height:60px; overflow:auto";
    d.querySelector(".drawer-grabber").after(list);
    list.scrollTop = 100;
    const top = list.getBoundingClientRect().top + 10;
    const touch = y => new Touch({ identifier: 1, target: list, clientX: 200, clientY: y });
    const fire = (type, y) => list.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
    }));
    fire("touchstart", top);
    for (let i = 1; i <= 10; i++) fire("touchmove", top + 20 * i);
    fire("touchend", top + 200);
    list.remove();
    return d.open;
  }), true, "a pull on scrolled content keeps the sheet open");
  await drag(60);
  assert.ok(await sheet.evaluate(d => d.open), "a short pull springs back");
  await drag(200);
  await page.waitForFunction(() => !document.querySelector("#chooser").open);

  await open();
  await sheet.evaluate(d => { d.oncancel = e => e.preventDefault(); });
  await drag(200);
  assert.ok(await sheet.evaluate(d => d.open), "a sheet that refuses to close stays open");
  await sheet.evaluate(d => { d.oncancel = null; });

  // A click outside the sheet's box lands on its backdrop.
  await page.mouse.click(200, 40);
  await page.waitForFunction(() => !document.querySelector("#chooser").open);
});
