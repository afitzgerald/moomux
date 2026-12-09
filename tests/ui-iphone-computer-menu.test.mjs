import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const colorScheme of ["light", "dark"]) {
  test(`320px ${colorScheme} iPhone keeps quick switch, management and adding separate`, async t => {
    const page = await browser.newPage({
      userAgent: "iPhone", viewport: { width: 320, height: 568 },
      isMobile: true, hasTouch: true, colorScheme,
    });
    page.setDefaultTimeout(5000);
    t.after(() => page.close());
    const current = "100.64.0.1";
    const named = "100.64.0.2";
    const alternate = `${named}:8765`;
    const endpointChanges = [];
    let refuseSwitch;
    const refusal = new Promise((_, reject) => { refuseSwitch = reject; });
    let pendingRefusal = true;
    await page.exposeFunction("switchFixture", (host, restoring) => {
      if (restoring) return;
      endpointChanges.push(host);
      if (pendingRefusal) return refusal;
    });
    await page.addInitScript(({ current, named, alternate }) => {
      if (!localStorage.getItem("host")) {
        localStorage.setItem("host", current);
        localStorage.setItem("computers", JSON.stringify([current, named, alternate]));
        localStorage.setItem(`computer-name:${current}`, "Demo Mac");
        localStorage.setItem(`computer-name:${named}`, "Studio");
        localStorage.setItem(`computer-name:${alternate}`, "Studio");
      }
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "switch_computer") await switchFixture(args.host, Boolean(args.restoring));
        if (command === "watch") {
          args.snapshots.onmessage({ sessions: [{ id: "0", name: "Review the mobile file list" }],
            views: { 0: { state: "parked" } } });
        }
        if (command === "take_pairing_links") return [];
        if (command === "scan_pairing_qr") throw Error("QR scanning is unavailable on this device.");
      } } };
    }, { current, named, alternate });
    await gotoStoredApp(page);
    await page.getByRole("button", { name: "Review the mobile file list: parked" }).waitFor();
    const title = page.locator("#computer");
    assert.equal(await title.evaluate(el => getComputedStyle(el, "::after").flexShrink), "0");
    const popover = page.locator("#phone-computer-menu");
    const menu = page.getByRole("menu", { name: "Choose computer" });
    const chooser = page.locator("#chooser");
    const button = (root, name) => root.getByRole("button", { name, exact: true });
    const computers = menu.getByRole("menuitemcheckbox");
    const selectedComputer = () => menu.getByRole("menuitemcheckbox", { checked: true }).innerText();
    const manage = () => menu.getByRole("menuitem", { name: "Manage Computers…" }).click();
    const focusedTitle = () => page.waitForFunction(() => document.activeElement.id === "computer");
    async function capture(scene, surface) {
      const box = await surface.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 568);
      const output = process.env.IPHONE_COMPUTER_MENU_EVIDENCE;
      if (output) await page.screenshot({ path: join(output, `${colorScheme}-${scene}.png`), animations: "disabled" });
    }

    await title.focus();
    await page.keyboard.press("Enter");
    await menu.waitFor();
    assert.equal(await chooser.isVisible(), false);
    assert.equal((await popover.boundingBox()).y, (await title.boundingBox()).y + 12);
    assert.deepEqual(await computers.allTextContents(),
      ["Demo Mac", `Studio (${named})`, `Studio (${alternate})`]);
    assert.equal(await selectedComputer(), "Demo Mac");
    for (const item of await menu.locator("[data-slot=item]").all()) {
      assert.ok((await item.boundingBox()).height >= 44);
    }
    await capture("quick-switch", popover);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await focusedTitle();
    await title.tap();
    await menu.getByRole("menuitemcheckbox", { name: "Demo Mac" }).tap();
    await menu.waitFor({ state: "hidden" });
    await focusedTitle();
    assert.deepEqual(endpointChanges, []);

    await title.click();
    await manage();
    await chooser.waitFor();
    assert.equal(await menu.isVisible(), false);
    assert.equal(await chooser.getByLabel("Tailnet hostname").isVisible(), false);
    assert.equal(await button(chooser, "Scan QR code").isVisible(), false);
    assert.equal(await chooser.locator("[data-host]").count(), 3);
    await capture("manage", chooser);
    await button(chooser, "Close").dispatchEvent("click"); // hidden on touch
    await focusedTitle();

    await title.click();
    await manage();
    await button(chooser, "Add computer").click();
    await chooser.getByRole("heading", { name: "Add computer" }).waitFor();
    assert.equal(await chooser.locator("[data-host]").first().isVisible(), false);
    const input = chooser.getByLabel("Tailnet hostname");
    const save = button(chooser, "Save computer");
    assert.equal(await save.isEnabled(), false);
    await capture("add", chooser);
    await button(chooser, "Scan QR code").tap();
    await chooser.getByText(/QR scanning is unavailable on this device/).waitFor();
    await input.fill("workshop.example:8765");
    assert.equal(await save.isEnabled(), true);
    await button(chooser, "Cancel").dispatchEvent("click"); // hidden on touch
    await focusedTitle();
    assert.deepEqual(endpointChanges, []);

    await title.click();
    const other = menu.getByRole("menuitemcheckbox", { name: `Studio (${alternate})` });
    const refused = page.waitForEvent("dialog").then(async dialog => {
      assert.match(dialog.message(), /fixture unavailable/);
      await dialog.dismiss();
    });
    await other.tap();
    await page.waitForFunction(() => document.querySelector("#phone-computer-menu").getAttribute("aria-busy") === "true");
    await other.tap();
    await manage();
    assert.equal(await chooser.isVisible(), false);
    assert.deepEqual(endpointChanges, [alternate]);
    refuseSwitch(Error("fixture unavailable"));
    await refused;
    assert.equal(await selectedComputer(), "Demo Mac");
    pendingRefusal = false;
    await other.tap();
    await page.waitForFunction(() => document.querySelector("#computer")?.textContent === "Studio");
    await title.click();
    assert.equal(await selectedComputer(), `Studio (${alternate})`);
    assert.deepEqual(endpointChanges, [alternate, alternate]);

    await manage();
    await button(chooser, "Add computer").click();
    const manualEndpoint = "workshop.example:8765";
    await input.fill(manualEndpoint);
    await save.tap();
    await page.waitForFunction(endpoint => document.querySelector("#computer")?.textContent === endpoint, manualEndpoint);
    assert.deepEqual(endpointChanges, [alternate, alternate, manualEndpoint]);

    const lastHost = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem("computers"));
      const extra = Array.from({ length: 9 }, (_, index) => `extra-${index}.example`);
      localStorage.setItem("computers", JSON.stringify([...saved, ...extra]));
      return extra.at(-1);
    });
    await page.reload();
    await title.click();
    await manage();
    const savedList = chooser.locator("#computers");
    assert.ok(await savedList.evaluate(el => el.scrollHeight > el.clientHeight));
    const lastRow = button(savedList, lastHost);
    await lastRow.focus();
    assert.ok(await savedList.evaluate(el => el.scrollTop > 0));
    assert.ok(await lastRow.evaluate(el => el === document.activeElement));
    const scrollBounds = await savedList.boundingBox();
    const rowBounds = await lastRow.boundingBox();
    const addBounds = await button(chooser, "Add computer").boundingBox();
    const closeBounds = { y: 0 }; // Close is hidden on touch; drag down closes the drawer.
    assert.ok(rowBounds.y >= scrollBounds.y && rowBounds.y + rowBounds.height <= scrollBounds.y + scrollBounds.height);
    assert.ok(addBounds.y + addBounds.height <= 568 && closeBounds.y >= 0);
    await capture("manage-scrolled", chooser);
    await page.keyboard.press("Escape");
    await focusedTitle();
  });
}
