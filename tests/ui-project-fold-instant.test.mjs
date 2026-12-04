import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// A project fold is a write to the core plus a Config read. On a phone over a
// relayed tailnet that is about a second, so the list must not wait for it.
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const platform of ["Macintosh", "iPhone"]) {
  test(`${platform}: a project folds before the core saves it, and a refused save puts it back`, async t => {
    const desktop = platform === "Macintosh";
    const sessions = [
      { id: "1", name: "Fix checkout", project: "Store" },
      { id: "2", name: "Ship release", project: "Store" },
    ];
    const cfg = { projects: { Store: { collapsed: true } }, order: ["Store"] };
    let release;
    const writes = [];
    const page = await browser.newPage({ userAgent: platform, viewport: { width: desktop ? 960 : 393, height: 800 } });
    t.after(() => page.close());
    await page.exposeFunction("coreAction", async action => {
      if (action.method === "Config") return { cfg };
      if (action.method === "Themes") return { themes: [] };
      if (action.method === "AgentOptions") return { agents: [] };
      if (action.method !== "SetProjectCollapsed") throw Error(`Unexpected action ${action.method}`);
      writes.push(action.args);
      // Held until the test settles it, like a slow link.
      await new Promise((resolve, reject) => { release = ok => ok ? resolve() : reject(Error("write refused")); });
      cfg.projects[action.args.project].collapsed = action.args.on;
    });
    await page.addInitScript(({ desktop, sessions }) => {
      localStorage.setItem("host", "fixture.example");
      window.moomuxDesktop = desktop;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          args.snapshots.onmessage({ sessions, views: {} });
          return new Promise(() => {});
        }
        if (method === "session_action") return window.coreAction(args.action);
      } } };
    }, { desktop, sessions });
    await gotoStoredApp(page);
    const rows = () => page.locator("#sessions .row .name").allTextContents();
    const header = page.locator(`.list-disclosure[data-fold-key=${JSON.stringify(JSON.stringify(["project", "", "Store"]))}]`);
    await header.waitFor();
    await page.waitForFunction(() => !document.querySelector("#sessions .row"));

    await header.click();
    await page.waitForFunction(() => document.querySelectorAll("#sessions .row").length === 2, null, { timeout: 1000 });
    assert.deepEqual(writes, [{ project: "Store", on: false }]);
    release(true);
    await page.waitForFunction(() => !document.querySelector(".list-disclosure")?.disabled);
    assert.deepEqual(await rows(), ["Fix checkout", "Ship release"]);

    await header.click();
    await page.waitForFunction(() => !document.querySelector("#sessions .row"), null, { timeout: 1000 });
    release(false);
    await page.getByText(/write refused/).waitFor();
    await page.waitForFunction(() => document.querySelectorAll("#sessions .row").length === 2);
    assert.equal(cfg.projects.Store.collapsed, false);
  });
}
