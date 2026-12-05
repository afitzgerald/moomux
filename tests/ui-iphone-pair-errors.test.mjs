import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const [platform, userAgent] of phoneUserAgents) {
  async function phone(t, host = "", failure = "", answered = false, launchLink = "") {
    const page = await browser.newPage({
      userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    });
    t.after(() => page.close());
    await page.addInitScript(({ host, failure, answered, launchLink, android }) => {
      window.scans = [];
      if (android) {
        window.moomuxAndroidScanner = { postMessage(data) {
          scans.push(data);
          const reply = window.scanError ? { error: String(window.scanError) } : { text: window.scanResult };
          queueMicrotask(() => this.onmessage({ data: JSON.stringify(reply) }));
        } };
        window.moomuxAndroidLinks = { postMessage(data) {
          if (data === "subscribe" && launchLink) queueMicrotask(() => this.onmessage({ data: JSON.stringify([launchLink]) }));
        } };
      }
      if (host) {
        localStorage.setItem("host", host);
        localStorage.setItem(`computer-name:${host}`, "Workshop");
      }
      window.calls = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        calls.push({ command, action: args?.action?.method, host: args?.host ?? args?.request?.host,
          instance: args?.instance ?? args?.request?.instance, data: args?.data });
        if (command === "take_pairing_links") return launchLink ? [launchLink] : [];
        if (command === "scan_pairing_qr") {
          if (window.scanError) throw window.scanError;
          return window.scanResult;
        }
        if (command === "watch") {
          if (failure && !answered) throw failure;
          args.snapshots.onmessage({ sessions: [{ id: "0", name: "Trial" }], views: { 0: { state: "working" } } });
          if (failure) throw failure;
        }
        if (command === "attach") return new Promise(() => {});
      } } };
    }, { host, failure, answered, launchLink, android: platform === "Android" });
    await gotoStoredApp(page);
    return page;
  }
  // The iPhone asks the native scanner (a Tauri command); Android posts to MainActivity's bridge.
  const scanCount = page => page.evaluate(() =>
    calls.filter(c => c.command === "scan_pairing_qr").length + scans.length);

  // The iPhone opens the scanner by itself on first run. Android opens the camera only when "Scan QR code" is tapped.
  test(`${platform}: first run ${platform === "iPhone" ? "scans once" : "waits for a tap on Scan QR code"}, then manual Save connects directly to a usable endpoint`, async t => {
    const page = await phone(t);
    const firstScans = platform === "iPhone" ? 1 : 0;
    if (platform === "iPhone") await page.waitForFunction(() => calls.some(c => c.command === "scan_pairing_qr"));
    else await page.getByRole("button", { name: "Scan QR code" }).waitFor();
    await page.getByRole("button", { name: "Close", exact: true }).dispatchEvent("click"); // hidden on touch
    await page.locator("#computer").tap();
    await page.getByRole("button", { name: "Manage Computers…", exact: true }).tap();
    await page.getByRole("button", { name: "Add computer", exact: true }).tap();
    assert.equal(await scanCount(page), firstScans);
    const input = page.getByLabel("Tailnet hostname");
    const save = page.getByRole("button", { name: "Save computer" });
    for (const [address, valid] of [
      ["", false], ["example:0", false], ["example:65536", false], ["bad/host", false],
      ["[::bad:::1]:80", false], ["[::1]:65535", true], ["example:1", true],
    ]) {
      await input.fill(address);
      assert.equal(await save.isEnabled(), valid, address || "empty");
    }
    await save.tap();
    await page.getByRole("button", { name: "Trial: working" }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("host")), "example:1");
    assert.equal(await scanCount(page), 0, "restoring a saved computer after reload must not scan");
  });

  test(`${platform}: cold-start pairing link takes precedence over the first scan`, async t => {
    const page = await phone(t, "", "", false, "moomux://connect?host=localhost&name=Fixture");
    await page.getByRole("heading", { name: "Connect to Fixture?" }).waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).dispatchEvent("click"); // hidden on touch
    assert.ok(await page.getByLabel("Tailnet hostname").isEditable());
    assert.equal(await scanCount(page), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("computers")), null);
  });

  test(`${platform} scanner failures, false codes and repeated cancels preserve the attached terminal`, async t => {
    // Android names any code that is not a pairing link; the iPhone ignores it silently.
    const foreign = platform === "Android" ? "That isn't a moomux pairing link." : "";
    const host = "100.64.0.1";
    const page = await phone(t, host);
    // Close is hidden on touch (drag down closes the drawer); press it the way VoiceOver would.
    const tap = name => name === "Close"
      ? page.getByRole("button", { name, exact: true }).dispatchEvent("click")
      : page.getByRole("button", { name, exact: true }).tap();
    await tap("Trial: working");
    await page.waitForFunction(() => calls.some(c => c.command === "attach"));
    assert.equal(await scanCount(page), 0);
    const chooseComputer = async () => {
      await page.locator("#manage").tap();
      await page.locator("#pane-computer").tap();
    };
    await chooseComputer();
    const chooser = page.locator("#chooser");
    const scan = page.locator("#scan-qr");
    const prompt = page.locator("#pairing");
    const native = platform === "iPhone" && process.env.IPHONE_SCANNER_REPLIES
      ? JSON.parse(await readFile(process.env.IPHONE_SCANNER_REPLIES, "utf8")) : null;
    async function readScan(result, error = "") {
      await page.evaluate(([result, error]) => {
        window.scanResult = result;
        window.scanError = error;
      }, [result, error]);
      await scan.tap();
    }
    for (const [key, message] of [
      ["unsupported", "QR scanning is unavailable on this device. Enter the address manually."],
      ["denied", "Camera access is off. Allow camera access in Settings or enter the address manually."],
      ["restricted", "Camera access is restricted. Enter the address manually."],
      ["declined", "Camera access is off. Allow camera access in Settings or enter the address manually."],
    ]) {
      if (native) assert.deepEqual(native[key], { text: message, failed: true });
      await readScan(null, native ? native[key].text : message);
      assert.equal(await chooser.getByRole("alert").textContent(), message);
      assert.ok(await chooser.getByLabel("Tailnet hostname").isEditable());
      assert.ok(await scan.isEnabled());
      assert.ok(await prompt.isHidden());
      if (key === "restricted") {
        await tap("Close");
        await chooseComputer();
        assert.equal(await chooser.locator("#scan-error").textContent(), "");
      }
    }
    if (native) assert.deepEqual(native.cancelled, { failed: false });
    for (const result of [native?.cancelled.text ?? null, null, "https://example.org/", "moomux://elsewhere?host=localhost"]) {
      await readScan(result);
      assert.ok(await prompt.isHidden());
      assert.equal(await chooser.locator("#scan-error").textContent(), result ? foreign : "");
    }
    for (const [query, message] of [
      ["host=localhost&port=65536", "This isn't a moomux pairing link."],
      ["host=outside.example", "This link points outside your tailnet. Enter the address manually if you meant it."],
    ]) {
      await readScan(`moomux://connect?${query}`);
      assert.equal(await prompt.getByRole("heading").textContent(), message);
      assert.ok(await prompt.getByRole("button", { name: "Connect" }).isHidden());
      await tap("OK");
    }
    for (let i = 0; i < 2; i++) {
      await readScan("moomux://connect?host=localhost&name=Other");
      await tap("Cancel");
      assert.ok(await prompt.isHidden());
      assert.ok(await chooser.isVisible());
    }
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("computers"))), [host]);
    assert.equal(await page.evaluate(() => localStorage.getItem("host")), host);
    assert.equal(await page.evaluate(() => calls.filter(c => c.action === "Pair").length), 0);
    for (const address of [`${host}:45876`, "fixture.example"]) {
      await chooser.getByLabel("Tailnet hostname").fill(address);
      await tap("Save computer");
    }
    assert.equal(await page.evaluate(host => localStorage.getItem(`computer-name:${host}`), host), "Workshop");
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("computers"))), [host, "fixture.example"]);
    await tap("Close");
    await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea"));
    assert.deepEqual(await page.evaluate(() => calls.filter(c => c.command === "keys")), []);
    await page.locator(".xterm-helper-textarea").press("x");
    const events = await page.evaluate(() => calls.filter(c =>
      ["switch_computer", "watch", "attach", "detach", "keys"].includes(c.command)));
    assert.deepEqual(events.map(c => [c.command, c.host]), [
      ["switch_computer", host], ["watch", host], ["attach", host], ["keys", undefined],
    ]);
    assert.equal(events.at(-1).instance, events[2].instance);
    assert.deepEqual(events.at(-1).data, [120]);
  });

  test(`${platform} distinguishes an unread hangup from an unreachable computer`, async t => {
    const host = "100.64.0.1";
    const refused = "Workshop refused this phone. Sign in to Tailscale here with the same account as Workshop.";
    const unreachable = "Can't reach Workshop. Check that Tailscale is on, on this phone and on Workshop, and that it's awake.";
    for (const [error, expected, answered] of [
      ["status stream ended", refused], ["Connection reset by peer (os error 54)", refused],
      ["Connection refused (os error 61)", unreachable], ["deadline has elapsed", unreachable],
      ["failed to lookup address information: nodename nor servname provided, or not known", unreachable],
      ["Tailscale is not connected on this device", "Tailscale is off on this phone. Turn it on, then try Workshop again."],
      ["192.168.1.5 is not a Tailscale address; Moomux only connects through Tailscale",
        `Workshop (${host}) disconnected · 192.168.1.5 is not a Tailscale address; Moomux only connects through Tailscale`],
      ["invalid type: string, expected a sequence", `Workshop (${host}) disconnected · invalid type: string, expected a sequence`],
      ["status stream ended", `Workshop (${host}) disconnected · status stream ended`, true],
    ]) {
      const page = await phone(t, host, error, answered);
      await page.waitForFunction(() => calls.some(c => c.command === "watch"));
      assert.equal(await page.locator("#status").textContent(), expected, error);
      await page.close();
    }
  });
}
