import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

// MainActivity's web message listener, stubbed: the page posts "scan" and the
// host answers once with {text}, {cancelled} or {error}.
async function android(t, { bridge = true, links = true, launchLinks = [] } = {}) {
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true,
  });
  t.after(() => page.close());
  await page.addInitScript(({ bridge, links, launchLinks }) => {
    window.scans = [];
    if (links) {
      window.moomuxAndroidLinks = {
        onmessage: null,
        postMessage(data) {
          if (data !== "subscribe") return;
          // MainActivity answers every subscribe with whatever the launch intent queued, even nothing.
          queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(launchLinks) }));
        },
        // Stands in for a link tapped while the app is already running.
        deliver(batch) { this.onmessage?.({ data: JSON.stringify(batch) }); },
      };
    }
    if (bridge) {
      window.moomuxAndroidScanner = {
        onmessage: null,
        postMessage(data) {
          scans.push(data);
          // The real bridge replies asynchronously, from the activity result.
          queueMicrotask(() => this.onmessage?.({ data: window.nextScanReply }));
        },
      };
    }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") args.snapshots.onmessage({ sessions: [], views: {} });
      if (command === "attach") return new Promise(() => {});
    } } };
    // First run opens the camera by itself, as on the iPhone; these tests cancel it.
    window.nextScanReply = JSON.stringify({ cancelled: true });
  }, { bridge, links, launchLinks });
  await gotoStoredApp(page);
  return page;
}

const reply = (page, answer) => page.evaluate(a => { window.nextScanReply = a; }, JSON.stringify(answer));

test("Android scans a pairing QR code into the same confirmation as the iPhone", async t => {
  const page = await android(t);
  const scan = page.getByRole("button", { name: "Scan QR code" });
  await scan.waitFor();
  await page.waitForFunction(() => scans.length === 1); // The first-run scan, cancelled.
  await reply(page, { text: "moomux://connect?host=localhost&name=Fixture" });
  await scan.tap();
  await page.getByRole("heading", { name: "Connect to Fixture?" }).waitFor();
  assert.deepEqual(await page.evaluate(() => scans), ["scan", "scan"]);
  await page.getByRole("button", { name: "Cancel", exact: true }).dispatchEvent("click");
  assert.equal(await page.evaluate(() => localStorage.getItem("computers")), null);
});

test("Android reports a refused camera, a foreign code and a cancel", async t => {
  const page = await android(t);
  const scan = page.getByRole("button", { name: "Scan QR code" });
  const error = page.locator("#scan-error");
  await scan.waitFor();
  await page.waitForFunction(() => scans.length === 1); // The first-run scan, cancelled.

  await reply(page, { error: "Camera access is off. Allow camera access in Settings, or enter the address manually." });
  await scan.tap();
  await error.getByText("Camera access is off", { exact: false }).waitFor();

  // A camera reads any code. A foreign one must never reach the pairing flow.
  await reply(page, { text: "https://example.invalid/" });
  await scan.tap();
  await error.getByText("This isn't a moomux pairing link.").waitFor();

  await reply(page, { cancelled: true });
  await scan.tap();
  await page.waitForFunction(() => document.getElementById("scan-error").textContent === "");
  assert.equal(await page.evaluate(() => scans.length), 4);
  assert.ok(await scan.isEnabled(), "the button must come back after every outcome");
  assert.equal(await page.evaluate(() => !!document.querySelector("dialog#pairing[open]")), false);
});

test("an Android WebView without the scanner bridge keeps the manual address form", async t => {
  const page = await android(t, { bridge: false });
  await page.getByLabel("Tailnet hostname").waitFor();
  assert.ok(await page.locator("#qr-scan").isHidden(), "no camera means no scan button");
});

test("a moomux:// link the app was launched with reaches the confirmation", async t => {
  const page = await android(t, { launchLinks: ["moomux://connect?host=100.64.0.1&name=Workshop"] });
  await page.getByRole("heading", { name: "Connect to Workshop?" }).waitFor();
  await page.getByRole("button", { name: "Connect", exact: true }).dispatchEvent("click");
  await page.waitForFunction(() => localStorage.getItem("host") === "100.64.0.1");
});

test("links tapped while running queue up behind one another", async t => {
  const page = await android(t);
  await page.getByRole("button", { name: "Scan QR code" }).waitFor();
  await page.evaluate(() => moomuxAndroidLinks.deliver([
    "moomux://connect?host=100.64.0.2&name=First",
    "moomux://connect?host=100.64.0.3&name=Second",
  ]));
  await page.getByRole("heading", { name: "Connect to First?" }).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).dispatchEvent("click");
  // The second waits its turn instead of racing the first off the screen.
  await page.getByRole("heading", { name: "Connect to Second?" }).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).dispatchEvent("click");
  assert.equal(await page.evaluate(() => localStorage.getItem("computers")), null);
});

test("a link outside the tailnet is refused, and a scan still works afterwards", async t => {
  const page = await android(t, { launchLinks: ["moomux://connect?host=example.invalid&name=Rogue"] });
  // The link is named but refused: no Connect button, so it cannot be saved.
  await page.getByRole("heading", { name: /points outside your tailnet/ }).waitFor();
  assert.ok(await page.locator("#pairing-connect").isHidden());
  await page.getByRole("button", { name: "OK", exact: true }).dispatchEvent("click");
  const scan = page.getByRole("button", { name: "Scan QR code" });
  await scan.waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("computers")), null);
  await reply(page, { text: "moomux://connect?host=100.64.0.9&name=Studio" });
  await scan.tap();
  await page.getByRole("heading", { name: "Connect to Studio?" }).waitFor();
});
