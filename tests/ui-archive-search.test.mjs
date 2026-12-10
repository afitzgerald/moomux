import assert from "node:assert/strict";
import { setListFilter, withListFilters } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const platform of ["Macintosh", "iPhone"]) {
  test(`${platform}: name search spans both archive scopes and clear restores each scope`, async t => {
    const desktop = platform === "Macintosh";
    const page = await browser.newPage({
      userAgent: platform, viewport: { width: desktop ? 960 : 393, height: 800 },
    });
    t.after(() => page.close());
    await page.addInitScript(desktop => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.example");
      const sessions = [
        { id: "1", name: "Review checkout" },
        { id: "2", name: "Fix keyboard" },
        { id: "3", name: "Review release", archived: true },
        { id: "4", name: "Update fixtures", archived: true },
      ].map(session => ({ project: "Storefront", folder: "Triage", ticket: "DEMO-42", ...session }));
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "watch") {
          args.snapshots.onmessage({ sessions, views: {} });
          return new Promise(() => {});
        }
      } } };
    }, desktop);
    await page.goto(appUrl);
    const search = page.getByRole("searchbox");
    const archived = page.getByRole("checkbox", { name: "Archived Only" });
    const list = page.locator("#sessions");
    await list.getByRole("heading", { name: "Storefront" }).waitFor();
    const names = () => list.locator(".row:visible .name").allTextContents();
    for (const archivedOnly of [false, true]) {
      await setListFilter(page, "Archived Only", archivedOnly);
      const scoped = archivedOnly ? ["Review release", "Update fixtures"] : ["Review checkout", "Fix keyboard"];
      assert.deepEqual(await names(), scoped);
      await revealSearch(page);
      await search.fill("ViEw");
      assert.deepEqual(await names(), ["Review checkout", "Review release"]);
      for (const metadata of ["DEMO-42", "Triage", "Storefront"]) {
        await search.fill(metadata);
        assert.deepEqual(await names(), [], metadata);
      }
      await search.clear();
      assert.equal(await withListFilters(page, () => archived.isChecked()), archivedOnly);
      assert.deepEqual(await names(), scoped);
    }
  });
}
