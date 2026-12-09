import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} saved computer names, rescans and confirmed forgets follow the endpoint`, { timeout: 90000 }, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    });
    const calls = [];
    let refreshHosts;
    await page.exposeFunction("refreshFixture", hosts => { refreshHosts = hosts; });
    let failSwitch = false;
    let blockSwitch;
    await page.exposeFunction("switchFixture", (host, restoring) => {
      calls.push(["switch", host, restoring]);
      if (failSwitch) throw Error("Busy");
      return blockSwitch?.();
    });
    await page.exposeFunction("watchFixture", host => calls.push(["watch", host]));
    await page.addInitScript(android => {
      window.moomuxPhoneRefresh = true;
      window.sweeps = [];
      // Android has no scan_pairing_qr command: MainActivity answers the page's "scan" message instead.
      if (android) window.moomuxAndroidScanner = { postMessage() {
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ text: window.scanResult }) }));
      } };
      // Android sweeps through MainActivity's bridge, not a Tauri command.
      if (android) window.moomuxAndroidTerminalPreview = { postMessage(data) {
        const { id, sweep } = JSON.parse(data);
        if (sweep) sweeps.push(sweep);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      } };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "sweep_phone_browsers") sweeps.push(args);
        if (command === "sync_phone_refresh_hosts") await refreshFixture(args.hosts);
        if (command === "switch_computer") await switchFixture(args.host, Boolean(args.restoring));
        if (command === "watch") {
          await watchFixture(args.host);
          args.snapshots.onmessage({ sessions: [], views: {} });
        }
        if (command === "take_pairing_links") return [];
        if (command === "scan_pairing_qr") return window.scanResult;
      } } };
    }, platform === "Android");
    await gotoStoredApp(page);
    const chooser = page.locator("#chooser");
    const button = (name, root = chooser) => root.getByRole("button", { name, exact: true });
    const open = async () => {
      await page.locator("#computer").tap();
      await page.getByRole("menuitem", { name: "Manage Computers…", exact: true }).tap();
    };
    const add = () => button("Add computer").tap();
    const rows = chooser.locator("[data-host]");
    const status = name => page.locator("#status").getByText(`${name} · 0 sessions`, { exact: true }).waitFor();
    const host = "100.64.0.1";
    const first = `Studio (${host})`;
    const second = `Studio (${host}:8765)`;
    async function scan(port, name) {
      await page.evaluate(raw => { window.scanResult = raw; }, `moomux://connect?host=${host}&port=${port}&name=${name}`);
      await button("Scan QR code").tap();
      await button("Connect", page.locator("#pairing")).tap();
    }
    async function rename(label, value, placeholder) {
      await button(`Rename ${label}`).tap();
      const dialog = page.getByRole("dialog", { name: "Rename", exact: true });
      assert.equal(await dialog.getByRole("textbox").getAttribute("placeholder"), placeholder);
      await dialog.getByRole("textbox").fill(value);
      await button("Save", dialog).tap();
    }
    async function forget(label, action = "Forget") {
      const trigger = button(`Forget ${label}`);
      await trigger.tap();
      const confirmation = chooser.getByRole("dialog", { name: `Forget ${label}?`, exact: true });
      const cancel = button("Cancel", confirmation);
      await cancel.waitFor();
      await page.waitForFunction(() => document.activeElement.hasAttribute("data-pilot-confirm-cancel"));
      assert.equal(await confirmation.locator("[data-pilot-confirm-accept]").getAttribute("data-pilot-confirm-accept"), "destructive");
      assert.equal(await page.locator("#computer-action").isVisible(), false);
      await button(action, confirmation).tap();
      if (action === "Cancel") assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    }

    await scan(45876, "Studio");
    await status(first);
    await open();
    await add();
    await scan(8765, "Studio");
    await status(second);
    await open();
    assert.deepEqual(await rows.allTextContents(), [first, second], "a shared code name must not merge distinct ports");
    await rename(first, " Work ", "Studio");
    const nick = `Work (${host})`;
    await add();
    await scan(45876, "Updated");
    await status(nick);
    await open();
    assert.deepEqual(await rows.allTextContents(), [nick, second]);
    await rename(nick, "   ", "Updated");
    const updated = `Updated (${host})`;
    assert.deepEqual(await rows.allTextContents(), [updated, second]);
    await add();
    await chooser.getByLabel("Tailnet hostname").fill("third.example");
    failSwitch = true;
    page.once("dialog", dialog => dialog.accept());
    await button("Save computer").tap();
    await page.waitForFunction(() => !document.getElementById("cancel").disabled);
    assert.deepEqual(calls.at(-1), ["switch", "third.example", false]);
    await button("Cancel").dispatchEvent("click"); // hidden on touch
    await open();
    assert.equal(await chooser.locator("[aria-current=true]").textContent(), updated);
    assert.deepEqual(await rows.allTextContents(), [updated, second, "third.example"]);
    failSwitch = false;
    await button("third.example").tap();
    await status("third.example");
    await open();
    await forget(second, "Cancel");
    assert.deepEqual(await rows.allTextContents(), [updated, second, "third.example"]);
    assert.deepEqual(refreshHosts, [host, `${host}:8765`, "third.example"]);

    failSwitch = true;
    page.once("dialog", dialog => dialog.accept());
    await forget("third.example");
    await button("third.example").waitFor();
    await page.waitForFunction(() => !document.getElementById("cancel").disabled);
    assert.equal(await chooser.locator("[aria-current=true]").textContent(), "third.example");
    failSwitch = false;

    // Once native has acknowledged the handoff, a failed persistence write must
    // restore the old native endpoint and Watch without forgetting that computer.
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === "computers") {
          Storage.prototype.setItem = setItem;
          throw new DOMException("Fixture storage failure", "QuotaExceededError");
        }
        return setItem.call(this, key, value);
      };
    });
    const beforeRollback = calls.length;
    page.once("dialog", dialog => dialog.accept());
    await forget("third.example");
    await page.waitForFunction(() => !document.getElementById("cancel").disabled);
    assert.deepEqual(calls.slice(beforeRollback), [
      ["switch", host, false], ["switch", "third.example", false], ["watch", "third.example"],
    ]);
    assert.equal(await page.evaluate(() => localStorage.getItem("host")), "third.example");
    assert.deepEqual(refreshHosts, [host, `${host}:8765`, "third.example"]);
    assert.deepEqual(await rows.allTextContents(), [updated, second, "third.example"]);

    let signalSwitchStarted;
    const switchStarted = new Promise(resolve => { signalSwitchStarted = resolve; });
    blockSwitch = () => new Promise(resolve => { signalSwitchStarted(resolve); });
    await forget("third.example");
    const finishSwitch = await switchStarted;
    blockSwitch = undefined;
    assert.equal(await button("Forget third.example").isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.computers)), [host, `${host}:8765`, "third.example"]);
    await page.keyboard.press("Escape");
    assert.equal(await chooser.isVisible(), true);
    finishSwitch();
    await status(updated);
    await open();
    assert.deepEqual(await rows.allTextContents(), [updated, second]);
    const before = calls.length;
    await forget(second);
    assert.deepEqual(await rows.allTextContents(), [updated]);
    assert.equal(await button(updated).evaluate(el => el === document.activeElement), true);
    assert.equal(calls.length, before, "forgetting an inactive computer must not reconnect");
    // Its in-app browser data goes too: no session of a forgotten computer is live.
    assert.deepEqual(await page.evaluate(h => sweeps.filter(s => s.host === h), `${host}:8765`), [{ host: `${host}:8765`, sessions: [] }]);
    await forget(updated);
    await page.getByText("Choose a computer to connect.", { exact: true }).waitFor();
    await chooser.waitFor();
    assert.deepEqual(await rows.allTextContents(), []);
    assert.deepEqual(refreshHosts, []);
    assert.deepEqual(calls.slice(before), [["switch", "", false]], "disconnect without starting a watch");
    await scan(45876, "Fresh");
    await status(`Fresh (${host})`);
  });
}
