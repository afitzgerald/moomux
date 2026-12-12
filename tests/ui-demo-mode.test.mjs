import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { androidUserAgent, dismissRefusal, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

const refusal = "This is the demo. Connect a computer to start real sessions.";
const phone = { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true };

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

// The real bridge logs every command to sessionStorage, so the log survives the demo's reloads,
// with whether the demo was on when the command reached it.
async function install(page, { desktop = false, localSocket = false, wslCore = false, saved = false } = {}) {
  await page.addInitScript(({ desktop, localSocket, wslCore, saved }) => {
    window.moomuxDesktop = desktop;
    window.moomuxLocalSocket = localSocket;
    window.moomuxWslCore = wslCore;
    if (saved && !sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("computers", JSON.stringify(["studio.example"]));
      localStorage.setItem("host", "studio.example");
      localStorage.setItem("computer-nickname:studio.example", "Studio");
    }
    const log = entry => sessionStorage.setItem("bridgeCalls",
      JSON.stringify([...JSON.parse(sessionStorage.getItem("bridgeCalls") || "[]"), entry]));
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      log([command, localStorage.getItem("demo") === "1"]);
      if (command === "take_pairing_links") return [];
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "r1", name: "Real work", project: "mine" }], views: { r1: { state: "working" } } });
        return new Promise(() => {});
      }
    } } };
  }, { desktop, localSocket, wslCore, saved });
}

const press = (locator, touch) => touch ? locator.tap() : locator.click();
async function openChooser(page, { desktop, touch }) {
  const chooser = page.locator("#chooser");
  if (await chooser.isVisible()) return chooser;
  if (desktop) await page.locator("#mac-workspace-options").click();
  await press(page.locator("#computer"), touch);
  if (touch) await page.getByRole("menuitem", { name: "Manage Computers…" }).tap();
  await chooser.waitFor();
  return chooser;
}
const statusText = page => page.locator("#status").evaluate(el => el.textContent);
const waitForStatus = (page, text) => page.waitForFunction(text => document.querySelector("#status")?.textContent === text, text);

const platforms = [
  { name: "Mac", options: { userAgent: "Macintosh" }, bridge: { desktop: true, localSocket: true } },
  { name: "iPhone", options: { userAgent: "iPhone", ...phone }, touch: true, bridge: {} },
  { name: "Android", options: { userAgent: androidUserAgent, ...phone }, touch: true, bridge: {} },
];

