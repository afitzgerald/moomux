import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { launchBrowser, appUrl } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

const platforms = [
  { name: "Windows", userAgent: "Windows", desktop: true, localSocket: false },
  { name: "Ubuntu", userAgent: "Linux x86_64", desktop: true, localSocket: true },
  { name: "Mac", userAgent: "Macintosh", desktop: true, localSocket: true },
  { name: "mobile", userAgent: "Android", desktop: false, localSocket: false },
];

for (const { name, userAgent, desktop, localSocket } of platforms) {
  for (const host of ["", "fixture.example"]) {
    test(`${name} chooser on ${host ? "saved-host" : "fresh"} startup`, async t => {
      const page = await browser.newPage({ userAgent });
      t.after(() => page.close());
      await page.addInitScript(({ desktop, localSocket, host }) => {
        window.moomuxDesktop = desktop;
        window.moomuxLocalSocket = localSocket;
        if (host) localStorage.setItem("host", host);
        window.connectionCalls = [];
        window.__TAURI__ = { core: {
          Channel: class {},
          async invoke(command, args) {
            if (command === "switch_computer" || command === "watch") {
              window.connectionCalls.push([command, args.host]);
            }
          },
        } };
      }, { desktop, localSocket, host });
      await page.goto(appUrl);

      const connected = Boolean(host || localSocket);
      const chooser = page.locator("#chooser");
      if (connected) {
        await page.waitForFunction(() => window.connectionCalls.some(([name]) => name === "watch"));
        assert.equal(await chooser.isVisible(), false);
        if (desktop) await page.locator("#mac-workspace-options").click();
        await page.locator("#computer").click();
        if (name === "mobile") await page.locator("#manage-computers").click();
      }
      await chooser.waitFor({ state: "visible" });
      assert.equal(await page.locator("#phone-computer-menu").isVisible(), false);
      assert.equal(await chooser.getByLabel("Tailnet hostname").isVisible(), !connected || name !== "mobile");
      assert.deepEqual(await page.evaluate(() => window.connectionCalls),
        connected ? [["switch_computer", host], ["watch", host]] : []);

      assert.equal(await chooser.locator("#computers [data-host='']").count(), Number(localSocket));
      assert.deepEqual(await chooser.locator("#computers [aria-current=true]").allTextContents(),
        connected ? [host || "Local computer"] : []);
    });
  }
}
