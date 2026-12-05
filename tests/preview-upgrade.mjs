// node tests/preview-upgrade.mjs <old dist directory> <new dist directory>
// Uses preserved release assets, so it is separate from the working-tree UI suite.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [oldDir, newDir] = process.argv.slice(2);
assert.ok(oldDir && newDir, "Pass the old and new built dist directories");
const origin = "https://preview-upgrade.test";
const scratch = ".build/upgrade-check";
await mkdir(scratch, { recursive: true });
const run = await mkdtemp(join(scratch, "run-"));
console.log(`Disposable profiles: ${run}`);

async function assets(dir) {
  const files = new Map();
  for (const [name, contentType] of [["index.html", "text/html"], ["app.js", "text/javascript"], ["app.css", "text/css"], ["platform.js", "text/javascript"]]) {
    const body = await readFile(join(dir, name));
    console.log(`${createHash("sha256").update(body).digest("hex")}  ${join(dir, name)}`);
    files.set(`/${name}`, { body, contentType });
  }
  return files;
}
const old = await assets(oldDir);
const latest = await assets(newDir);
assert.ok(!old.get("/app.js").body.equals(latest.get("/app.js").body), "Expected distinct releases");
const { version } = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url)));

function bridge({ mac, version }) {
  window.moomuxDesktop = window.moomuxLocalSocket = mac;
  window.writes = [];
  // Work in an existing Preview profile; the What's New dialog has its own tests.
  if (location.hostname === "preview-upgrade.test" && !localStorage.getItem("WhatsNew.lastSeenVersion")) {
    localStorage.setItem("WhatsNew.lastSeenVersion", version);
  }
  window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
    switch (command) {
      case "watch":
        args.snapshots.onmessage({
          sessions: [{ id: "1", name: "Upgrade fixture", project: "Sample", agent: "claude" }],
          views: { 1: { state: "working" } },
        });
        return new Promise(() => {});
      case "switch_computer": window.connectedHost = args.host; return;
      case "scan_pairing_qr": return "moomux://connect?host=127.0.0.1&port=49001&name=Workshop";
      case "take_pairing_links": return [];
      case "attach": return new Promise(() => {});
      case "keys": window.writes.push(...args.data); return;
      case "session_action":
        if (args.action.method === "Config") return { cfg: { projects: { Sample: {} } } };
        if (args.action.method === "AgentOptions") return { agents: [] };
        throw Error(`Unexpected session action ${args.action.method}`);
    }
  } } };
}

async function launch(platform, files, exercise) {
  const mac = platform === "Macintosh";
  const context = await chromium.launchPersistentContext(join(run, platform), {
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" }),
    userAgent: platform, viewport: { width: mac ? 960 : 393, height: 760 },
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const asset = url.origin === origin && files.get(url.pathname);
      return asset ? route.fulfill({ ...asset, headers: { "Cache-Control": "no-store" } }) : route.abort();
    });
    await context.addInitScript(bridge, { mac, version });
    const page = await context.newPage();
    await page.goto(`${origin}/index.html`);
    await exercise(page);
  } finally { await context.close(); }
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function draft(page, expected, replacement) {
  await button(page, "New session").click();
  const prompt = page.locator("#create-sheet").getByRole("textbox", { name: "First prompt", exact: true });
  assert.equal(await prompt.inputValue(), expected);
  if (replacement !== undefined) await prompt.fill(replacement);
  await page.locator("#create-sheet [data-close]").click();
}
async function switchTo(page, label, host) {
  const options = button(page, "Workspace options");
  if (await options.isVisible() && !(await page.locator("#computer").isVisible())) await options.click();
  await page.locator("#computer").click();
  await button(page, label).click();
  await page.waitForFunction(expected => window.connectedHost === expected, host);
}
async function saveRemote(page) {
  await page.locator("#host").fill("local");
  await button(page, "Save computer").click();
}
const socketDraft = "Mac socket draft\nnot for the remote";
const tcpDraft = "Remote draft: café\nsecond line";
await launch("Macintosh", old, async page => {
  await draft(page, "", socketDraft);
  await page.locator("#computer").click();
  await saveRemote(page);
  await button(page, "local").click();
  await page.waitForFunction(() => window.connectedHost === "local");
  await draft(page, "", tcpDraft);
  await page.getByLabel("Archived Only").check();
  await page.getByRole("searchbox").fill("old filter");
});
await launch("Macintosh", latest, async page => {
  await page.waitForFunction(() => window.connectedHost === "local");
  assert.equal(await page.getByLabel("Archived Only").isChecked(), false);
  assert.equal(await page.getByRole("searchbox").inputValue(), "");
  await draft(page, tcpDraft);
  await switchTo(page, "Local computer", "");
  await draft(page, socketDraft);
});
console.log("PASS Mac: active TCP host, saved computer, distinct socket and TCP `local` drafts; list filters reset");

const workshop = "Workshop (127.0.0.1:49001)";
const snippet = "check upgrade ";
await launch("iPhone", old, async page => {
  await saveRemote(page);
  await button(page, "Scan QR code").click();
  await button(page, "Connect").click();
  await page.waitForFunction(() => window.connectedHost === "127.0.0.1:49001");
  await draft(page, "", tcpDraft);
  await button(page, "Upgrade fixture: working").click();
  await button(page, "Snippets").click();
  await button(page, "Edit Snippets…").click();
  await button(page, "Add Snippet").click();
  const row = page.locator(".snippet-rows > div").last();
  await row.getByRole("textbox").fill(snippet);
  await row.getByRole("button", { name: "Send Return" }).click();
  await row.getByRole("button", { name: "Move up" }).click();
  await button(page, "Done").click();
});
await launch("iPhone", latest, async page => {
  await page.waitForFunction(() => window.connectedHost === "127.0.0.1:49001");
  await page.locator("#computer").click();
  assert.deepEqual(await page.locator("#computers button[data-host]").allTextContents(), ["local", workshop]);
  assert.equal(await button(page, workshop).getAttribute("aria-current"), "true");
  await page.locator("#cancel").click();
  await draft(page, tcpDraft);
  await button(page, "Upgrade fixture: working").click();
  await button(page, "Snippets").click();
  const menu = page.getByRole("group", { name: "Snippets", exact: true });
  assert.deepEqual((await menu.getByRole("button").allTextContents()).slice(-3),
    ["check upgrade…", "continue", "Edit Snippets…"]);
  await button(page, "check upgrade…").click();
  await button(page, "Snippets").click();
  await button(page, "continue").click();
  await page.waitForFunction(() => window.writes.includes(13));
  assert.equal(await page.evaluate(() => new TextDecoder().decode(Uint8Array.from(window.writes))),
    `${snippet}continue\r`);
});
console.log("PASS iPhone: paired alias, saved order, selected host, prompt, custom snippet order/text and Return behavior");
