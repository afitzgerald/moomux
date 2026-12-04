import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

test("Mac Core: local Pair result, refusal, stale reply and switching TCP/local", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1050, height: 910 } });
  const evidence = process.env.MAC_PAIR_EVIDENCE;
  const requests = [];
  await page.exposeFunction("record", request => requests.push(request));
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "switch_computer") await window.record({ method, ...args });
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (method === "session_action") {
        if (args.action.method === "Config") return { cfg: { projects: {} } };
        if (args.action.method === "Pair") {
          await window.record({ host: args.host, action: args.action });
          return new Promise((resolve, reject) => { window.resolvePair = resolve; window.rejectPair = reject; });
        }
        return {};
      }
      return [];
    } } };
  });
  await gotoStoredApp(page);
  const button = name => page.getByRole("button", { name, exact: true });
  const settings = async () => {
    await page.locator("#mac-workspace-options").click();
    await button("Settings…").click();
  };
  const pair = button("Pair iPhone…");
  const qr = page.getByRole("img", { name: "Pairing QR code" });
  const endpoint = page.locator("#core-endpoint");
  const link = "moomux://connect?host=fixture.ts.net&port=45877&name=Lab+Mac";
  const reply = { pairing: { link, name: "Lab Mac", owner: "fixture@example.invalid", turned_on: true } };
  async function begin() {
    await page.evaluate(() => { delete window.resolvePair; });
    await pair.click();
    await page.waitForFunction(() => !!window.resolvePair);
    assert.ok(await pair.isDisabled());
    assert.ok(await qr.isHidden());
  }
  await settings();
  await button("General").click();
  assert.equal(await endpoint.innerText(), "Local Unix socket · connected");
  await begin();
  await pair.evaluate(el => el.click());
  await page.evaluate(reply => resolvePair(reply), reply);
  await qr.waitFor();
  assert.equal(await page.locator("#mac-pair-link").innerText(), link);
  assert.match(await page.locator("#mac-pair-owner").innerText(), /fixture@example.invalid.*listener is now on/);
  if (evidence) {
    await qr.screenshot({ path: `${evidence}/qr.png` });
    await page.screenshot({ path: `${evidence}/success.png` });
  }
  await begin();
  await page.evaluate(() => rejectPair("Tailscale is not running."));
  await page.getByText("Could not pair: Tailscale is not running.").waitFor();
  assert.ok(await qr.isHidden());
  if (evidence) await page.screenshot({ path: `${evidence}/refused.png` });
  await begin();
  await page.evaluate(() => resolvePair({}));
  await page.getByText(/incomplete pairing result/).waitFor();
  assert.ok(await qr.isHidden());
  await begin();
  await button("Done").click();
  await settings();
  await button("General").click();
  await page.evaluate(reply => resolvePair(reply), reply);
  await page.waitForFunction(() => !document.getElementById("pair-iphone").disabled);
  assert.ok(await qr.isHidden());
  await button("Change core…").click();
  await page.locator("#host").fill("fixture.ts.net:46800");
  await page.locator("#save-computer").click();
  await button("fixture.ts.net:46800").click();
  await settings();
  await button("General").click();
  assert.equal(await endpoint.innerText(), "TCP: fixture.ts.net:46800 · connected");
  assert.ok(await pair.isDisabled());
  assert.ok(await qr.isHidden());
  if (evidence) await page.screenshot({ path: `${evidence}/tcp.png` });
  await button("Change core…").click();
  await button("Local computer").click();
  await settings();
  await button("General").click();
  assert.equal(await endpoint.innerText(), "Local Unix socket · connected");
  assert.ok(await pair.isEnabled());
  assert.deepEqual(requests.filter(r => r.action), Array(4).fill({ host: "", action: { method: "Pair" } }));
  assert.deepEqual(requests.filter(r => r.method && !r.restoring).map(r => r.host), ["fixture.ts.net:46800", ""]);
  if (evidence) await writeFile(`${evidence}/trace.json`, JSON.stringify({ mocked: true, link, requests }, null, 2));
});
