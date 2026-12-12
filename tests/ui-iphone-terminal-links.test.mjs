import assert from "node:assert/strict";
import test from "node:test";
import { androidUserAgent, appUrl, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

test("iPhone terminal follows clean taps on the attached core, without terminal input", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.links = []; window.reads = []; window.keys = []; window.attaches = []; window.browserCalls = [];
    const osc = (link, label) => `\x1b]8;;${link}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        window.publishLinks = (update = { sessions: [{ id: "test", name: "Links", project: "Fixture" }],
          views: { test: { state: "working" } } }) => args.snapshots.onmessage(update);
        publishLinks();
      }
      if (method === "attach") {
        attaches.push(args.request.instance);
        args.bytes.onmessage(new TextEncoder().encode("\x1b[?1003h\x1b[?1006h" + [
          "www.example.invalid", osc("http://example.invalid/doc", "web label"),
          "src/Foo.swift:42:7:", osc("file:///fixture/two%20words", "file label"), "report.pdf",
          osc("javascript:alert(1)", "bad script"), osc("ssh://example.invalid", "bad scheme"),
           "delayed.txt", "refused.txt", "see.txt).", "ssh://example.invalid",
           osc("http://localhost:9130/start?q=1", "dev server"),
        ].join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (method === "keys") keys.push(args.data);
      if (method === "phone_browser") browserCalls.push(args);
      if (method === "phone_terminal_link") {
        links.push(args.destination);
        window.mergePreference = args.mergeRight;
      }
      if (args?.action?.method === "ReadFile") {
        const { id, path } = args.action.args;
        reads.push([args.host, id, path]);
        if (path === "delayed.txt") await new Promise(resolve => { window.finish = resolve; });
        if (path === "refused.txt") throw Error("fixture refused");
        if (path === "see.txt).") throw Error("not found");
        if (path === "report.pdf") return { path: "/synthetic/report.pdf", data: btoa("%PDF-fixture") };
        const text = Array.from({ length: 80 }, (_, i) => `let waypoint${i + 1} = ${i + 1};`).join("\n");
        return { path: "/synthetic/resolved name.rs", data: btoa(text) };
      }
    } } };
  });
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Links: working").tap();
  const row = label => page.locator(".xterm-rows > div").filter({ hasText: label });
  const tap = label => row(label).tap({ position: { x: 9, y: 5 } });
  await row("web label").waitFor();
  await tap("dev server");
  await page.waitForFunction(() => browserCalls.length === 1);
  await button("More").tap();
  await button("Browser").tap();
  await page.waitForFunction(() => browserCalls.length === 2);
  assert.deepEqual(await page.evaluate(() => browserCalls), await page.evaluate(() => [
    { instance: attaches[0], url: "http://localhost:9130/start?q=1" }, { instance: attaches[0] },
  ]));
  assert.equal(await page.evaluate(() => attaches.length), 1);
  await page.waitForFunction(() => !document.querySelector(".terminal-surface").inert);
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const refocused = await textarea.evaluate(el => {
    let focusCalls = 0;
    el.addEventListener("focus", () => { focusCalls++; }, { once: true });
    publishLinks({ err: "Watch interrupted" });
    window.dispatchEvent(new CustomEvent("moomux-browser-done", { detail: attaches[0] }));
    publishLinks();
    return focusCalls;
  });
  assert.equal(refocused, 1);
  assert.ok(await textarea.evaluate(el => el === document.activeElement));
  if (process.env.PHONE_LINKS_SHOT) await page.screenshot({ path: process.env.PHONE_LINKS_SHOT });
  for (const [i, label] of ["www.example.invalid", "web label", "report.pdf"].entries()) {
    await tap(label);
    await page.waitForFunction(count => links.length === count, i + 1, { timeout: 3500 });
  }
  const expectedLinks = [
    { web: { url: "https://www.example.invalid/" } }, { web: { url: "http://example.invalid/doc" } },
    { file: { name: "report.pdf", data: Buffer.from("%PDF-fixture").toString("base64") } },
  ];
  assert.deepEqual(await page.evaluate(() => links), expectedLinks);
  const reader = page.getByRole("dialog", { name: "resolved name.rs" });
  const body = reader.getByRole("region", { name: "File contents" });
  async function closeTextPreview() {
    await button("Back to terminal").tap();
    await reader.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector(".terminal-surface").inert);
  }
  for (const label of ["src/Foo.swift", "file label"]) {
    await tap(label);
    await reader.waitFor();
    assert.deepEqual(await reader.boundingBox(), { x: 0, y: 0, width: 393, height: 852 });
    assert.match(await body.innerText(), /let waypoint80 = 80;/);
    assert.equal(await body.evaluate(el => el.scrollTop), 0);
    if (process.env.FILE_READER_SHOTS && label === "src/Foo.swift") {
      await page.screenshot({ path: `${process.env.FILE_READER_SHOTS}/file-ios.png` });
    }
    assert.ok(await body.evaluate(el => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop > 0;
    }));
    await closeTextPreview();
  }
  assert.deepEqual(await page.evaluate(() => links), expectedLinks);
  // A closed file preview took the iOS keyboard while the textarea kept DOM
  // focus. The next terminal tap must blur and refocus to raise it again.
  await textarea.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("moomux-preview-done")));
  await button("Show Keyboard").waitFor();
  await textarea.evaluate(el => {
    window.refocused = 0;
    el.addEventListener("blur", () => { el.addEventListener("focus", () => { window.refocused++; }, { once: true }); }, { once: true });
  });
  await page.locator(".xterm-rows > div").last().tap();
  assert.equal(await page.evaluate(() => window.refocused), 1);
  await button("Hide Keyboard").waitFor();
  // Off a link, the tap is a tmux click (mouse reporting is on). Links never are.
  await page.waitForFunction(() => keys.length === 2);
  assert.deepEqual((await page.evaluate(() => keys)).map(k => String.fromCharCode(...k).at(-1)), ["M", "m"]);
  await page.evaluate(() => { keys.length = 0; });
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  for (const label of ["bad script", "bad scheme", "ssh://example.invalid"]) {
    await tap(label);
    await page.clock.runFor(350);
    assert.deepEqual(await page.evaluate(() => links), expectedLinks, label);
  }
  // Two independently scheduled locator actions can exceed the 300 ms
  // double-tap window under load. Deliver real touches to the same cell.
  const bounds = await row("web label").boundingBox();
  const touchLink = () => page.touchscreen.tap(bounds.x + 9, bounds.y + 5);
  await touchLink();
  await page.clock.runFor(100);
  await touchLink();
  await page.clock.runFor(350);
  assert.deepEqual(await page.evaluate(() => links), expectedLinks, "double tap must not open a link");
  await page.clock.resume();
  await tap("see.txt).");
  await reader.waitFor();
  await closeTextPreview();
  await tap("refused.txt");
  await dismissRefusal(page, "fixture refused");
  await tap("delayed.txt");
  await page.waitForFunction(() => !!window.finish);
  await button("‹ Sessions").tap();
  await button("Links: working").tap();
  await textarea.evaluate(el => el.blur());
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("moomux-browser-done", { detail: attaches[0] })));
  assert.ok(await textarea.evaluate(el => el !== document.activeElement));
  await page.evaluate(() => { finish(); return new Promise(r => requestAnimationFrame(r)); });
  assert.deepEqual(await page.evaluate(() => reads), ["report.pdf", "src/Foo.swift:42:7:", "/fixture/two words", "see.txt).", "see.txt", "refused.txt", "delayed.txt"]
    .map(path => ["fixture.invalid", "test", path]));
  assert.deepEqual(await page.evaluate(() => links), expectedLinks);
  assert.deepEqual(await page.evaluate(() => keys), []);
  await page.evaluate(() => localStorage.setItem("mergeRightLinks", "true"));
  await tap("web label");
  await page.waitForFunction(() => window.mergePreference === true);
});

// iPhone only by design: Ghostty is a native UIKit view with no Android build.
test("iPhone Ghostty presents only the most recently tapped terminal link", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 } });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("phoneUseGhostty", "true"); // Ghostty is opt-in.
    window.moomuxPhoneRefresh = true;
    window.presented = [];
    window.reads = [];
    window.webkit = { messageHandlers: { moomuxPhoneGhostty: {
      postMessage({ op, instance }) {
        if (op !== "open") return;
        const emit = data => window.dispatchEvent(new CustomEvent("phone-ghostty-input", { detail: { instance, data } }));
        window.follow = terminalLink => emit({ terminalLink });
        queueMicrotask(() => emit({ cols: 80, rows: 24 }));
      },
    } } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "test", name: "Links", project: "Fixture" }],
          views: { test: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "attach") return new Promise(() => {});
      if (method === "phone_terminal_link") presented.push(args.destination);
      if (args?.action?.method === "ReadFile") {
        reads.push([args.host, args.action.args]);
        return new Promise(resolve => { window.finishFile = resolve; });
      }
    } } };
  });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working", exact: true }).click();
  await page.evaluate(() => follow("./slow.txt"));
  await page.waitForFunction(() => !!window.finishFile);
  assert.deepEqual(await page.evaluate(() => reads), [["fixture.invalid", { id: "test", path: "./slow.txt" }]]);
  await page.evaluate(() => follow("https://example.invalid/next"));
  await page.waitForFunction(() => presented.length === 1);
  await page.evaluate(async () => {
    finishFile({ path: "/fixture/slow.txt", data: btoa("old") });
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.deepEqual(await page.evaluate(() => presented), [{ web: { url: "https://example.invalid/next" } }]);
});

// The iPhone test above hands links to Tauri commands (phone_terminal_link, phone_browser). Android has none:
// the page posts the destination to MainActivity's preview bridge (ui/android-terminal-preview.js), so the
// same taps are asserted against that bridge. Remote file previews are in ui-android-terminal-preview.test.mjs.
test("Android terminal follows clean taps through the preview bridge, without terminal input", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: androidUserAgent, hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.opens = []; window.keys = []; window.attaches = []; window.mergeRightInstalled = false;
    const osc = (link, label) => `\x1b]8;;${link}\x07${label}\x1b]8;;\x07`;
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id, ...target } = JSON.parse(data);
        if (target.probe) return queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id, installed: mergeRightInstalled }) }));
        if (!target.sweep) opens.push(target);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      },
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "test", name: "Links", project: "Fixture" }], views: { test: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "attach") {
        attaches.push(args.request.instance);
        args.bytes.onmessage(new TextEncoder().encode("\x1b[?1003h\x1b[?1006h" + [
          "www.example.invalid", osc("http://example.invalid/doc", "web label"),
          osc("https://github.com/demo/app/pull/7", "pr label"), osc("javascript:alert(1)", "bad script"),
          osc("ssh://example.invalid", "bad scheme"), osc("http://localhost:9130/start?q=1", "dev server"), "plain row",
        ].join("\r\n")).buffer);
        return new Promise(() => {});
      }
      if (method === "keys") keys.push(args.data);
    } } };
  });
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Links: working").tap();
  const row = label => page.locator(".xterm-rows > div").filter({ hasText: label });
  const tap = label => row(label).tap({ position: { x: 9, y: 5 } });
  const opens = () => page.evaluate(() => window.opens);
  await row("web label").waitFor();
  // A tap opens its link after the double-tap window, and the next touch cancels a pending one.
  for (const [i, label] of ["www.example.invalid", "web label", "dev server"].entries()) {
    await tap(label);
    await page.waitForFunction(count => opens.length === count, i + 1);
  }
  await button("More").tap();
  await button("Browser").tap();
  await page.waitForFunction(() => opens.length === 4);
  assert.deepEqual(await opens(), [
    { url: "https://www.example.invalid/" }, { url: "http://example.invalid/doc" },
    { browser: { host: "fixture.invalid", session: "test", url: "http://localhost:9130/start?q=1" } },
    { browser: { host: "fixture.invalid", session: "test" } },
  ]);
  assert.equal(await page.evaluate(() => attaches.length), 1);
  await page.waitForFunction(() => !document.querySelector(".terminal-surface").inert);
  // Closing the browser puts typing back in the terminal.
  const textarea = page.locator(".xterm-helper-textarea");
  await textarea.focus();
  const refocused = await textarea.evaluate(el => {
    let focusCalls = 0;
    el.addEventListener("focus", () => { focusCalls++; }, { once: true });
    window.dispatchEvent(new CustomEvent("moomux-browser-done", { detail: attaches[0] }));
    return focusCalls;
  });
  assert.equal(refocused, 1);
  // Schemes the terminal does not follow open nothing.
  for (const label of ["bad script", "bad scheme"]) {
    await tap(label);
    await page.waitForTimeout(350);
    assert.equal((await opens()).length, 4, label);
  }
  // With MergeRight installed and chosen, a pull request opens there; any other link stays in the browser.
  await page.evaluate(() => { localStorage.setItem("mergeRightLinks", "true"); window.mergeRightInstalled = true; });
  await tap("pr label");
  await page.waitForFunction(() => opens.length === 5);
  await tap("web label");
  await page.waitForFunction(() => opens.length === 6);
  assert.deepEqual((await opens()).slice(4), [
    { url: `mergeright://open?url=${encodeURIComponent("https://github.com/demo/app/pull/7")}` },
    { url: "http://example.invalid/doc" },
  ]);
  // Off a link, the tap is a tmux click (mouse reporting is on). Links never are.
  await page.evaluate(() => { keys.length = 0; });
  await row("plain row").tap({ position: { x: 9, y: 5 } });
  await page.waitForFunction(() => keys.length === 2);
  assert.deepEqual((await page.evaluate(() => keys)).map(k => String.fromCharCode(...k).at(-1)), ["M", "m"]);
});
