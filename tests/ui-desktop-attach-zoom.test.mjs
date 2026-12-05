import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

// Switching sessions keeps the earlier pane in the DOM, inert.
const rows = ".terminal-surface:not([inert]) .xterm-rows";
const agents = {
  Mac: "Macintosh",
  Windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  Ubuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)",
};

// Mac, Windows and Ubuntu share one UI: the row menu attaches files through the
// drop's upload, and the terminal text size survives a new pane and a reload.
for (const [name, userAgent] of Object.entries(agents)) {
  test(`${name}: Attach Files in the row menu uploads, and the text size is remembered`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      window.moomuxDesktop = true;
      localStorage.setItem("host", "fixture.invalid");
      window.saves = []; window.inputs = [];
      if (/Macintosh/.test(navigator.userAgent)) {
        // Stand in for the native View menu, which owns the zoom keys on the Mac.
        window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
      }
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          args.snapshots.onmessage({ sessions: ["a", "b"].map(id => ({ id, name: id, project: "Demo" })),
            views: { a: { state: "working" }, b: { state: "working" } } });
          return new Promise(() => {});
        }
        if (cmd === "attach") {
          args.bytes.onmessage(new TextEncoder().encode("Fixture pane").buffer);
          return new Promise(() => {});
        }
        if (cmd === "keys") inputs.push(args);
        if (args?.action?.method === "SaveFile") {
          saves.push(args.action.args.name);
          return { path: `/remote/${args.action.args.name}` };
        }
        if (args?.action?.method === "Config") return { cfg: { projects: { Demo: {} } } };
      } } };
    });
    await gotoStoredApp(page);
    const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
    const open = async () => {
      await row("a").dblclick();
      await page.locator(rows).getByText("Fixture pane").waitFor();
    };
    const size = () => page.locator(rows).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const zoom = async (command, key) => {
      await page.locator(".terminal-surface:not([inert]) .xterm-helper-textarea").focus();
      if (userAgent === "Macintosh") {
        // The first call refreshes the published state, as menu validation does.
        await page.evaluate(command => {
          if (!moomuxSessionCommand(command, menu?.revision, "")) moomuxSessionCommand(command, menu?.revision, "");
        }, command);
      } else await page.keyboard.press(`Control+${key}`);
    };
    await open();

    // Attach Files… sits beside Detach in the row menu and uploads like a drop.
    await row("a").click({ button: "right" });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menu").getByRole("menuitem", { name: "Attach Files…", exact: true }).click();
    await (await chooser).setFiles([{ name: "two words.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]);
    await page.waitForFunction(() => inputs.length === 1);
    assert.deepEqual(await page.evaluate(() => saves), ["two words.txt"]);
    assert.equal(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(inputs[0].data))),
      "'/remote/two words.txt' ");

    // Zooming saves the size; a reload and a new pane keep it; zero resets it.
    const start = await size();
    await zoom("zoom-in", "=");
    await page.waitForFunction(start => parseFloat(getComputedStyle(document.querySelector(".terminal-surface:not([inert]) .xterm-rows")).fontSize) > start, start);
    await zoom("zoom-in", "=");
    const zoomed = await size();
    assert.ok(zoomed > start + 1);
    await page.reload();
    await open();
    assert.equal(await size(), zoomed, "a reload keeps the size");
    await row("b").dblclick();
    await page.locator(rows).getByText("Fixture pane").waitFor();
    assert.equal(await size(), zoomed, "a new pane keeps the size");
    await zoom("zoom-reset", "0");
    await page.waitForFunction(start => parseFloat(getComputedStyle(document.querySelector(".terminal-surface:not([inert]) .xterm-rows")).fontSize) === start, start);
    await page.reload();
    await open();
    assert.equal(await size(), start, "reset is remembered as the default");
  });
}
