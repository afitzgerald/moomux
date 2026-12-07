import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Opening a session raises the phone's software keyboard only when the session needs input.
// The native halves (UIKit, Android's IME) are in tests/iphone_entry_keyboard.py and
// tests/android_terminal.py --entry-keyboard.
const agents = {
  iPhone: "iPhone",
  Android: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
};

async function open(t, platform, state, { ghostty = false } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: agents[platform], viewport: { width: 402, height: 874 },
    isMobile: true, hasTouch: true });
  await page.addInitScript(({ state, ghostty }) => {
    localStorage.setItem("host", "fixture.invalid");
    window.posts = [];
    window.androidKeyboard = [];
    window.moomuxAndroidKeyboard = { postMessage: message => androidKeyboard.push(message) };
    if (ghostty) {
      localStorage.setItem("phoneUseGhostty", "true");
      window.moomuxPhoneRefresh = true;
      window.webkit = { messageHandlers: { moomuxPhoneGhostty: { postMessage: message => posts.push(message) } } };
    }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "s", name: "Keys", project: "Test" }], views: { s: { state } } });
        return new Promise(() => {});
      }
      if (method === "attach") return new Promise(() => {});
    } } };
  }, { state, ghostty });
  await page.goto(appUrl);
  await page.getByRole("button", { name: `Keys: ${state}`, exact: true }).tap();
  return page;
}
const focused = page => page.evaluate(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
const button = (page, name) => page.getByRole("button", { name, exact: true });

test("iPhone opens the keyboard for a session that needs input", async t => {
  const page = await open(t, "iPhone", "needs-input");
  await button(page, "Hide Keyboard").waitFor();
  assert.ok(await focused(page));
});

for (const platform of ["iPhone", "Android"]) test(`${platform} leaves the keyboard closed for a working session; a terminal tap opens it`, async t => {
  const page = await open(t, platform, "working");
  await button(page, "Show Keyboard").waitFor();
  // Focus stays on the terminal for a hardware keyboard; inputmode keeps the software one down.
  const input = page.locator(".xterm-helper-textarea");
  assert.ok(await focused(page));
  assert.equal(await input.getAttribute("inputmode"), "none");
  await page.locator(".terminal-surface").tap();
  await page.waitForFunction(() => document.querySelector(".xterm-helper-textarea").inputMode !== "none");
  // Android labels from the visual viewport, which only a real keyboard shrinks.
  if (platform === "iPhone") await button(page, "Hide Keyboard").waitFor();
  assert.ok(await focused(page));
});

test("iPhone Ghostty asks UIKit for the keyboard only for a session that needs input", async t => {
  for (const [state, expected] of [["needs-input", true], ["working", false]]) {
    const page = await open(t, "iPhone", state, { ghostty: true });
    await page.waitForFunction(() => posts.some(p => p.op === "open"));
    const ops = await page.evaluate(() => posts.map(p => p.op));
    assert.equal(ops.includes("showKeyboard"), expected, state);
    if (expected) assert.ok(ops.indexOf("open") < ops.indexOf("showKeyboard"));
  }
});

test("Android asks MainActivity for the keyboard only for a session that needs input", async t => {
  for (const [state, expected] of [["needs-input", ["show"]], ["working", []]]) {
    const page = await open(t, "Android", state);
    await page.locator(".xterm-helper-textarea").waitFor({ state: "attached" });
    // Focus stays on the terminal either way: a hardware keyboard still types.
    await page.waitForFunction(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
    assert.deepEqual(await page.evaluate(() => androidKeyboard), expected, state);
  }
});

test("Mac focuses the terminal on open whatever the state: it has no software keyboard to hold back", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const state of ["needs-input", "working"]) {
    const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 900, height: 780 } });
    await page.addInitScript(state => {
      window.moomuxDesktop = true;
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          args.snapshots.onmessage({ sessions: [{ id: "s", name: "Keys", project: "Test" }], views: { s: { state } } });
          return new Promise(() => {});
        }
        if (method === "attach") return new Promise(() => {});
      } } };
    }, state);
    await page.goto(appUrl);
    await page.getByRole("button", { name: `Keys: ${state}`, exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
    assert.equal(await page.locator(".xterm-helper-textarea").getAttribute("inputmode"), null, state);
  }
});
