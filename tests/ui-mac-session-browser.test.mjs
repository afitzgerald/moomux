import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// The desktop session browser, as on the phones: a remote computer's dev server opens through
// the computer (mac_browser.m, desktop_browser.rs), and the browser data of ended sessions is swept.
const agents = {
  Mac: "Macintosh",
  Windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  Ubuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)",
};
for (const [platform, userAgent] of Object.entries(agents)) for (const remote of [true, false]) test(`${platform} dev-server links on a ${remote ? "remote" : "local"} computer`, async t => {
  // The Mac opens links with Command and its own opener; Windows and Ubuntu use Control.
  const mac = platform === "Mac", modifier = mac ? "Meta" : "Control";
  const opener = mac ? "open_mac_terminal_url" : "open_external_url";
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1060, height: 800 } });
  await page.addInitScript(({ remote, opener }) => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    if (remote) localStorage.setItem("host", "fixture.invalid");
    window.calls = [];
    const osc = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (["mac_browser", opener, "sweep_phone_browsers"].includes(method)) calls.push([method, args]);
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
  }, { remote, opener });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Session 7: working" }).click();
  async function click(text) {
    const row = page.locator(".xterm-rows > div").filter({ hasText: text });
    await row.hover({ position: { x: 10, y: 5 }, force: true });
    await row.click({ position: { x: 10, y: 5 }, modifiers: [modifier], force: true });
  }
  const calls = method => page.evaluate(method => calls.filter(([m]) => m === method).map(([, a]) => a), method);
  await click("dev server");
  await click("web page");
  await page.waitForFunction(() => calls.filter(([m]) => m !== "sweep_phone_browsers").length === 2);
  const instance = await page.evaluate(() => activeInstance);
  if (remote) {
    assert.deepEqual(await calls("mac_browser"), [{ instance, url: "http://localhost:3000/app" }]);
    assert.deepEqual(await calls(opener), [{ url: "https://example.invalid/docs", ...(mac && { mergeRight: false }) }]);
  } else {
    // A local dev server is on this computer: the system browser opens it.
    assert.deepEqual(await calls("mac_browser"), []);
    assert.deepEqual((await calls(opener)).map(a => a.url),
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
