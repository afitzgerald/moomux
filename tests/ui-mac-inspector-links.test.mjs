import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { engine, gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

// A native check with no page: run it once, in the Chromium pass.
test("Mac native routing uses only injected handlers", {skip:process.platform !== "darwin" || engine !== "chromium"}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "moomux-routing-"));
  const binary = join(dir, "check");
  try {
    execFileSync("clang", ["-fobjc-arc", "-framework", "Foundation", "tests/mac_inspector_routing.m",
      "src-tauri/src/inspector_routing.m", "-o", binary]);
    execFileSync(binary);
  } finally {
    await unlink(binary).catch(e => { if (e.code !== "ENOENT") throw e; });
    await rmdir(dir);
  }
});

test("only explicit inspector web tags activate; opening can be retried after failure", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh"});
  await page.addInitScript(fixture => {
    window.moomuxDesktop = true;
    localStorage.setItem("mergeRightLinks", "false");
    localStorage.setItem("host", "fixture.invalid");
    window.opened = [];
    window.preferences = [];
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(value) { copied.push(value); } },
    });
    window.__TAURI__ = {core:{Channel:class {}, async invoke(method, args) {
      if (method === "watch") {
        window.tags = (ticket, pr) => {
          Object.assign(fixture.sessions[0], {ticket, pr});
          args.snapshots.onmessage(structuredClone(fixture));
        };
        args.snapshots.onmessage(fixture);
      }
      if (method === "watch" || method === "attach") return new Promise(() => {});
      if (method === "session_action") return fixture.git["0"][args.action.method];
      if (method === "open_inspector_tag") {
        opened.push(args.url);
        preferences.push(args.mergeRight);
        if (opened.length === 1) throw Error("Tag sheet unavailable");
      }
    }}};
  }, demoBrowserFixture({desktop:true}));
  // An ordinary origin: localStorage on file: URLs need not survive the reload below.
  await gotoStoredApp(page);
  const appUrl = page.url();
  await page.locator('#sessions .row[data-session-id="0"]').click();
  const links = page.locator("#mac-inspector-fields button");
  const opened = () => page.evaluate(() => window.opened);
  const pr = "https://code.example.invalid/demo/moomux/pull/17";
  const actions = page.locator("#mac-inspector-actions");
  const menu = page.getByRole("menu", { name: "Link actions" });
  const copy = menu.getByRole("menuitem", { name: "Copy Link", exact: true });

  await page.getByRole("button", { name: "Info", exact: true }).click();
  await links.filter({ hasText: pr }).waitFor();
  assert.ok(await actions.isHidden());
  assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
  assert.equal(await links.getAttribute("title"), "Open PR in Moomux");
  assert.equal(await links.getAttribute("aria-keyshortcuts"), "Shift+F10 ContextMenu");
  await links.press("Shift+F10");
  await copy.waitFor();
  if (process.env.MAC_INSPECTOR_CAPTURE_DIR) {
    await page.screenshot({ path: join(process.env.MAC_INSPECTOR_CAPTURE_DIR, "mac-inspector.png") });
  }
  await page.keyboard.press("Escape");
  assert.ok(await copy.isHidden());
  assert.ok(await links.evaluate(link => link === document.activeElement));

  await page.locator("#detach").click();
  await actions.waitFor();
  assert.equal(await actions.getByRole("button", { name: "Review" }).getAttribute("title"),
    "Open this worktree’s diff in a new tmux window (⌘G)");
  assert.deepEqual(await links.allTextContents(), [pr]);
  assert.deepEqual(await opened(), []);
  await links.click({ button: "right" });
  await copy.click();
  assert.deepEqual(await page.evaluate(() => copied), [pr]);
  assert.deepEqual(await opened(), []);
  assert.ok(await links.evaluate(link => link === document.activeElement));

  await links.click();
  await page.getByRole("alert").filter({hasText:"Tag sheet unavailable"}).waitFor();
  await page.locator("#mac-workspace-options").click();
  await page.locator("#settings").click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  const optIn = page.getByLabel("Open PRs in MergeRight");
  assert.equal(await optIn.isChecked(), false);
  assert.equal(await page.getByLabel("Open tickets in MergeRight").isChecked(), false);
  await optIn.check();
  await page.locator("#settings-sheet").getByRole("button", {name:"Done"}).click();
  await links.click();
  assert.equal(await page.locator("#pane-error").innerText(), "");
  const ticket = "http://127.0.0.1:8000/ticket/42?view=short#notes";
  await links.click({ button: "right" });
  await copy.waitFor();
  await page.evaluate(([ticket, pr]) => tags(ticket, pr), [ticket, pr]);
  await menu.waitFor({ state: "hidden" });
  const ticketLink = links.getByText(ticket, { exact: true });
  await ticketLink.press("ContextMenu");
  await copy.waitFor();
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => copied), [pr, ticket]);
  assert.ok(await ticketLink.evaluate(link => link === document.activeElement));
  await page.evaluate(ticket => tags(ticket, "17"), ticket);
  await links.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await opened(), [pr, pr, ticket]);
  assert.deepEqual(await page.evaluate(() => preferences), [false, false, false]);
  for (const value of ["DEMO-42", "javascript:alert(1)", "data:text/html,X", "file:///tmp/t",
    "asanadesktop:///app/1", "ssh://host", "//host/task", "https:///host", "https://user:pw@host/path", "http://a\\b"]) {
    await page.evaluate(v => tags(v,v), value);
    assert.equal(await links.count(), 0, value);
  }
  assert.deepEqual(await opened(), [pr, pr, ticket]);
  assert.equal(page.url(), appUrl);
  await page.reload();
  await page.locator("#mac-workspace-options").click();
  await page.locator("#settings").click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  // The saved choice can land a moment after the page under load; wait for it.
  assert.equal(await optIn.evaluate(el => new Promise(done => {
    const check = () => el.checked ? done(true) : setTimeout(check, 50);
    check();
    setTimeout(() => done(el.checked), 2000);
  })), true);
});
