import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Windows and Ubuntu against the Mac (docs/platform-parity.md): remote file drop upload, the
// Settings font list and the project folder picker (local core: Mac and Ubuntu only, so Windows is not run).
const platforms = [
  ["Mac", "Macintosh", true],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", false],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", true],
];
for (const [platform, userAgent, localCore] of platforms) test(`${platform} uploads a dropped file to a remote computer, lists fonts`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(localCore => {
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = localCore;
    localStorage.setItem("host", "remote.invalid");
    window.inputs = []; window.saves = []; window.invoked = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      invoked.push(command);
      if (command === "list_font_families") return ["Zed Mono", "Alpha Sans"];
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "a", name: "a", project: "Demo" }], views: { a: { state: "working" } } });
        return new Promise(() => {});
      }
      if (command === "attach") {
        args.bytes.onmessage(new TextEncoder().encode("\x1b[?2004hReady\r\n"));
        return new Promise(() => {});
      }
      if (command === "keys") inputs.push(args);
      if (args?.action?.method === "SaveFile") {
        saves.push({ name: args.action.args.name, host: args.host });
        return { path: `/remote/${args.action.args.name}` };
      }
      if (args?.action?.method === "Config") return { cfg: { projects: { Demo: {} } } };
      return [];
    } } };
  }, localCore);
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="a"]').click();
  await page.locator(".xterm-rows").getByText("Ready", { exact: true }).waitFor();

  // WebKitGTK sends Ubuntu's page no drop; its upload comes from Tauri's event (ui-desktop-parity.test.mjs).
  if (platform !== "Ubuntu") {
    await page.locator(".terminal-surface:not([inert])").evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["fixture"], "note.txt"));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    });
    await page.waitForFunction(() => inputs.length === 1);
    assert.deepEqual(await page.evaluate(() => saves), [{ name: "note.txt", host: "remote.invalid" }]);
    assert.equal(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(inputs[0].data))),
      "\x1b[200~/remote/note.txt \x1b[201~");
  }

  await page.locator("#mac-workspace-options").click();
  await page.getByRole("button", { name: "Settings…", exact: true }).click();
  const font = page.locator("#list-font-family");
  await font.locator("option", { hasText: "Zed Mono" }).waitFor({ state: "attached" });
  assert.deepEqual(await font.locator("option").allTextContents(), ["System", "Alpha Sans", "Zed Mono"]);

  // WebView2 is Chromium: a select opens the glass popover, not Chromium's square popup.
  // (The Mac and Ubuntu run WebKit, which has no base-select and keeps its native menu.)
  if (platform === "Windows") {
    await page.locator("button[aria-controls=settings-appearance-pane]").click();
    const theme = page.locator("#app-appearance");
    await theme.click();
    assert.ok(await theme.evaluate(s => s.matches(":open") && getComputedStyle(s).appearance === "base-select"));
    assert.equal(await theme.evaluate(s => getComputedStyle(s, "::picker(select)").borderTopLeftRadius), "10px");
    await theme.locator("option", { hasText: "Dark" }).click();
    assert.equal(await theme.inputValue(), "dark");
  }
});

for (const [platform, userAgent, localCore] of platforms.filter(p => p[2])) test(`${platform} offers Choose… for a project on the local core`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(localCore => {
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = localCore;
    localStorage.setItem("host", "");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") { args.snapshots.onmessage({ sessions: [{ id: "a", name: "a", project: "Demo" }], views: { a: { state: "parked" } } }); return new Promise(() => {}); }
      if (command === "choose_project_folder") return "/picked/repo";
      if (args?.action?.method === "Config") return { cfg: { projects: { Demo: {} } } };
      return [];
    } } };
  }, localCore);
  await page.goto(appUrl);
  await page.locator("#mac-workspace-options").click();
  await page.getByRole("button", { name: "Settings…", exact: true }).click();
  await page.getByRole("button", { name: "Add project…" }).click();
  const choose = page.getByRole("button", { name: "Choose…", exact: true });
  await choose.click();
  await page.waitForFunction(() => document.querySelector("#project-form [name=repo], #project-form input")?.value === "/picked/repo");
});
