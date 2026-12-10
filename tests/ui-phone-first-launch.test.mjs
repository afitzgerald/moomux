import assert from "node:assert/strict";
import test from "node:test";
import { appVersion, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { tagline } from "../ui/brand.mjs";

async function open(t, platform, userAgent, options) {
  const browser = await launchBrowser(options);
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  await page.addInitScript(android => {
    window.scans = 0;
    if (android) {
      window.moomuxAndroidScanner = { postMessage() {
        scans++;
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ cancelled: true }) }));
      } };
      window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage({ data: "[]" })); } };
    }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      if (command === "take_pairing_links") return [];
      if (command === "scan_pairing_qr") { scans++; return null; }
    } } };
  }, platform === "Android");
  await gotoStoredApp(page);
  return page;
}

for (const [platform, userAgent] of phoneUserAgents) {
  // A new user has no computer and no news to read. The first screen says what Moomux is and
  // where a pairing code comes from; closing it leaves a way back, not an endless spinner.
  test(`${platform} first launch welcomes the user in the chooser, with no What's New`, async t => {
    const page = await open(t, platform, userAgent, { firstLaunch: true });
    const chooser = page.locator("#chooser");
    await page.waitForFunction(() => document.getElementById("chooser").open);
    assert.equal(await page.locator("#phone-notes").evaluate(el => el.open), false);
    assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), appVersion);
    assert.equal(await chooser.getByRole("heading", { level: 2 }).innerText(), "Welcome to Moomux");
    assert.ok((await chooser.locator("#chooser-welcome").innerText()).startsWith(tagline));
    const help = chooser.locator("#pairing-help");
    assert.match(await help.innerText(), /Settings > General > Pair phone….*moomux pair/s);
    assert.equal(await chooser.getByRole("button", { name: "Scan QR code" }).getAttribute("aria-describedby"), "pairing-help");
    // The first-run scan still starts by itself, once.
    await page.waitForFunction(() => scans === 1);
    if (process.env.FIRST_RUN_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/${platform.toLowerCase()}-welcome.png` });
    }

    await chooser.evaluate(el => el.close());
    const state = page.locator("#list-state");
    await state.getByText("Connect a computer to see its sessions.").waitFor();
    assert.ok(await page.locator("#phone-connection").isHidden(), "no spinner while there is nothing to connect to");
    if (process.env.FIRST_RUN_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/${platform.toLowerCase()}-no-computer.png` });
    }
    await state.getByRole("button", { name: "Add a computer…" }).tap();
    await page.waitForFunction(() => document.getElementById("chooser").open);
    assert.equal(await page.evaluate(() => scans), 1, "reopening the chooser does not start the camera");
  });

  // After an update What's New is up first. The chooser, and the first-run QR scan with it,
  // must follow once it closes (both were skipped while the notes sheet was up).
  test(`${platform} after an update, the chooser and the scanner open once What's New closes`, async t => {
    const page = await open(t, platform, userAgent, { updated: true });
    const notes = page.locator("#phone-notes");
    await notes.waitFor({ state: "visible" });
    assert.equal(await page.locator("#chooser").evaluate(el => el.open), false);
    assert.equal(await page.evaluate(() => scans), 0, "no camera behind What's New");
    await notes.evaluate(el => el.close());
    await page.waitForFunction(() => document.getElementById("chooser").open);
    await page.waitForFunction(() => scans === 1);
  });
}
