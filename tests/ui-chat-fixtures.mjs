import assert from "node:assert/strict";
import { after, before } from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

export const mac = { userAgent: "Macintosh", viewport: { width: 1060, height: 800 } };
export const desktops = [["Mac", mac], ["Windows", { ...mac, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }],
  ["Ubuntu", { ...mac, userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)" }]];
export const phones = phoneUserAgents.map(([platform, userAgent]) =>
  [platform, { userAgent, viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }]);

let browser;
before(async () => { browser = await launchBrowser(); });
after(() => browser?.close());

export async function openApp(t, { device = mac, oldCore = false, state = "working", chatOn = false, macMenu = false, csp = false } = {}) {
  const page = await browser.newPage(device);
  t.after(() => page.close());
  await page.addInitScript(([desktop, oldCore, state, chatOn, macMenu]) => {
    window.moomuxDesktop = desktop;
    // The Mac's menu bar: the page publishes which session commands are on.
    if (macMenu) window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
    if (chatOn) localStorage.setItem("chatSessions", JSON.stringify(["fixture.invalid|7"]));
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    window.calls = [];
    window.haptics = [];
    window.moomuxAndroidHaptic = { postMessage: kind => window.haptics.push(kind) };
    // Each platform's opener records the web links it is handed: the Mac's open_external_url,
    // the iPhone's phone_terminal_link and Android's preview bridge (ui/android-terminal-preview.js).
    window.opened = [];
    window.moomuxAndroidTerminalPreview = { postMessage(data) {
      const { id, url } = JSON.parse(data);
      if (url) window.opened.push(url);
      queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
    } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      window.calls.push(method);
      if (method === "open_external_url") window.opened.push(args.url);
      if (method === "phone_terminal_link") window.opened.push(args.destination.web.url);
      // The iPhone's haptic.rs; Android's MainActivity bridge records into the same list.
      if (method === "haptic") window.haptics.push(args.release ? "release" : "press");
      if (method === "watch") {
        window.snapshot = snap => args.snapshots.onmessage(snap);
        window.publish = (state, sessions = [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w" }], view = {}) =>
          args.snapshots.onmessage({ sessions, views: state ? { 7: { state, ...view } } : {} });
        window.publish(state);
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") return new Promise(() => {});
      if (method === "conversation") {
        if (oldCore) throw 'unknown method "Conversation"';
        window.chat = args;
        return new Promise((_, reject) => { window.endChat = reject; });
      }
      if (method === "session_action") {
        (window.actions ||= []).push(args.action);
        if (window.reply && args.action.method !== "Config") return window.reply(args.action);
        return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
      }
    } } };
  }, [!device.isMobile, oldCore, state, chatOn, macMenu]);
  await gotoStoredApp(page, { csp });
  return page;
}

export const press = (page, locator) => page.evaluate(() => window.moomuxDesktop) .then(desktop => desktop ? locator.click() : locator.tap());
export const button = (page, name) => page.getByRole("button", { name, exact: true });
export const push = (page, frame) => page.evaluate(frame => window.chat.frames.onmessage(frame), frame);
export const calls = page => page.evaluate(() => window.calls);
export const setPageVisible = (page, shown) => page.evaluate(shown => {
  Object.defineProperty(document, "hidden", { configurable: true, value: !shown });
  document.dispatchEvent(new Event("visibilitychange"));
}, shown);
export const resizeVisualViewport = (page, height) => page.evaluate(height => {
  Object.defineProperty(visualViewport, "height", { configurable: true, value: height ?? innerHeight });
  visualViewport.dispatchEvent(new Event("resize"));
}, height);

export async function openChat(page) {
  await press(page, page.getByRole("button", { name: "Lens: working" }));
  const chat = button(page, "Chat");
  const at = await chat.boundingBox();
  await press(page, chat);
  await page.waitForFunction(() => window.chat);
  // Mac: the switch stays under the pointer, so a second click hits no other action.
  if (await page.evaluate(() => window.moomuxDesktop)) assert.deepEqual(await button(page, "Terminal").boundingBox(), at);
}

// Rendering cases start with Chat already chosen. The switch, terminal
// teardown and per-platform gestures are exercised by the navigation cases.
export async function openSavedChat(t, device = mac) {
  const page = await openApp(t, { device, chatOn: true });
  await button(page, "Lens: working").click();
  await page.waitForFunction(() => window.chat);
  return page;
}

export const item = (id, kind, fields) => ({ id, ts: "2026-12-04T10:00:00Z", role: "assistant", kind, ...fields });

export async function openCodex(page, { error = "", saved = false, choices, reply = false } = {}) {
  await page.evaluate(({ error, choices, reply }) => {
    window.publish("working", [{ id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" }],
      reply ? { chat: "read-only", check_chat_reply: true } : {});
    window.thread = { thread: "pin", items: [
      { id: "1", role: "user", text: "Can we retry the failed upload?" },
      { id: "2", role: "assistant", text: "**Yes.** Only the failed file goes back into the queue. The two completed uploads stay untouched." },
    ] };
    if (reply) window.thread.reply_token = "first";
    window.reply = a => {
      if (a.method !== "CodexMessages") return {};
      if (error) throw error;
      if (choices && !a.args.choice) return { choices };
      return a.args.choice ? { ...window.thread, thread: a.args.choice } : window.thread;
    };
  }, { error, choices, reply });
  await press(page, button(page, "Lens: working"));
  if (!saved) {
    await page.waitForFunction(() => window.calls.includes("attach"));
    await press(page, button(page, "Chat"));
  }
  return page.locator("#chat");
}

export const sent = (page, method) => page.evaluate(method => (window.actions || []).filter(a => a.method === method), method);
export const screenAsk = "❯ Use AskUserQuestion\n─────────────────\n ☐ Color\n\nPick a color\n\n❯ 1. Red\n     Red\n  2. Green\n     Green\n  3. Type something.\n─────────────────\n  4. Chat about this\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n────── claude-code-transcript-viewer ─\n";

// Leave for another session, or the list on a phone, and come back.
export async function leaveChatAndComeBack(page, device) {
  await page.evaluate(() => { window.chat = null; });
  if (device === mac) {
    await page.evaluate(() => window.publish("working", [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w" },
      { id: "8", project: "Test", name: "Other", worktree_path: "/o" }]));
    await page.getByRole("button", { name: /^Other/ }).click();
    await page.locator("#chat").waitFor({ state: "hidden" });
  } else await press(page, page.locator("#back"));
  await press(page, page.getByRole("button", { name: "Lens: working" }));
  await page.waitForFunction(() => window.chat);
}

export const many = n => Array.from({ length: n }, (_, i) => item(`a:${i}`, "text", { text: `message ${i}` }));

// The first frame measures the resized scroll area. The next frame sees
// the scroll position applied by ResizeObserver, even under load.
export const afterResize = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
