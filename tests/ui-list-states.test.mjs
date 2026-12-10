import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const platform of ["Macintosh", "iPhone"]) {
  test(`${platform}: Watch and Config distinguish connection, empty, and filtered states`, async t => {
    const desktop = platform === "Macintosh";
    const page = await browser.newPage({
      userAgent: platform, viewport: { width: desktop ? 960 : 393, height: 800 },
    });
    t.after(() => page.close());
    await page.addInitScript(desktop => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "studio.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          window.watchCount = (window.watchCount || 0) + 1;
          window.publish = args.snapshots.onmessage;
          return new Promise((_, reject) => { window.disconnect = () => reject("network unavailable"); });
        }
        if (method === "session_action" && args.action.method === "Config") {
          return new Promise(resolve => { window.configReply = resolve; });
        }
      } } };
    }, desktop);
    await page.goto(appUrl);
    const message = page.locator("#list-state");
    const footer = page.locator("#status");
    const newSession = page.getByRole("button", { name: "New session" });
    const row = page.getByRole("button", { name: "Review release: working", exact: true });
    const search = page.getByRole("searchbox");
    const empty = () => page.evaluate(() => window.publish({ sessions: [], views: {} }));
    const populate = () => page.evaluate(() => window.publish({
      sessions: [{ id: "1", name: "Review release", project: "Store" }], views: { 1: { state: "working" } },
    }));
    assert.equal(await footer.innerText(), "Connecting…");
    assert.ok(await newSession.isDisabled());
    assert.ok(await message.isHidden());
    await page.evaluate(() => window.disconnect());
    await footer.getByText(/disconnected · network unavailable/).waitFor();
    assert.ok(await message.isHidden());
    await page.waitForFunction(() => window.watchCount === 2);
    await empty();
    await page.evaluate(() => window.configReply({ cfg: { projects: {} } }));
    assert.match(await message.innerText(), /^No projects yet/);
    await populate();
    assert.ok(await message.isHidden());
    assert.ok(await row.isVisible());
    await revealSearch(page);
    await search.fill("missing");
    assert.equal(await message.innerText(), "No matching sessions.");
    await search.clear();
    await empty();
    await page.evaluate(() => window.configReply({ cfg: { projects: { Store: {} } } }));
    assert.equal(await message.innerText(), "No sessions.");
    await populate();
    await empty();
    await page.evaluate(() => window.configReply({}));
    assert.equal(await message.innerText(), "No sessions.");
    await populate();
    await page.evaluate(() => window.publish({ sessions: null, views: {}, err: "inventory unavailable" }));
    assert.match(await footer.innerText(), /Could not load sessions: inventory unavailable/);
    assert.ok(await row.isVisible());
    assert.equal(await message.innerText(), "Showing last known sessions.");
    await populate();
    assert.ok(await message.isHidden());
    assert.ok(await newSession.isEnabled());
    await page.evaluate(() => window.disconnect());
    await footer.getByText(/disconnected · network unavailable/).waitFor();
    assert.ok(await row.isVisible());
    assert.ok(await newSession.isDisabled());
    assert.equal(await message.innerText(), "Showing last known sessions.");
    if (process.env.LIST_STATE_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.LIST_STATE_CAPTURE_DIR}/${desktop ? "mac" : "iphone"}.png` });
    }
  });
}
