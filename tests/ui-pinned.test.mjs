import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const platform of ["iPhone", "Macintosh"]) {
  test(`${platform}: pin badges follow Watch and preserve filtered session order`, async t => {
    const page = await browser.newPage({
      userAgent: platform, viewport: { width: platform === "iPhone" ? 393 : 960, height: 750 },
    });
    t.after(() => page.close());
    await page.addInitScript(desktop => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.example");
      const sessions = [
        { id: "7", name: "Review mobile layout" },
        { id: "4", name: "Review checkout", pinned: true },
        { id: "2", name: "Update fixtures" },
        { id: "8", name: "Review release", pinned: true, archived: true },
      ].map(s => ({ project: "Workspace", ...s }));
      const views = Object.fromEntries(sessions.map(s => [s.id, { state: "working" }]));
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "watch") {
          const redraw = () => args.snapshots.onmessage({ sessions, views });
          window.setCheckoutPinned = pinned => { sessions[1].pinned = pinned; redraw(); };
          redraw();
          return new Promise(() => {});
        }
      } } };
    }, platform === "Macintosh");
    await page.goto(appUrl);
    const list = page.locator("#sessions");
    await list.getByRole("heading", { name: "Workspace" }).waitFor();
    const names = () => list.locator(".row .name").allTextContents();
    const active = ["Review mobile layout", "Review checkout", "Update fixtures"];
    const pinned = name => list.getByRole("button", { name: `${name}: working, pinned`, exact: true });
    assert.deepEqual(await names(), active);
    assert.ok(await pinned("Review checkout").getByTitle("Pinned").isVisible());
    await page.evaluate(() => window.setCheckoutPinned(false));
    assert.ok(await list.getByRole("button", { name: "Review checkout: working", exact: true }).isVisible());
    assert.equal(await list.getByTitle("Pinned").count(), 0);
    await page.evaluate(() => window.setCheckoutPinned(true));
    assert.ok(await pinned("Review checkout").getByTitle("Pinned").isVisible());
    assert.deepEqual(await names(), active);
    await setListFilter(page, "Archived Only", true);
    assert.deepEqual(await names(), ["Review release"]);
    assert.ok(await pinned("Review release").isVisible());
    await revealSearch(page);
    await page.locator("#search").fill("review");
    assert.deepEqual(await names(), ["Review mobile layout", "Review checkout", "Review release"]);
    assert.equal(await list.getByTitle("Pinned").count(), 2);
  });
}
