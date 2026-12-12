import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

test("Mac Ghostty forwards a complete link target to ReadFile", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("macTerminalRenderer", "native");
    window.reads = [];
    window.interactive = [];
    window.webkit = { messageHandlers: { moomuxGhostty: {
      postMessage({ op, instance }) {
        if (op !== "open") return;
        const emit = data => dispatchEvent(new CustomEvent("ghostty-input", { detail: { instance, data } }));
        window.follow = terminalLink => emit({ terminalLink });
        queueMicrotask(() => emit({ cols: 48, rows: 24 }));
      },
    } } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "7", project: "Test", name: "Links" }], views: { 7: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") return new Promise(() => {});
      if (method === "open_terminal_html") interactive.push(args);
      if (args?.action?.method === "ReadFile") {
        reads.push([args.host, args.action.args]);
        return { path: "/fixture/reports/review.html", data: btoa("fixture") };
      }
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working" }).click();
  await page.waitForFunction(() => typeof follow === "function");
  await page.evaluate(() => {
    follow("ssh://fixture.invalid/refused");
    follow("./reports/review.html");
  });
  await page.waitForFunction(() => interactive.length === 1);
  const [preview] = await page.evaluate(() => interactive);
  assert.equal(preview.name, "review.html");
  assert.ok(preview.html.endsWith("fixture"));
  assert.equal(await page.locator("#file-sheet").isVisible(), false);
  assert.deepEqual(await page.evaluate(() => reads), [["fixture.invalid", { id: "7", path: "./reports/review.html" }]]);
});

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
    const before = await page.evaluate(() => copies.length);
    await page.screenshot({ path: ".build/file-open-button.png" });
    await page.getByRole("button", { name: "Open in default app" }).click();
    assert.equal(await page.evaluate(() => copies.splice(0).length), before + 1);
    if (remote && label.startsWith("src/") && process.env.MAC_LINK_SHOT)
      await page.screenshot({ path: process.env.MAC_LINK_SHOT });
    await page.getByRole("button", { name: "Back to terminal", exact: true }).click();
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
    await dismissRefusal(page, /Incomplete file reply/);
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

// Windows and Ubuntu follow the Mac: an image path saves and opens a copy through the same command.
for (const [system, userAgent] of [["Mac", "Macintosh"], ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]]) test(`${system} terminal click on an image path opens a copy`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1060, height: 800 } });
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    window.copies = [];
    window.png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB8kAAAAASUVORK5CYII=";
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "7", project: "Test", name: "Links" }], views: { 7: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        window.activeInstance = args.request.instance;
        args.bytes.onmessage(new TextEncoder().encode("probe/image.png").buffer);
        return new Promise(() => {});
      }
      if (method === "open_mac_terminal_binary") copies.push(args);
      if (args?.action?.method === "ReadFile") return { path: "/synthetic/dir/image.png", data: png };
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working" }).click();
  const row = page.locator(".xterm-rows > div").filter({ hasText: "probe/image.png" });
  await row.hover({ position: { x: 10, y: 5 } });
  await row.click({ position: { x: 10, y: 5 }, modifiers: [userAgent === "Macintosh" ? "Meta" : "Control"] });
  await page.waitForFunction(() => copies.length === 1);
  assert.deepEqual(await page.evaluate(() => copies[0]), {
    host: "fixture.invalid", name: "image.png", data: await page.evaluate(() => png),
    instance: await page.evaluate(() => activeInstance),
  });
  assert.equal(await page.locator("dialog:modal").count(), 0);
});
