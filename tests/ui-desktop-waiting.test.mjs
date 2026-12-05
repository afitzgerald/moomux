import assert from "node:assert/strict";
import {test} from "node:test";
import {gotoStoredApp, launchBrowser} from "./ui-browser.mjs";
import {demoBrowserFixture} from "./ui-demo-browser.mjs";

// The tray menu and the notification click (Windows, Ubuntu) and the Mac's menu bar item all
// reach the page as `moomux-select-waiting`, and the page tells Rust which session is selected.
for (const userAgent of ["Macintosh", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]) {
  test(`waiting selection reaches Rust and a tray or notification click selects it: ${userAgent}`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({userAgent, viewport:{width:1100,height:900}});
    page.setDefaultTimeout(5000);
    await page.addInitScript(fixture => {
      window.moomuxDesktop = true;
      localStorage.setItem("host", "fixture.invalid");
      window.selections = [];
      window.attaches = [];
      window.__TAURI__ = {core:{Channel:class {}, async invoke(method, args) {
        if (method === "watch") {
          window.changeState = state => {
            fixture.views["0"].state = state;
            args.snapshots.onmessage(structuredClone(fixture));
          };
          args.snapshots.onmessage(structuredClone(fixture));
          return new Promise(() => {});
        }
        if (method === "attach") { attaches.push(args.request.id); return new Promise(() => {}); }
        if (method === "set_waiting_selection") selections.push(args);
        if (method === "session_action" && args.action.method === "Config") return {cfg:{projects:{}}};
      }}};
    }, demoBrowserFixture({desktop:true}));
    await gotoStoredApp(page);
    const click = (id, host = "fixture.invalid") => page.evaluate(detail => {
      window.dispatchEvent(new CustomEvent("moomux-select-waiting", {detail}));
    }, {id, host});
    await page.waitForFunction(() => window.changeState);
    await page.evaluate(() => changeState("parked"));
    await click("0");
    assert.equal(await page.locator('#sessions [aria-current="true"]').count(), 0);
    await page.evaluate(() => changeState("needs-input"));
    await click("0", "another.invalid"); // Another computer's click is ignored.
    assert.equal(await page.locator('#sessions [aria-current="true"]').count(), 0);
    await click("0");
    assert.equal(await page.locator("#heading").innerText(), "Compare terminal renderers");
    assert.deepEqual(await page.evaluate(() => attaches), []); // Never attaches.
    assert.deepEqual(await page.evaluate(() => selections), [{host:"fixture.invalid", id:"0"}]);
  });
}