for (const { name, options, touch = false, bridge } of platforms) {
  test(`${name} demo: enter, sample sessions, terminal, refusal, leave`, { timeout: 90000 }, async t => {
    const page = await browser.newPage(options);
    t.after(() => page.close());
    await install(page, { ...bridge, saved: true });
    await gotoStoredApp(page);
    const desktop = !!bridge.desktop;
    const before = await page.evaluate(() => ({ computers: localStorage.getItem("computers"), host: localStorage.getItem("host"),
      nickname: localStorage.getItem("computer-nickname:studio.example") }));
    await waitForStatus(page, "Studio (studio.example) · 1 sessions");

    let chooser = await openChooser(page, { desktop, touch });
    assert.equal(await chooser.locator("#leave-demo").count(), 0);
    await press(chooser.getByRole("button", { name: "Try the demo" }), touch);
    await waitForStatus(page, "Demo · sample sessions");
    if (touch) assert.equal(await page.locator("#phone-computer-title").textContent(), "Demo");
    const list = page.locator("#sessions");
    for (const text of ["shop-web", "billing-api", "Fix checkout total rounding", "Retry failed webhooks", "Invoice PDF footer"]) {
      await list.getByText(text).first().waitFor();
    }
    assert.equal(await list.getByText("Real work").count(), 0);

    // A finished session opens its terminal on the canned screen and echoes what is typed.
    await press(page.getByRole("button", { name: /^Faster search suggestions/ }), touch);
    const rows = page.locator(".xterm-rows");
    await rows.getByText("Search suggestions feel slow", { exact: false }).waitFor();
    await page.locator(".xterm-helper-textarea").focus();
    await page.keyboard.type("hi");
    await rows.getByText("> hi", { exact: false }).waitFor();
    if (touch) await page.locator("#back").tap();

    // A parked session needs tmux started: a write, so the demo refuses it.
    await press(page.getByRole("button", { name: /^Upgrade the image client/ }), touch);
    if (!await page.getByRole("alertdialog").isVisible()) await press(page.locator("#attach"), touch);
    await dismissRefusal(page, refusal);
    if (touch && await page.locator("#back").isVisible()) await page.locator("#back").tap();

    chooser = await openChooser(page, { desktop, touch });
    assert.equal(await chooser.locator("#try-demo").count(), 0);
    await press(chooser.getByRole("button", { name: "Leave the demo" }), touch);
    await waitForStatus(page, "Studio (studio.example) · 1 sessions");
    await list.getByText("Real work").first().waitFor();

    const calls = await page.evaluate(() => JSON.parse(sessionStorage.getItem("bridgeCalls")));
    const reached = calls.filter(([command, demo]) => demo && ["watch", "switch_computer", "session_action", "attach", "keys"].includes(command));
    assert.deepEqual(reached, [], "the demo reached the real bridge");
    assert.ok(calls.some(([command, demo]) => command === "watch" && !demo), "the real computer reconnected");
    assert.deepEqual(await page.evaluate(() => ({ computers: localStorage.getItem("computers"), host: localStorage.getItem("host"),
      nickname: localStorage.getItem("computer-nickname:studio.example"), demo: localStorage.getItem("demo") })), { ...before, demo: null });
    assert.equal(await statusText(page), "Studio (studio.example) · 1 sessions");
  });
}

for (const { name, options, touch = false, bridge } of platforms) {
  test(`${name} demo: choosing a saved computer leaves the demo`, { timeout: 60000 }, async t => {
    const page = await browser.newPage(options);
    t.after(() => page.close());
    await install(page, { ...bridge, saved: true });
    await page.addInitScript(() => { if (!sessionStorage.getItem("entered")) localStorage.setItem("demo", "1"); });
    await gotoStoredApp(page);
    await waitForStatus(page, "Demo · sample sessions");
    await page.evaluate(() => sessionStorage.setItem("entered", "1"));
    const chooser = await openChooser(page, { desktop: !!bridge.desktop, touch });
    await press(chooser.locator("[data-host='studio.example']"), touch);
    await waitForStatus(page, "Studio (studio.example) · 1 sessions");
    assert.equal(await page.evaluate(() => localStorage.getItem("demo")), null);
    const calls = await page.evaluate(() => JSON.parse(sessionStorage.getItem("bridgeCalls")));
    assert.deepEqual(calls.filter(([command, demo]) => demo && ["watch", "switch_computer"].includes(command)), []);
  });
}

// Windows and Ubuntu follow the Mac through the shared chooser.
const chooserPlatforms = [
  { name: "Windows", options: { userAgent: "Windows" }, bridge: { desktop: true } },
  { name: "Windows with WSL", options: { userAgent: "Windows" }, bridge: { desktop: true, wslCore: true } },
  { name: "Ubuntu", options: { userAgent: "Linux x86_64" }, bridge: { desktop: true, localSocket: true } },
  { name: "Mac", options: { userAgent: "Macintosh" }, bridge: { desktop: true, localSocket: true } },
  { name: "iPhone", options: { userAgent: "iPhone", ...phone }, touch: true, bridge: {} },
  { name: "Android", options: { userAgent: androidUserAgent, ...phone }, touch: true, bridge: {} },
];

