import assert from "node:assert/strict";
import {test} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtemp, unlink, rmdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {engine, gotoStoredApp, launchBrowser} from "./ui-browser.mjs";
import {demoBrowserFixture} from "./ui-demo-browser.mjs";

// A native check with no page: run it once, in the Chromium pass.
test("waiting notifications reconcile and route through a recording sink", {skip:process.platform !== "darwin" || engine !== "chromium"}, async () => {
  const directory = await mkdtemp(join(tmpdir(),"moomux-notices-"));
  const binary = join(directory,"record");
  try {
    execFileSync("clang", ["-fobjc-arc","-framework","AppKit","-framework","UserNotifications",
      "tests/mac_notifications.m","src-tauri/src/mac_notifications.m","-o",binary]);
    execFileSync(binary);
  } finally {
    await unlink(binary).catch(error => { if (error.code !== "ENOENT") throw error; });
    await rmdir(directory);
  }
});

test("waiting menu selects current-host waiting details without attaching and has its own emoji preference", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh", colorScheme:"dark", viewport:{width:1100,height:900}});
  page.setDefaultTimeout(5000);
  await page.addInitScript(fixture => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    window.attaches = [];
    window.selections = [];
    window.menuEmoji = [];
    window.__TAURI__ = {core:{Channel:class {}, async invoke(method,args) {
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
      if (method === "set_waiting_menu_emoji") menuEmoji.push(args);
      if (method === "session_action" && args.action.method === "Config")
        return {cfg:{projects:{Moomux:{emoji:"🐮"}}}};
    }}};
  },demoBrowserFixture({desktop:true}));
  // An ordinary origin: localStorage on file: URLs need not survive the reload below.
  await gotoStoredApp(page);
  await page.waitForFunction(() => menuEmoji.length);
  const click = (id, host="fixture.invalid") => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent("moomux-select-waiting",{detail}));
  }, {id,host});
  const selected = () => page.locator('#sessions [aria-current="true"]').count();
  await click("0","another.invalid");
  await click("missing");
  await click("2"); // Parked.
  await click("4"); // Archived.
  await page.evaluate(() => changeState("parked"));
  await click("0");
  assert.equal(await selected(),0);
  await page.evaluate(() => changeState("needs-input"));
  await click("0");
  assert.equal(await page.locator("#heading").innerText(),"Compare terminal renderers");
  assert.ok(await page.locator("#attach").isVisible());
  assert.deepEqual(await page.evaluate(() => attaches),[]);
  assert.deepEqual(await page.evaluate(() => selections), [{host:"fixture.invalid",id:"0"}]);
  await page.locator("#mac-workspace-options").click();
  await page.locator("#settings").click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  assert.ok(await page.locator("#menu-bar-emoji").isChecked());
  if (process.env.MAC_MENU_CAPTURE) {
    await page.locator("#menu-bar-emoji").scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.MAC_MENU_CAPTURE});
  }
  await page.locator("#menu-bar-emoji").uncheck();
  assert.equal(await page.locator("#list-emoji").isChecked(), false); // Its own switch, off by default.
  assert.deepEqual(await page.evaluate(() => menuEmoji.at(-1)),{host:"fixture.invalid",emoji:{}});
  await page.reload();
  await page.waitForFunction(() => menuEmoji.length);
  assert.deepEqual(await page.evaluate(() => menuEmoji.at(-1)),{host:"fixture.invalid",emoji:{}});
});
