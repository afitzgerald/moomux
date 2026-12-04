import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

test("iPhone notification callback survives a host switch; only the originating live pane attaches", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent:"iPhone", viewport:{width:393,height:852} });
  const calls = [];
  const id = "shared:x|1", alpha = "alpha.invalid", beta = "beta.invalid";
  let token = 1, route = { host:beta, id, token };
  let holdClaim = false, releaseClaim;
  await page.exposeFunction("mockNative", async (command,args) => {
    calls.push({command,args});
    if (command === "phone_notice_route") return route;
    if (command === "claim_phone_notice") {
      if (holdClaim) await new Promise(resolve => { releaseClaim = resolve; });
      if (route?.token !== args.token) return false;
      route = null;
      return true;
    }
    return {};
  });
  await page.addInitScript(({alpha,beta,id}) => {
    window.moomuxPhoneRefresh = true;
    window.attachAttempts = [];
    if (!localStorage.host) {
      localStorage.host = alpha;
      localStorage.computers = JSON.stringify([alpha,beta]);
    }
    window.__TAURI__ = {core:{Channel:class {},async invoke(command,args) {
      if (command === "watch") {
        window.tick = (state,archived=false) => args.snapshots.onmessage({
          sessions:[{id, name:args.host, project:"test", archived}], views:{[id]:{state}},
        });
        // The destination has no authoritative list yet.
        if (args.host === alpha) window.tick("working");
        return new Promise(() => {});
      }
      if (command === "attach") {
        window.attachAttempts.push(args.request.id);
        await mockNative(command,{host:args.request.host,id:args.request.id});
        return new Promise(() => {});
      }
      if (command === "take_pairing_links") return [];
      if (command === "session_action") return {};
      if (command === "claim_phone_notice") {
        const claimed = await mockNative(command,args);
        setTimeout(() => { window.handled = args.token; }, 0);
        return claimed;
      }
      return mockNative(command,args);
    }}};
  },{alpha,beta,id});
  await gotoStoredApp(page);
  // Wait for the *new* host's Watch, not just the storage write before reload.
  await page.waitForFunction(() => performance.getEntriesByType("navigation")[0].type === "reload" && typeof tick === "function");
  const attaches = () => calls.filter(c => c.command === "attach").map(c => c.args);
  assert.deepEqual(attaches(), []);
  await page.evaluate(() => tick("parked"));
  await page.getByRole("heading", {name:beta,exact:true}).first().waitFor();
  assert.ok(await page.locator("#terminal").isHidden());
  assert.deepEqual(attaches(), []);
  async function tap(host, session) {
    const next = ++token;
    route = {host,id:session,token:next};
    await page.evaluate(() => window.dispatchEvent(new Event("moomux-phone-notice")));
    await assertEventually(() => route === null);
    await page.waitForFunction(token => window.handled === token, next);
  }
  await page.evaluate(() => tick("working"));
  await tap(beta,id);
  await assertEventually(() => attaches().length === 1);
  assert.deepEqual(attaches(), [{host:beta,id}]);
  const focus = () => calls.filter(c => c.command === "set_phone_visible").at(-1)?.args;
  await assertEventually(() => focus()?.id === id && focus().host === beta);
  await page.evaluate(() => document.querySelector("#chooser").showModal());
  await assertEventually(() => focus()?.id === null);
  await page.evaluate(() => document.querySelector("#chooser").close("cancel"));
  await tap(beta,id);
  await page.locator("#manage").click();
  await page.locator("#pane-detach").click();
  await tap(beta,"deleted");
  await tap("forgotten.invalid",id);
  // The session was live when tapped, then archived while the native
  // response was in flight. Resolve against the latest Watch snapshot.
  holdClaim = true;
  const delayed = tap(beta,id);
  await assertEventually(() => Boolean(releaseClaim));
  await page.evaluate(() => tick("working",true));
  releaseClaim();
  await delayed;
  assert.deepEqual(await page.evaluate(() => window.attachAttempts), [id]);
  assert.deepEqual(attaches(), [{host:beta,id}]);
  assert.ok(!calls.some(c => c.command === "switch_computer" && c.args.host === "forgotten.invalid"));
});

async function assertEventually(check) {
  const end = Date.now() + 4000;
  while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check());
}
