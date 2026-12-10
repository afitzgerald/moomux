import assert from "node:assert/strict";
import test from "node:test";
import { appVersion, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { helpUrl, tagline } from "../ui/brand.mjs";

// A desktop app talks to the core on its own computer. A new user has not installed that core
// yet: the empty pane must say so and how to start it, where it used to show a socket error.
const desktops = [
  { name: "Mac", userAgent: "Macintosh", localSocket: true, place: "on this Mac" },
  { name: "Ubuntu", userAgent: "X11; Ubuntu; Linux x86_64", localSocket: true, place: "on this computer" },
  { name: "Windows with WSL", userAgent: "Windows NT 10.0", wslCore: true, place: "in WSL" },
];
for (const { name, userAgent, localSocket = false, wslCore = false, place } of desktops) {
  test(`${name}: a core that isn't running gets a welcome with setup steps, then a plain notice`, async t => {
    const browser = await launchBrowser({ firstLaunch: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 1100, height: 760 } });
    await page.addInitScript(({ localSocket, wslCore }) => {
      window.moomuxDesktop = true;
      window.moomuxLocalSocket = localSocket;
      window.moomuxWslCore = wslCore;
      window.opened = [];
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { copied.push(text); } } });
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "open_external_url") { opened.push(args.url); return; }
        if (command === "session_action") return { cfg: { projects: { Store: {} } } };
        if (command !== "watch") return;
        // The transport's own words for a missing socket.
        if (!window.coreUp) throw "No such file or directory (os error 2)";
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise((_, reject) => { window.stopCore = () => { window.coreUp = false; reject("status stream ended"); }; });
      } } };
    }, { localSocket, wslCore });
    await gotoStoredApp(page);

    const heading = page.locator("#heading");
    const panel = page.locator(".setup-panel");
    const status = page.locator("#status");
    await panel.waitFor();
    assert.equal(await heading.innerText(), "Welcome to Moomux");
    assert.ok(await panel.getByText(tagline, { exact: true }).isVisible());
    assert.match(await panel.innerText(), new RegExp(`the core isn't running ${place}\\.`));
    assert.equal(await status.innerText(), `The Moomux core isn't running ${place}.`);
    // The socket's error stays on screen for a bug report, but no longer stands alone.
    assert.equal(await panel.locator("#setup-detail").innerText(), "No such file or directory (os error 2)");
    assert.equal(await page.locator("#title").innerText(), "Moomux");

    const copy = panel.getByRole("button", { name: "Copy commands" });
    if (localSocket) {
      // Homebrew installs the core the same way on a Mac and on Ubuntu.
      await copy.click();
      await panel.getByRole("button", { name: "Copied" }).waitFor();
      const [commands] = await page.evaluate(() => copied);
      assert.equal(commands, await panel.locator("#setup-commands").innerText());
      assert.match(commands, /^brew install .*erickgnclvs\/moomux\/moomux\nbrew services start moomux\nbrew services start agent-usage$/);
    } else {
      // Windows needs WSL and a bridge first: the guide has those steps.
      assert.equal(await copy.count(), 0);
      assert.equal(await panel.locator("#setup-commands").count(), 0);
    }
    await panel.getByRole("link", { name: "Setup guide" }).click();
    assert.deepEqual(await page.evaluate(() => opened), [localSocket ? helpUrl : `${helpUrl}#windows`]);

    // A fresh install has no news: What's New stays shut (the Mac sheet would open two seconds in),
    // and the version is recorded so the next update shows only what changed.
    await page.waitForTimeout(2500);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("WhatsNew.lastSeenVersion")), appVersion);
    if (process.env.FIRST_RUN_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/${name.split(" ")[0].toLowerCase()}-welcome.png` });
    }

    // The app retries by itself: once the core answers, the panel gives way to the ordinary empty pane.
    await page.evaluate(() => { window.coreUp = true; });
    await panel.waitFor({ state: "detached" });
    assert.equal(await heading.innerText(), "No session selected");
    assert.match(await status.innerText(), /0 sessions/);

    // Someone who has used a core is not welcomed again when it stops.
    await page.evaluate(() => window.stopCore());
    await panel.waitFor();
    assert.equal(await heading.innerText(), "The Moomux core isn't running");
    assert.equal(await panel.getByText(tagline, { exact: true }).count(), 0);
    assert.equal(await status.innerText(), `The Moomux core isn't running ${place}.`);
  });
}

// The welcome also offers the demo, for someone who wants to look before installing a core.
test("Mac: the welcome's Try the demo shows sample sessions, and leaving it welcomes again", async t => {
  const browser = await launchBrowser({ firstLaunch: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 760 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      if (command === "take_pairing_links") return [];
      if (command === "watch") throw "No such file or directory (os error 2)";
    } } };
  });
  await gotoStoredApp(page);
  const panel = page.locator(".setup-panel");
  await panel.getByRole("button", { name: "Try the demo" }).click();
  // The sidebar's footer names the demo and holds the way out.
  const footer = page.locator("main > aside > footer");
  await footer.getByText("Demo · sample sessions").waitFor();
  await page.locator("#sessions").getByText("Fix checkout total rounding").first().waitFor();
  assert.equal(await panel.count(), 0);
  if (process.env.FIRST_RUN_CAPTURE_DIR) await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/mac-demo.png` });
  await footer.getByRole("button", { name: "Leave the demo" }).click();
  // The demo's fake core does not count as a core this install has reached.
  await panel.waitFor();
  assert.equal(await page.locator("#heading").innerText(), "Welcome to Moomux");
});

// The App Sandbox keeps the App Store build of the Mac app from a local core's socket. Like a phone,
// it starts with no computer: the chooser welcomes, and the list offers the way back to it.
test("Mac without a local core: the chooser welcomes and the list offers Add a computer", async t => {
  const browser = await launchBrowser({ firstLaunch: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 760 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxSandboxed = true;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      if (command === "take_pairing_links") return [];
    } } };
  });
  await gotoStoredApp(page);
  const chooser = page.locator("#chooser");
  await chooser.getByRole("heading", { name: "Welcome to Moomux" }).waitFor();
  assert.ok(await chooser.getByText(tagline).isVisible());
  if (process.env.FIRST_RUN_CAPTURE_DIR) await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/mac-sandbox-welcome.png` });
  await chooser.getByRole("button", { name: "Close" }).click();
  const state = page.locator("#list-state");
  assert.match(await state.innerText(), /^Connect a computer to see its sessions\./);
  assert.equal(await page.locator(".setup-panel").count(), 0);
  if (process.env.FIRST_RUN_CAPTURE_DIR) await page.screenshot({ path: `${process.env.FIRST_RUN_CAPTURE_DIR}/mac-sandbox-list.png` });
  await state.getByRole("button", { name: "Add a computer…" }).click();
  await chooser.getByRole("heading", { name: "Welcome to Moomux" }).waitFor();
});

// Another computer that cannot be reached keeps its own message: its core may be fine.
test("Mac: an unreachable remote computer does not get the setup panel", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 760 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    localStorage.setItem("host", "studio.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) {
      if (command === "take_pairing_links") return [];
      if (command === "watch") throw "connection refused";
    } } };
  });
  await gotoStoredApp(page);
  await page.locator("#status").getByText(/Can't reach studio\.example/).waitFor();
  assert.equal(await page.locator(".setup-panel").count(), 0);
  assert.equal(await page.locator("#heading").innerText(), "No session selected");
});