for (const { name, options, touch = false, bridge } of chooserPlatforms.filter(p => p.name !== "Windows with WSL")) {
  test(`${name} demo: explore Chat history, review, image zoom and delivery`, async t => {
    const page = await browser.newPage(options);
    t.after(() => page.close());
    await install(page, bridge);
    await page.addInitScript(() => localStorage.setItem("demo", "1"));
    await gotoStoredApp(page);
    await press(page.getByRole("button", { name: /^Explore Chat features/ }), touch);
    await press(page.locator("#view-toggle"), touch);
    const chat = page.locator("#chat");
    const image = chat.getByRole("img", { name: "sample.png" });
    await image.waitFor();
    const screenshots = process.env.MOOMUX_DEMO_SCREENSHOTS;
    if (screenshots && name === "Mac") {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${screenshots}/demo-${process.env.MOOMUX_TEST_ENGINE || "chromium"}-${colorScheme}.png` });
      }
    }
    await press(image, touch);
    const viewer = page.getByRole("dialog", { name: "sample.png" });
    await press(viewer.getByRole("button", { name: "Zoom in" }), touch);
    assert.equal(await viewer.getByRole("button", { name: "Reset image zoom" }).textContent(), "125%");
    await press(viewer.getByRole("button", { name: "Back to chat" }), touch);

    await press(chat.getByRole("button", { name: "Load earlier messages" }), touch);
    await chat.getByText("Can we display every checkout total with two decimal places?").waitFor();
    await press(chat.getByText("Work log", { exact: true }).first(), touch);
    await press(chat.getByRole("button", { name: "Review lines" }), touch);
    await chat.getByRole("button", { name: /Added line 1/ }).waitFor();

    const message = chat.getByRole("textbox", { name: "Message" });
    await press(chat.getByRole("button", { name: "Quote", exact: true }).last(), touch);
    assert.match(await message.inputValue(), /sample image to open and zoom/);
    await chat.locator('input[type="file"]').setInputFiles(fileURLToPath(new URL("../Resources/PeekabooPlate.png", import.meta.url)));
    const markup = chat.getByRole("button", { name: /^Mark up / });
    await press(markup, touch);
    const editor = page.getByRole("dialog", { name: "Mark up screenshot" });
    await editor.waitFor();
    await press(editor.getByRole("button", { name: "Cancel" }), touch);
    await message.fill("Show me the updated total.");
    await press(chat.getByRole("button", { name: "Send", exact: true }), touch);
    await chat.getByText("This demo received your message.", { exact: false }).waitFor();

    if (touch) await page.locator("#back").tap();
    await press(page.getByRole("button", { name: /^Invoice PDF footer/ }), touch);
    await press(page.locator("#view-toggle"), touch);
    await press(chat.getByRole("button", { name: "1. VAT number" }), touch);
    await chat.getByText("I’ll use the", { exact: false }).waitFor();
    if (touch) await page.locator("#back").tap();
    await press(page.getByRole("button", { name: /^Faster search suggestions/ }), touch);
    await press(page.getByRole("button", { name: "Codex chat", exact: true }), touch);
    await page.getByRole("log", { name: "Messages" }).getByText("Search suggestions feel slow", { exact: false }).waitFor();
    const calls = await page.evaluate(() => JSON.parse(sessionStorage.getItem("bridgeCalls") || "[]"));
    assert.deepEqual(calls.filter(([command, demo]) => demo && ["conversation", "session_action"].includes(command)), []);
  });
}

for (const { name, options, touch = false, bridge } of chooserPlatforms) {
  test(`${name} chooser offers the demo, then a way out`, { timeout: 60000 }, async t => {
    const page = await browser.newPage(options);
    t.after(() => page.close());
    await install(page, bridge);
    await gotoStoredApp(page);
    const desktop = !!bridge.desktop;
    let chooser = await openChooser(page, { desktop, touch });
    await press(chooser.getByRole("button", { name: "Try the demo" }), touch);
    await waitForStatus(page, "Demo · sample sessions");
    chooser = await openChooser(page, { desktop, touch });
    assert.equal(await chooser.getByRole("button", { name: "Leave the demo" }).isVisible(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("computers")), null);
  });
}
