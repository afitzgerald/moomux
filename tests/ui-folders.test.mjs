import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const desktop of [false, true]) {
  test(`${desktop ? "Mac" : "iPhone"}: folder membership follows visible sessions in daemon order`, async t => {
    const page = await browser.newPage({
      userAgent: desktop ? "Macintosh" : "iPhone",
      viewport: { width: desktop ? 960 : 393, height: 750 },
    });
    t.after(() => page.close());
    await page.addInitScript(desktop => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.example");
      const sessions = [
        { name: "Review checkout", folder: "Release", pinned: true },
        { name: "Check receipts", folder: "Release" },
        { name: "Update help" },
        { name: "Review shipping", folder: "Release" },
        { name: "Review invoices", folder: "Accounting", archived: true },
        { name: "Check beta build", folder: "Release", project: "Phone" },
      ].map((s, i) => ({ project: "Store", id: String(i), ...s }));
      const views = Object.fromEntries(sessions.map(s => [s.id, { state: "working" }]));
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "watch") {
          const redraw = () => args.snapshots.onmessage({ sessions, views });
          window.refile = () => { sessions[0].folder = "QA"; redraw(); };
          redraw();
          return new Promise(() => {});
        }
      } } };
    }, desktop);
    await page.goto(appUrl);
    const list = page.locator("#sessions");
    await list.getByRole("heading", { name: "Store" }).waitFor();
    const folders = name => list.getByRole("group", { name, exact: true });
    const names = locator => locator.locator(".row .name").allTextContents();
    assert.deepEqual(await names(list), ["Review checkout", "Check receipts", "Update help", "Review shipping", "Check beta build"]);
    assert.deepEqual(await list.getByRole("heading", { level: 3 }).allTextContents(), ["Release", "Release", "Release"]);
    assert.deepEqual(await names(folders("Release").nth(0)), ["Review checkout", "Check receipts"]);
    assert.deepEqual(await names(folders("Release").nth(1)), ["Review shipping"]);
    assert.deepEqual(await names(folders("Release").nth(2)), ["Check beta build"]);
    assert.ok(await folders("Release").first().getByRole("button", { name: "Review checkout: working, pinned" }).isVisible());
    if (!desktop) {
      // A folder header carries the same band and tab corners as its project's header.
      const band = el => { const s = getComputedStyle(el); return [s.backgroundColor, s.borderTopLeftRadius, s.borderBottomLeftRadius]; };
      const project = await list.locator(".folder-action-header").filter({ has: page.getByRole("heading", { name: "Store" }) }).evaluate(band);
      assert.deepEqual(await folders("Release").first().locator(".folder-action-header").evaluate(band), project);
      assert.deepEqual(project.slice(1), ["12px", "0px"]);
    }
    await page.evaluate(() => window.refile());
    assert.deepEqual(await names(folders("QA")), ["Review checkout"]);
    await setListFilter(page, "Archived Only", true);
    assert.deepEqual(await names(list), ["Review invoices"]);
    assert.deepEqual(await list.getByRole("heading", { level: 3 }).allTextContents(), ["Accounting"]);
    await revealSearch(page);
    await page.locator("#search").fill("review");
    assert.deepEqual(await names(list), ["Review checkout", "Review shipping", "Review invoices"]);
    assert.deepEqual(await list.getByRole("heading", { level: 3 }).allTextContents(), ["QA", "Release", "Accounting"]);
    await revealSearch(page);
    await page.locator("#search").fill("Release");
    assert.equal(await list.getByRole("heading").count(), 0);
  });
}
