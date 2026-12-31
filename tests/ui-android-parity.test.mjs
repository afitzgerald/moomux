import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, touchscreen } from "./ui-browser.mjs";

// The iPhone features Android shares (docs/platform-parity.md), driven through Android's bridges.
const userAgent = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36";

// Two taps' touch events in one task: separate Playwright taps can land past the 300 ms
// double-tap window on a busy CI runner. Selection times taps by event.timeStamp, which a
// synthetic event takes when it is created, so create all four before the first tap's
// handlers run: on a slow runner they take longer than the window.
function doubleTap(page, x, y) {
  return page.evaluate(([x, y]) => {
    const init = { bubbles: true, cancelable: true, composed: true };
    const events = [1, 2].flatMap(identifier => {
      const touch = new Touch({ identifier, target: document.elementFromPoint(x, y), clientX: x, clientY: y });
      return [
        new TouchEvent("touchstart", { ...init, touches: [touch], targetTouches: [touch], changedTouches: [touch] }),
        new TouchEvent("touchend", { ...init, touches: [], targetTouches: [], changedTouches: [touch] }),
      ];
    });
    // Dispatch on what is under the finger now: the first tap can redraw the row.
    for (const event of events) document.elementFromPoint(x, y).dispatchEvent(event);
  }, [x, y]);
}

async function openAndroid(t, { sessions, views, output = "" }) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
  await page.addInitScript(({ sessions, views, output }) => {
    localStorage.setItem("host", "fixture.invalid");
    window.opened = []; window.copied = []; window.trace = [];
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id, url, probe, sweep } = JSON.parse(data);
        if (sweep) return queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
        if (probe) return queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id, installed: !!window.mergeRightInstalled }) }));
        opened.push(url);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      },
    };
    window.moomuxAndroidClipboard = { postMessage: text => copied.push(text) };
    window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage?.({ data: "[]" })); } }; // moomux:// pairing links
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") { args.snapshots.onmessage({ sessions, views }); return new Promise(() => {}); }
      if (cmd === "attach") {
        args.bytes.onmessage(new TextEncoder().encode(output).buffer);
        return new Promise(() => {});
      }
      if (args?.action?.method === "SelectWindow") trace.push(args.action.args.delta);
      if (args?.action?.method === "Config") return { cfg: { projects: {} } };
      if (args?.action?.method === "Themes") return { themes: [] };
    } } };
  }, { sessions, views, output });
  await page.goto(appUrl);
  return page;
}

test("Android Details opens ticket and PR links in the system browser, without MergeRight", async t => {
  const page = await openAndroid(t, {
    sessions: [{ id: "a", project: "Demo", name: "Links", ticket: "https://example.test/ticket/1", pr: "https://example.test/pr/2" }],
    views: { a: { state: "parked" } },
  });
  await page.getByRole("button", { name: "Links: parked", exact: true }).tap();
  for (const name of ["Ticket", "Pull Request"]) await page.getByRole("link", { name, exact: true }).click();
  await page.waitForFunction(() => opened.length === 2);
  assert.deepEqual(await page.evaluate(() => opened), ["https://example.test/ticket/1", "https://example.test/pr/2"]);
  assert.equal(await page.getByRole("link", { name: "Open in MergeRight" }).count(), 0);
  // The setting is offered, as on the iPhone; with MergeRight not installed it changes nothing.
  assert.equal(await page.locator("#phone-device-prefs #phone-mergeright-links").count(), 1);
  // Pairing help opens in the browser too.
  await page.locator("#tailscale-link").evaluate(el => { if (el.hidden) throw Error("hidden"); el.click(); });
  await page.waitForFunction(() => opened.includes("https://tailscale.com/download"));
});

test("Android opens PRs and tickets in MergeRight by default when installed", async t => {
  const pr = "https://github.com/demo/app/pull/7";
  const ticket = "https://linear.app/demo/issue/ENG-12";
  const page = await openAndroid(t, {
    sessions: [{ id: "a", project: "Demo", name: "Review", pr, ticket }],
    views: { a: { state: "parked" } },
  });
  await page.evaluate(() => { window.mergeRightInstalled = true; });
  await page.getByRole("button", { name: "Review: parked", exact: true }).tap();
  await page.getByRole("link", { name: "Open in MergeRight", exact: true }).click();
  await page.getByRole("link", { name: "Pull Request", exact: true }).click();
  const issue = page.getByRole("link", { name: "Ticket", exact: true });
  await issue.click();
  await page.evaluate(() => localStorage.setItem("mergeRightTickets", "false"));
  await issue.click();
  await page.waitForFunction(() => opened.length === 4);
  assert.deepEqual(await page.evaluate(() => opened), [
    ...[pr, pr, ticket].map(url => `mergeright://open?url=${encodeURIComponent(url)}`), ticket,
  ]);
});

test("Android selects terminal text to copy, and a sideways flick switches tmux windows", async t => {
  const page = await openAndroid(t, {
    sessions: [{ id: "one", project: "Demo", name: "Terminal" }],
    views: { one: { state: "working" } },
    output: "build: ready now\r\nsecond line\r\n",
  });
  await page.getByRole("button", { name: "Terminal: working", exact: true }).tap();
  const row = page.locator(".xterm-rows > div").filter({ hasText: "build:" });
  await row.waitFor();
  const box = await row.boundingBox();
  const cell = await row.locator("span").first().evaluate(el => {
    const r = document.createRange(); r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 1);
    return r.getBoundingClientRect().width;
  });
  // Double tap selects the word under the finger; Copy goes through the app's clipboard bridge.
  await doubleTap(page, box.x + cell * 9, box.y + box.height / 2);
  await page.getByRole("button", { name: "Copy", exact: true }).tap();
  assert.deepEqual(await page.evaluate(() => copied), ["ready"]);

  const screen = await touchscreen(page);
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T12:01:00Z"));
  const touch = (type, touchPoints) => screen.send(type, touchPoints);
  const flick = async path => {
    for (const [i, [x, y, ms]] of path.entries()) {
      if (i) await page.clock.runFor(ms - path[i - 1][2]);
      await touch(i ? "touchMove" : "touchStart", [{ x, y, id: 1 }]);
    }
    await page.clock.runFor(5);
    await touch("touchEnd", []);
  };
  await flick([[270, 300, 0], [220, 301, 30], [155, 300, 60]]);
  await flick([[100, 300, 0], [150, 302, 30], [210, 300, 60]]);
  assert.deepEqual(await page.evaluate(() => trace), [1, -1]);
});
