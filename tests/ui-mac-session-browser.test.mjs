import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// The Mac's session browser, as on the phones: a remote computer's dev server opens through
// the computer (mac_browser.m), and the browser data of ended sessions is swept.
for (const remote of [true, false]) test(`Mac dev-server links on a ${remote ? "remote" : "local"} computer`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1060, height: 800 } });
  await page.addInitScript(remote => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    if (remote) localStorage.setItem("host", "fixture.invalid");
    window.calls = [];
    const osc = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (["mac_browser", "open_mac_terminal_url", "sweep_phone_browsers"].includes(method)) calls.push([method, args]);
      if (method === "watch") {
        window.publish = ids => args.snapshots.onmessage({
          sessions: ids.map(id => ({ id, project: "Test", name: `Session ${id}` })),
          views: Object.fromEntries(ids.map(id => [id, { state: "working" }])),
        });
        publish(["7", "8"]);
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        window.activeInstance = args.request.instance;
        args.bytes.onmessage(new TextEncoder().encode([
          osc("http://localhost:3000/app", "dev server"), osc("https://example.invalid/docs", "web page"),
        ].join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (args?.action?.method === "Config") return { cfg: { projects: { Test: {} } } };
    } } };
  }, remote);
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Session 7: working" }).click();
  async function click(text) {
    const row = page.locator(".xterm-rows > div").filter({ hasText: text });
    await row.hover({ position: { x: 10, y: 5 } });
    await row.click({ position: { x: 10, y: 5 }, modifiers: ["Meta"] });
  }
  const calls = method => page.evaluate(method => calls.filter(([m]) => m === method).map(([, a]) => a), method);
  await click("dev server");
  await click("web page");
  await page.waitForFunction(() => calls.filter(([m]) => m !== "sweep_phone_browsers").length === 2);
  const instance = await page.evaluate(() => activeInstance);
  if (remote) {
    assert.deepEqual(await calls("mac_browser"), [{ instance, url: "http://localhost:3000/app" }]);
    assert.deepEqual(await calls("open_mac_terminal_url"), [{ url: "https://example.invalid/docs", mergeRight: false }]);
  } else {
    // A local dev server is on this Mac: the system browser opens it.
    assert.deepEqual(await calls("mac_browser"), []);
    assert.deepEqual((await calls("open_mac_terminal_url")).map(a => a.url),
      ["http://localhost:3000/app", "https://example.invalid/docs"]);
  }

  // The row menu's Open Browser, like the iPhone's More > Browser.
  await page.locator('#sessions .row[data-session-id="7"]').click({ button: "right" });
  const item = page.getByRole("menuitem", { name: "Open Browser", exact: true });
  if (remote) {
    await item.click();
    await page.waitForFunction(() => calls.filter(([m]) => m === "mac_browser").length === 2);
    assert.deepEqual((await calls("mac_browser")).at(-1), { instance });
  } else {
    assert.equal(await item.count(), 0);
    await page.keyboard.press("Escape");
  }

  // Ended sessions lose their browser data, as on the phones.
  await page.evaluate(() => publish(["7"]));
  if (remote) {
    await page.waitForFunction(() => calls.filter(([m]) => m === "sweep_phone_browsers").length === 2);
    assert.deepEqual(await calls("sweep_phone_browsers"), [
      { host: "fixture.invalid", sessions: ["7", "8"] }, { host: "fixture.invalid", sessions: ["7"] },
    ]);
  } else {
    assert.deepEqual(await calls("sweep_phone_browsers"), []);
  }
});
