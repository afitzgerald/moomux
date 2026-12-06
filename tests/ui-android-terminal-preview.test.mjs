import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

test("Android terminal previews remote files and opens web links through the host", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Android", isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 },
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.reads = []; window.opens = []; window.keys = []; window.sweeps = [];
    const osc = (url, label) => `\x1b]8;;${url}\x07${label}\x1b]8;;\x07`;
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAQozQooAAAAASUVORK5CYII=";
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id, ...target } = JSON.parse(data);
        (target.sweep ? sweeps : opens).push(target.sweep || target);
        const error = target.data ? "No installed Android app can open this link or PDF." : undefined;
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id, error }) }));
      },
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "test", name: "Links", project: "Fixture" }],
          views: { test: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "attach") {
        window.reconnect = args.reconnected.onmessage;
        const rows = [
          "src/report.txt:23:4:", osc("file:///remote/two%20words", "raster image"), "see.txt).",
          "www.example.invalid", osc("http://localhost:9130/start?q=1", "dev server"),
          osc("javascript:alert(1)", "bad script"), "report.pdf", "binary.bin", "cut.txt", "slow.txt",
        ];
        args.bytes.onmessage(new TextEncoder().encode("\x1b[?1003h\x1b[?1006h" + rows.join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (method === "keys") keys.push(args.data);
      if (args?.action?.method === "ReadFile") {
        const { id, path } = args.action.args;
        reads.push([args.host, id, path]);
        if (path.endsWith(").")) throw Error("not found");
        if (path === "slow.txt") await new Promise(resolve => { window.finishRead = resolve; });
        if (path === "/remote/two words") return { path: "/remote/resolved image", data: png };
        if (path === "report.pdf") return { path: "/remote/report.pdf", data: btoa("%PDF-fixture") };
        if (path === "binary.bin") return { path, data: btoa("\0binary") };
        if (path === "cut.txt") return { path, data: btoa("partial"), truncated: true };
        const text = Array.from({ length: 80 }, (_, i) => `waypoint ${i + 1}: follow the marked trail`).join("\n");
        return { path: "/remote/resolved.txt", data: btoa("<b>plain text</b>\n" + text) };
      }
    } } };
  });
  await gotoStoredApp(page, { csp: true });
  await page.getByRole("button", { name: "Links: working" }).tap();
  const row = label => page.locator(".xterm-rows > div").filter({ hasText: label });
  const tap = label => row(label).tap({ position: { x: 9, y: 5 } });
  const back = page.getByRole("button", { name: "Back to terminal" });
  const reader = page.getByRole("dialog", { name: "resolved.txt" });
  const body = reader.getByRole("region", { name: "File contents" });
  await tap("src/report");
  await page.getByRole("heading", { name: "resolved.txt" }).waitFor();
  assert.deepEqual(await reader.boundingBox(), { x: 0, y: 0, width: 393, height: 852 });
  assert.match(await page.locator("#file-content").textContent(), /^<b>plain text<\/b>\nwaypoint 1:/);
  assert.equal(await page.locator("#file-content b").count(), 0);
  if (process.env.FILE_READER_SHOTS) await page.screenshot({ path: `${process.env.FILE_READER_SHOTS}/file-android.png` });
  assert.ok(await body.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0;
  }));
  await back.tap();
  await tap("raster image");
  const image = page.getByRole("img", { name: "resolved image" });
  await image.waitFor();
  await page.waitForFunction(() => document.querySelector("#file-content img")?.naturalWidth === 1);
  await back.tap();
  await tap("see.txt).");
  await page.getByRole("heading", { name: "resolved.txt" }).waitFor();
  assert.equal(await body.evaluate(el => el.scrollTop), 0);
  assert.equal(await page.evaluate(() => window.moomuxAndroidBack()), true);
  await reader.waitFor({ state: "hidden" });

  await tap("www.example.invalid");
  await page.waitForFunction(() => opens.length === 1);
  await tap("dev server");
  await page.waitForFunction(() => opens.length === 2);
  await tap("report.pdf");
  await dismissRefusal(page, "No installed Android app");
  assert.deepEqual(await page.evaluate(() => opens), [
    // A dev server opens in the in-app browser, through the computer, as on the iPhone.
    { url: "https://www.example.invalid/" },
    { browser: { host: "fixture.invalid", session: "test", url: "http://localhost:9130/start?q=1" } },
    { name: "report.pdf", data: Buffer.from("%PDF-fixture").toString("base64") },
  ]);
  await tap("binary.bin");
  await dismissRefusal(page, "Unsupported binary file");
  await tap("cut.txt");
  await dismissRefusal(page, "Incomplete file reply");

  await tap("slow.txt");
  await page.waitForFunction(() => !!window.finishRead);
  await page.evaluate(async () => {
    reconnect(1);
    finishRead();
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.equal(await page.locator("#file-sheet").evaluate(dialog => dialog.open), false);

  const bounds = await row("dev server").boundingBox();
  const touch = () => page.touchscreen.tap(bounds.x + 9, bounds.y + 5);
  await page.clock.install();
  // The fake clock still runs in real time. Paused, only runFor advances it, so a slow runner
  // cannot turn the double tap below into two single taps.
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await touch();
  await page.clock.runFor(100);
  await touch();
  await page.clock.runFor(350);
  await tap("bad script");
  await page.clock.runFor(350);
  assert.deepEqual(await page.evaluate(() => keys), [], "link taps never report mouse input to the PTY");
  // Closing a refusal alert refocuses the terminal, and a touch then drops the page selection.
  await page.evaluate(() => document.activeElement.blur());
  await row("dev server").evaluate(el => getSelection().selectAllChildren(el));
  await touch();
  await page.clock.runFor(350);
  await page.evaluate(() => getSelection().removeAllRanges());
  const cdp = await page.context().newCDPSession(page);
  const start = { x: bounds.x + 9, y: bounds.y + 5 };
  const gesture = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await gesture("touchStart", start);
  await gesture("touchMove", { ...start, x: start.x + 35 });
  await gesture("touchEnd");
  await page.clock.runFor(350);
  await gesture("touchStart", start);
  await page.clock.runFor(500);
  await gesture("touchEnd");
  await page.clock.runFor(350);
  await gesture("touchStart", { ...start, id: 0 });
  await gesture("touchStart", { ...start, id: 0 }, { x: start.x + 20, y: start.y + 30, id: 1 });
  await gesture("touchEnd");
  await page.clock.runFor(350);

  assert.deepEqual(await page.evaluate(() => opens.slice(3)), [], "gestures that are not a plain tap open nothing");
  assert.deepEqual(await page.evaluate(() => reads), [
    "src/report.txt:23:4:", "/remote/two words", "see.txt).", "see.txt",
    "report.pdf", "binary.bin", "cut.txt", "slow.txt",
  ].map(path => ["fixture.invalid", "test", path]));
  // The live sessions reach MainActivity, which lets the in-app browser drop the others' profiles.
  assert.deepEqual(await page.evaluate(() => sweeps), [{ host: "fixture.invalid", sessions: ["test"] }]);
});

test("Android sends a tapped outside page link to the system browser instead of loading it in the app", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Android", isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 },
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.opens = [];
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id, ...target } = JSON.parse(data);
        if (!target.sweep) opens.push(target);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      },
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method) {
      if (method === "watch") return new Promise(() => {});
    } } };
  });
  await gotoStoredApp(page, { csp: true });
  const before = page.url();
  // Rendered Markdown (chat, file previews) produces plain links like this one.
  await page.evaluate(() => {
    const link = Object.assign(document.createElement("a"), { href: "https://example.invalid/pr/1", textContent: "Pull request" });
    link.style.cssText = "position:fixed;inset:40% auto auto 40%;z-index:99999;padding:20px;background:red";
    document.body.append(link);
  });
  await page.getByRole("link", { name: "Pull request" }).tap();
  await page.waitForFunction(() => opens.length === 1);
  assert.deepEqual(await page.evaluate(() => opens), [{ url: "https://example.invalid/pr/1" }]);
  assert.equal(page.url(), before);
});
