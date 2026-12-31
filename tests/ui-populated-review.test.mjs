import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const mac of [true, false]) {
  const platform = mac ? "mac" : "iphone";
  test(`${platform}: populated-session web links and tmux Review dispatch independently`, async t => {
    const page = await browser.newPage({userAgent: mac ? "Macintosh" : "iPhone",
      viewport: {width: mac ? 1040 : 393, height: 820}});
    t.after(() => page.close());
    const fixture = demoBrowserFixture({desktop:mac});
    const pr = fixture.sessions[0].pr, ticket = "http://tickets.example.invalid/demo/42";
    await page.addInitScript(({fixture, mac}) => {
      localStorage.setItem("host", "fixture.invalid");
      window.moomuxDesktop = mac;
      window.trace = [];
      window.probes = [];
      window.__TAURI__ = {core: {Channel:class {}, async invoke(cmd, args) {
        if (cmd === "take_pairing_links") return [];
        if (cmd === "watch") {
          window.update = (id, fields, state) => {
            Object.assign(fixture.sessions.find(s => s.id === id), fields);
            if (state) Object.assign(fixture.views[id], {state, label:state});
            args.snapshots.onmessage(structuredClone(fixture));
          };
          update("0", {});
          return new Promise(() => {});
        }
        if (cmd === "attach") {
          trace.push(["attach", args.request.id]);
          return new Promise(() => {});
        }
        if (cmd === "phone_merge_target") {
          window.probes.push([args.pr, args.ticket]);
          return window.mergeInstalled ? (args.pr || args.ticket) : null;
        }
        if (cmd === "phone_terminal_link") {
          trace.push([cmd,args.destination.web.url]);
          window.lastMergePreference = args.mergeRight;
        }
        if (cmd === "open_inspector_tag") trace.push([cmd,args.url]);
        if (cmd === "session_action") {
          const {method, args: fields} = args.action;
          if (["Review","EnsureTmux"].includes(method)) trace.push([method, fields.id]);
          if (method === "Config") return {cfg:{projects:{Moomux:{},MergeRight:{}}}};
          return fixture.git[fields?.id]?.[method] || {};
        }
      }}};
    }, {fixture,mac});
    await gotoStoredApp(page);
    const appUrl = page.url();
    const manage = page.locator("#manage-sheet"), row = id => page.locator(`.row[data-session-id="${id}"]`);
    const ticketButton = mac ? page.getByRole("menuitem",{name:"Ticket",exact:true}) : page.locator("#phone-ticket-link");
    const prButton = mac ? page.getByRole("menuitem",{name:"Pull Request",exact:true}) : page.locator("#phone-pr-link");
    const route = mac ? "open_inspector_tag" : "phone_terminal_link";
    async function menu(id) {
      if (mac) await row(id).click({button:"right"});
      else await page.locator("#manage").click();
    }
    const logs = () => page.evaluate(() => window.trace);
    const update = (id, fields, state) => page.evaluate(args => window.update(...args), [id,fields,state]);
    if (!mac) await openPhoneRowDetails(page, fixture.sessions[0].name);
    await menu("0");
    assert.ok(await ticketButton.isHidden(), "bare ticket is never followed");
    await prButton.click();
    assert.deepEqual(await logs(), [[route,pr]]);
    if (!mac) {
      await page.locator("#back").click();
      await openPhoneRowDetails(page, fixture.sessions[1].name);
    }
    await update("1",{ticket,pr:"javascript:alert(1)"});
    await menu("1");
    assert.ok(await prButton.isHidden());
    await ticketButton.click();
    const expected = [[route,pr],[route,ticket]];
    assert.deepEqual(await logs(),expected);
    for (const bad of ["file:///tmp/f", "https://user:pass@example.invalid", "//example.invalid/t", "data:text/html,test"]) {
      await update("1",{ticket:bad,pr:bad});
      await menu("1");
      assert.ok(await ticketButton.isHidden() && await prButton.isHidden());
      if (mac) await page.keyboard.press("Escape");
      else await manage.getByRole("button",{name:"Close",exact:true}).click();
    }
    if (mac) {
      // An explicit select attaches once. Reviewing from the detached inspector must not attach again.
      await row("1").click();
      await page.locator("#detach").click();
      expected.push(["attach","1"]);
    }
    await page.locator(mac ? "#inspector-review" : "#phone-review").click();
    expected.push(["Review","1"]);
    if (!mac) expected.push(["attach","1"]);
    assert.deepEqual(await logs(),expected);
    // The sheet was opened live. A Watch park must disable Review without losing safe URL actions.
    if (mac) await page.locator("#mac-workspace-options").click();
    await page.locator("#manage").click();
    assert.ok(await page.locator("#review").isEnabled());
    await update("1",{ticket,pr},"parked");
    assert.ok(await page.locator("#review").isDisabled());
    if (mac) {
      await manage.getByRole("button",{name:"Close",exact:true}).click();
      await menu("1");
    }
    if (process.env.POPULATED_REVIEW_DIR) {
      await page.screenshot({path:`${process.env.POPULATED_REVIEW_DIR}/${platform}.png`});
    }
    await prButton.click();
    expected.push([route,pr]);
    assert.deepEqual(await logs(),expected);
    assert.equal(page.url(),appUrl);
    if (process.env.POPULATED_REVIEW_DIR) await writeFile(`${process.env.POPULATED_REVIEW_DIR}/${platform}.json`,JSON.stringify(await logs(),null,2));
    if (!mac) {
      const merge = manage.getByRole("button", {name:"Open in MergeRight"});
      const task = "https://linear.app/demo/issue/ENG-456";
      const github = "https://github.com/demo/repo/pull/17/files";
      await page.evaluate(() => { window.probes = []; window.mergeInstalled = true; });
      await update("1",{ticket:task,pr:github});
      await menu("1");
      await merge.waitFor();
      await ticketButton.click();
      assert.equal(await page.evaluate(() => lastMergePreference), true);
      await menu("1");
      await manage.getByRole("button",{name:"Close",exact:true}).click();
      await page.locator("#back").click();
      const options = page.getByRole("button",{name:"List options"});
      const settings = page.getByRole("button",{name:"Settings…",exact:true});
      const preference = page.getByLabel("Open PRs in MergeRight");
      await options.click();
      await settings.click();
      await page.getByLabel("Open tickets in MergeRight").uncheck();
      assert.ok(await preference.isChecked());
      if (process.env.PHONE_PR_EVIDENCE) await page.screenshot({path:`${process.env.PHONE_PR_EVIDENCE}/options.png`});
      await page.getByRole("dialog",{name:"Settings"}).getByRole("button",{name:"Done"}).click();
      await row("1").click(); // Parked rows open Details directly.
      await menu("1");
      await merge.waitFor();
      if (process.env.PHONE_PR_EVIDENCE) await page.screenshot({path:`${process.env.PHONE_PR_EVIDENCE}/actions.png`});
      await merge.click();
      assert.equal(await page.evaluate(() => lastMergePreference), true);
      assert.deepEqual((await logs()).at(-1), [route,github]);
      await menu("1");
      await ticketButton.click();
      assert.equal(await page.evaluate(() => lastMergePreference), false);
      await update("1",{pr:"",ticket:task});
      await menu("1");
      await merge.waitFor();
      assert.deepEqual(await page.evaluate(() => probes.at(-1)), [null,task]);
      await merge.click();
      assert.deepEqual((await logs()).at(-1), [route,task]);
      await page.evaluate(() => { window.mergeInstalled = false; });
      await menu("1");
      assert.ok(await merge.isHidden());
      await ticketButton.click();
      assert.equal(await page.evaluate(() => lastMergePreference), false);
      await page.reload();
      await options.click();
      await settings.click();
      assert.ok(await preference.isChecked());
      assert.equal(await page.getByLabel("Open tickets in MergeRight").isChecked(), false);
    }
  });
}
