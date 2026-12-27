import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Windows and Ubuntu against the Mac baseline (docs/platform-parity.md): links open in the
// system browser through open_external_url, and the inspector's Tags and Edit buttons act.
test("Windows opens terminal, inspector and update links in the browser; Tags and Edit work", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", viewport: { width: 1060, height: 800 } });
  await page.route("https://api.github.com/**", route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ tag_name: "mac-v99.0.0" }),
  }));
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    window.opens = [];
    window.open = () => { throw Error("links must open through the Tauri command"); };
    const osc = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "7", project: "Test", name: "Links", pr: "https://example.invalid/pull/7" }],
        views: { 7: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        args.bytes.onmessage(new TextEncoder().encode(["plain text", osc("https://example.invalid/web", "web target")].join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (method === "open_external_url") opens.push(args.url);
      if (method === "open_mac_terminal_url") throw Error("the Mac command is not registered here");
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working" }).click();

  // Ctrl-click a terminal link; a plain click does not open it.
  const row = page.locator(".xterm-rows > div").filter({ hasText: "web target" });
  await row.hover({ position: { x: 10, y: 5 }, force: true });
  await row.click({ position: { x: 10, y: 5 }, force: true });
  await row.click({ position: { x: 10, y: 5 }, modifiers: ["Control"], force: true });
  await page.waitForFunction(() => opens.length === 1);

  // The inspector's PR field is a link.
  await page.locator("#detach").click();
  await page.locator("#mac-inspector-fields button").filter({ hasText: "pull/7" }).click();
  await page.waitForFunction(() => opens.length === 2);

  // The row menu's Pull Request item opens it too.
  await page.locator('#sessions .row[data-session-id="7"]').click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Pull Request", exact: true }).click();
  await page.waitForFunction(() => opens.length === 3);

  // Tags and Edit open the session editor.
  await page.locator("#inspector-tags").click();
  await page.locator("#save-session-edit").waitFor();
  await page.locator("#cancel-session-edit").click();
  await page.locator("#inspector-edit").click();
  await page.locator("#save-session-edit").waitFor();
  await page.locator("#cancel-session-edit").click();

  // The update notice links to the Windows and Ubuntu release.
  const notice = page.locator("#mac-app-update");
  await notice.locator("summary").getByText("99.0.0").waitFor();
  await notice.locator("summary").click();
  await notice.getByRole("link", { name: "release page" }).click();
  await page.waitForFunction(() => opens.length === 4);
  assert.deepEqual(await page.evaluate(() => opens), [
    "https://example.invalid/web", "https://example.invalid/pull/7", "https://example.invalid/pull/7",
    "https://github.com/afitzgerald/moomux/releases/tag/desktop-v99.0.0",
  ]);
  assert.ok(!(await notice.innerText()).includes("brew"));
});
