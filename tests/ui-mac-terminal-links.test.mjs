import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

for (const remote of [true, false]) test(`Mac terminal Command-click on ${remote ? "remote" : "local"} fixture`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1060, height: 800 } });
  await page.addInitScript(remote => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    if (remote) localStorage.setItem("host", "fixture.invalid");
    window.reads = [];
    window.opens = [];
    window.keys = [];
    window.copies = [];
    window.reveals = [];
    window.png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8kAAAAASUVORK5CYII=";
    window.open = () => { throw Error("links must open through the Tauri command"); };
    window.confirm = () => { throw Error("links open without a prompt"); };
    const osc = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "7", project: "Test", name: "Links" }, { id: "8", project: "Test", name: "Other" }],
        views: { 7: { state: "working" }, 8: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        window.activeInstance = args.request.instance;
        window.mouseMode = () => args.bytes.onmessage(new TextEncoder().encode("\x1b[?1000h\x1b[?1006h").buffer);
        args.bytes.onmessage(new TextEncoder().encode(["src/sample.rs:12:3:", "/fixture/report.txt",
          osc("file:///fixture/a%20b.txt", "labelled file"), osc("ssh://example.invalid/x", "unsupported"),
          osc("https://example.invalid/test", "web target"), "ssh://example.invalid/src/trap.rs",
          osc("tel:123", "numeric scheme"), osc("file://fixture.invalid/path", "file authority"),
           "probe/image.command", "probe/delayed.png", ".build/Preview.dmg",
        ].join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (method === "keys") keys.push(args.data);
      if (method === "open_mac_terminal_url") opens.push([args.url, args.mergeRight]);
      if (method === "open_mac_terminal_binary") copies.push(args);
      if (method === "reveal_mac_terminal_file") reveals.push(args);
      if (args?.action?.method === "ReadFile") {
        reads.push([args.host, args.action.args]);
        if (args.action.args.path === ".build/Preview.dmg") return { path: "/fixture/Preview.dmg", truncated: true };
        if (args.action.args.path === "probe/image.command") return { path: "/synthetic/unsafe.command", data: png };
        if (args.action.args.path === "probe/delayed.png") {
          await new Promise(resolve => { window.releaseRead = resolve; });
          return { path: "/synthetic/delayed.png", data: png };
        }
        return { path: "/fixture/resolved.txt", data: btoa("fixture only\n") };
      }
    } } };
  }, remote);
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working" }).click();
  async function click(text, command = true) {
    const row = page.locator(".xterm-rows > div").filter({ hasText: text });
    await row.hover({ position: { x: 10, y: 5 } });
    await row.click({ position: { x: 10, y: 5 }, modifiers: command ? ["Meta"] : [] });
  }
  await click("src/sample.rs:12:3:", false);
  await click("unsupported");
  await click("ssh://example.invalid/src/trap.rs");
  await click("numeric scheme");
  await click("file authority");
  assert.deepEqual(await page.evaluate(() => [reads, opens]), [[], []]);
  for (const [label, path] of [["src/sample.rs:12:3:", "src/sample.rs:12:3:"],
    ["/fixture/report.txt", "/fixture/report.txt"], ["labelled file", "/fixture/a b.txt"]]) {
    await click(label);
    assert.equal(await page.locator("#file-content").textContent(), "fixture only\n");
    if (remote && label.startsWith("src/") && process.env.MAC_LINK_SHOT)
      await page.screenshot({ path: process.env.MAC_LINK_SHOT });
    await page.getByRole("button", { name: "‹ Terminal", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => reads.at(-1)), [remote ? "fixture.invalid" : "", { id: "7", path }]);
  }
  await click("web target");
  assert.deepEqual(await page.evaluate(() => opens), [["https://example.invalid/test", false]]);
  assert.equal(await page.evaluate(() => reads.length), 3);
  await page.evaluate(() => mouseMode());
  await page.locator(".xterm.enable-mouse-events").waitFor();
  await click("probe/image.command");
  await page.waitForFunction(() => copies.length === 1);
  assert.equal(await page.locator("dialog:modal").count(), 0);
  assert.deepEqual(await page.evaluate(() => copies[0]), {
    host: remote ? "fixture.invalid" : "", name: "unsafe.command", data: await page.evaluate(() => png),
    instance: await page.evaluate(() => activeInstance),
  });
  assert.deepEqual(await page.evaluate(() => reads.at(-1)), [remote ? "fixture.invalid" : "", {id:"7",path:"probe/image.command"}]);
  await click(".build/Preview.dmg");
  if (remote) {
    await page.locator("#notice").getByText(/Incomplete file reply/).waitFor();
    assert.deepEqual(await page.evaluate(() => reveals), []);
  } else {
    await page.waitForFunction(() => reveals.length === 1);
    assert.deepEqual(await page.evaluate(() => reveals), [{
      id: "7", instance: await page.evaluate(() => activeInstance), path: ".build/Preview.dmg",
    }]);
  }
  await click("probe/delayed.png");
  await page.waitForFunction(() => typeof releaseRead === "function");
  await page.getByRole("button", { name: "Other: working" }).click();
  await page.evaluate(async () => { releaseRead(); await new Promise(resolve => setTimeout(resolve, 20)); });
  assert.deepEqual(await page.evaluate(() => [copies.length, keys]), [1, []]);
});
