import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser, phoneUserAgents, touchscreen } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";
import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";

const mac = { userAgent: "Macintosh", viewport: { width: 1060, height: 800 } };
const desktops = [["Mac", mac], ["Windows", { ...mac, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }],
  ["Ubuntu", { ...mac, userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)" }]];
const phones = phoneUserAgents.map(([platform, userAgent]) =>
  [platform, { userAgent, viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }]);

let browser;
before(async () => { browser = await launchBrowser(); });
after(() => browser?.close());

async function openApp(t, { device = mac, oldCore = false, state = "working", chatOn = false, macMenu = false, csp = false } = {}) {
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

const press = (page, locator) => page.evaluate(() => window.moomuxDesktop) .then(desktop => desktop ? locator.click() : locator.tap());
const button = (page, name) => page.getByRole("button", { name, exact: true });
const push = (page, frame) => page.evaluate(frame => window.chat.frames.onmessage(frame), frame);
const calls = page => page.evaluate(() => window.calls);
const setPageVisible = (page, shown) => page.evaluate(shown => {
  Object.defineProperty(document, "hidden", { configurable: true, value: !shown });
  document.dispatchEvent(new Event("visibilitychange"));
}, shown);
const resizeVisualViewport = (page, height) => page.evaluate(height => {
  Object.defineProperty(visualViewport, "height", { configurable: true, value: height ?? innerHeight });
  visualViewport.dispatchEvent(new Event("resize"));
}, height);

async function openChat(page) {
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
async function openSavedChat(t, device = mac) {
  const page = await openApp(t, { device, chatOn: true });
  await button(page, "Lens: working").click();
  await page.waitForFunction(() => window.chat);
  return page;
}

const item = (id, kind, fields) => ({ id, ts: "2026-12-04T10:00:00Z", role: "assistant", kind, ...fields });

const waitingSnapshot = {
  sessions: [
    { id: "7", project: "Test", name: "Lens", worktree_path: "/w" },
    { id: "8", project: "Test", name: "Backoff", agent: "claude" },
    { id: "9", project: "Test", name: "Build" },
    { id: "10", project: "Test", name: "Other", agent: "codex" },
    { id: "11", project: "Test", name: "Old", archived: true },
    { id: "12", project: "Test", name: "Footer" },
  ],
  views: {
    7: { state: "working" }, 8: { state: "needs-input" }, 9: { state: "done", pr: { ci: "FAILING" } },
    10: { state: "needs-input" }, 11: { state: "needs-input" }, 12: { state: "needs-input" },
  },
};

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": other waiting chats preview only on demand and open without answering", async t => {
    const page = await openSavedChat(t, device);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("Keep with Lens");
    await page.evaluate(snap => {
      window.reply = a => a.method === "Capture" ? { screens: {
        8: "────\n ☐ Delay\n\n│ Which delay?\n\n❯ 1. One\n  2. Two\nEsc to cancel\n",
        12: "raw terminal output",
      } } : {};
      window.snapshot(snap);
    }, waitingSnapshot);
    const list = page.locator(".chat-waiting");
    const toggle = button(page, "2 chats waiting for you");
    assert.equal(await toggle.count(), 1);
    assert.deepEqual(await sent(page, "Capture"), []);
    await press(page, toggle);
    const next = list.getByRole("button", { name: /Backoff.*Which delay\?/ });
    await next.waitFor();
    assert.deepEqual((await sent(page, "Capture")).map(a => a.args.ids), [["8", "12"]]);
    assert.doesNotMatch(await list.innerText(), /raw terminal|Other|Build|Old|Lens/);
    assert.match(await list.innerText(), /Open to review/);
    if (device.isMobile) {
      await resizeVisualViewport(page, 332);
      await page.locator("html.docked-keyboard").waitFor({ state: "attached" });
      assert.equal(await list.isVisible(), false, "leave room for the message box");
      await resizeVisualViewport(page);
    }
    await press(page, next);
    await page.waitForFunction(() => window.chat.id === "8", null, { timeout: 5000 });
    assert.equal(await box.inputValue(), "");
    assert.equal(await page.evaluate(() => localStorage.getItem("chatDraft|fixture.invalid|7")), "Keep with Lens");
    assert.equal(await button(page, "1 chat waiting for you").count(), 1);
    assert.equal(await button(page, "Next waiting chat").count(), 0, "finish the active decision first");
    await page.evaluate(snap => {
      snap.views[8].state = "working";
      window.snapshot(snap);
    }, waitingSnapshot);
    const another = button(page, "Next waiting chat");
    assert.equal(await another.count(), 1);
    await press(page, another);
    await page.waitForFunction(() => window.chat.id === "12", null, { timeout: 5000 });
    assert.equal(await list.count(), 0);
    assert.equal((await calls(page)).includes("attach"), false);
    for (const method of ["SendPrompt", "SendKeys"]) assert.deepEqual(await sent(page, method), []);
  });
}

test("a delayed waiting chat preview disappears when the session stops waiting", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(snap => {
    window.reply = a => a.method === "Capture" ? new Promise(resolve => { window.previews = resolve; }) : {};
    window.snapshot(snap);
  }, waitingSnapshot);
  const toggle = button(page, "2 chats waiting for you");
  assert.equal(await toggle.count(), 1);
  await press(page, toggle);
  await page.waitForFunction(() => window.previews);
  await page.evaluate(snap => {
    snap.views[8].state = snap.views[12].state = "done";
    window.snapshot(snap);
    window.previews({ screens: { 8: "────\nA stale choice\n❯ 1. Yes\n  2. No" } });
  }, waitingSnapshot);
  assert.equal(await page.locator(".chat-waiting").count(), 0);
  assert.equal(await page.evaluate(() => window.chat.id), "7");
});

test("chat renders each kind of message, with tool output as text", async t => {
  const page = await openApp(t);
  await openChat(page);
  const order = await calls(page);
  assert.ok(order.indexOf("detach") < order.indexOf("conversation"), "the terminal detaches before the chat opens");
  assert.equal(await page.evaluate(() => window.chat.id), "7");
  await push(page, { reset: true, more: true, items: [
    { ...item("u:0", "text", { text: "fix it" }), role: "user" },
    item("a:0", "text", { text: "**bold** done" }),
    item("a:1", "thinking", { text: "plan the fix" }),
    item("a:2", "tool_call", { tool: "Bash", summary: "git status", tool_id: "t1", text: "{\"command\":\"git status\"}" }),
    { ...item("r:0", "tool_result", { tool_id: "t1", text: "<img src=x onerror=window.pwned=1>", error: true }), role: "user" },
    { ...item("n:0", "note", { summary: "task-notification", text: "agent done" }), role: "user" },
    item("x:0", "unknown", { summary: "server_tool_use", text: "{}", cut: true }),
    item("a:3", "text", { text: "A long reply", cut: true }),
  ] });
  const chat = page.locator("#chat");
  await chat.locator("strong", { hasText: "bold" }).waitFor({ state: "attached" });
  assert.equal(await chat.locator(".chat-steps .chat-step > .chat-msg.assistant strong").textContent(), "bold", "text before a call narrates it, in the work log");
  assert.equal(await chat.getByText("fix it").count(), 1);
  const thinking = chat.locator(".chat-thinking");
  assert.equal(await thinking.evaluate(d => d.open), false);
  const call = chat.locator('[data-tool-id="t1"]');
  assert.match(await call.locator("summary").textContent(), /Bash.*git status/);
  assert.match(await call.textContent(), /<img src=x onerror/);
  assert.equal(await chat.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await chat.locator("details.chat-event", { hasText: "Background task update" }).count(), 1);
  // A tool the API ran is a call in the work log, not a raw block in the conversation.
  assert.equal(await chat.locator("details", { hasText: "server_tool_use" }).count(), 0);
  assert.equal(await chat.locator(".chat-steps .chat-server", { hasText: "Server tool" }).count(), 1);
  assert.ok(await chat.getByText("Only recent messages are available.").isVisible());
  assert.doesNotMatch(await chat.innerText(), /Earlier messages are in the terminal/);
  await press(page, chat.locator(".chat-msg.assistant").getByRole("button", { name: "Open in terminal" }));
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.ok((await calls(page)).includes("conversation_stop"));
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("chatSessions"))), ["fixture.invalid|7"]);
});

test("a reset replaces the list and a late result joins its call", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [item("a:0", "tool_call", { tool: "Read", summary: "a.go", tool_id: "t2" })] });
  await push(page, { reset: false, more: false, items: [{ ...item("r:0", "tool_result", { tool_id: "t2", text: "package a" }), role: "user" }] });
  const chat = page.locator("#chat");
  assert.match(await chat.locator('[data-tool-id="t2"]').textContent(), /package a/);
  await push(page, { reset: true, more: false, items: [item("b:0", "text", { text: "fresh start" })] });
  await chat.getByText("fresh start").waitFor();
  assert.equal(await chat.locator('[data-tool-id="t2"]').count(), 0);
});

test("Terminal goes back to an attached terminal", async t => {
  const page = await openApp(t);
  await openChat(page);
  const before = (await calls(page)).filter(c => c === "attach").length;
  await press(page, button(page, "Terminal"));
  await button(page, "Chat").waitFor();
  await page.locator("#terminal:not([hidden])").waitFor();
  const after = await calls(page);
  assert.ok(after.includes("conversation_stop"));
  assert.equal(after.filter(c => c === "attach").length, before + 1);
  assert.equal(await page.locator("#chat").isHidden(), true);
  assert.equal(await button(page, "Chat").isVisible(), true);
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": checking a message in Terminal keeps Chat as the saved view", async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, transcript: "one", items: [] });
    await page.getByRole("textbox", { name: "Message" }).fill("Review the last change");
    await press(page, button(page, "Send"));
    await press(page, button(page, "Check in Terminal"));
    await page.locator("#terminal:not([hidden])").waitFor();
    assert.equal((await sent(page, "SendPrompt")).length, 1);

    async function reopen() {
      await page.reload();
      await press(page, button(page, "Lens: working"));
      await page.waitForFunction(() => window.chat || window.calls.includes("attach"));
      return (await calls(page)).filter(c => c === "conversation" || c === "attach");
    }
    assert.deepEqual(await reopen(), ["conversation"]);
    await press(page, button(page, "Terminal"));
    await page.waitForFunction(() => window.calls.includes("attach"));
    assert.deepEqual(await reopen(), ["attach"], "the view switch still saves an explicit choice");
  });
}

async function openCodex(page, { error = "", saved = false, choices, reply = false } = {}) {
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

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": the first tap opens Chat and a deliberate Terminal switch survives a reload", async t => {
    const page = await openApp(t, { device, csp: true });
    const live = () => page.evaluate(() => {
      window.snapshot({
        sessions: [
          { id: "7", project: "Test", name: "Lens", worktree_path: "/w", agent: "claude" },
          { id: "8", project: "Test", name: "Build", worktree_path: "/f", agent: "codex" },
          { id: "9", project: "Test", name: "Shell", worktree_path: "/s", agent: "opencode" },
        ],
        views: {
          7: { state: "working", quip: "Checking the tests", chat: "interactive" },
          8: { state: "done", quip: "All clear", chat: "read-only" },
          9: { state: "working" },
        },
      });
      window.reply = a => a.method === "CodexMessages"
        ? { thread: "verified", items: [{ id: "c", role: "assistant", text: "All checks passed." }] } : {};
    });
    const back = async () => { if (device.isMobile) await press(page, page.locator("#back")); };
    const title = page.locator("#title:visible, .mac-session-pill-name:visible").last();
    const lens = button(page, "Lens: working");
    const build = button(page, "Build: done");
    await live();
    assert.ok(await build.getByText("Read only", { exact: true }).isVisible());
    assert.match(await build.getAttribute("aria-description"), /Chat is read only/);
    await press(page, lens);
    await page.waitForFunction(() => !!window.chat || window.calls.includes("attach"));
    assert.ok(!(await calls(page)).includes("attach"));
    await push(page, { reset: true, transcript: "one", items: [item("ready", "text", { text: "Ready" })] });
    assert.equal(await title.innerText(), "Lens");
    assert.ok(await page.locator("#selected-quip").isHidden());
    assert.ok(await page.getByRole("textbox", { name: "Message" }).isVisible());
    await back();
    await press(page, build);
    await page.getByText("All checks passed.", { exact: true }).waitFor({ timeout: 2200 });
    assert.equal(await title.innerText(), "Build");
    assert.equal(await page.locator("#chat textarea").count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
    await press(page, button(page, "Terminal"));
    await page.waitForFunction(() => window.calls.includes("attach"));
    await page.reload();
    await live();
    await press(page, build);
    await page.waitForFunction(() => window.calls.includes("attach"), null, { timeout: 2200 });
    assert.deepEqual(await sent(page, "CodexMessages"), []);
    await back();
    await press(page, lens);
    await page.waitForFunction(() => !!window.chat);
    assert.equal((await calls(page)).filter(c => c === "attach").length, 1);
    await back();
    await press(page, button(page, "Shell: working"));
    await page.waitForFunction(() => window.calls.filter(c => c === "attach").length === 2);
  });

  test(platform + ": Open in Chat starts with the same view for either agent and never attaches", async t => {
    const page = await openApp(t, { device, csp: true });
    await page.evaluate(() => {
      window.snapshot({
        sessions: [
          { id: "7", project: "Test", name: "Lens", worktree_path: "/w", agent: "codex" },
          { id: "8", project: "Test", name: "Build", worktree_path: "/f", agent: "claude" },
        ],
        views: { 7: { state: "working" }, 8: { state: "working" } },
      });
      window.reply = a => a.method === "CodexMessages"
        ? { thread: "verified", items: [{ id: "1", role: "assistant", text: "The first response" }] } : {};
    });
    const chat = page.locator("#chat");
    async function open(name) {
      if (device.isMobile) await button(page, "Actions for " + name).tap({ timeout: 3000 });
      else await button(page, name + ": working").click({ button: "right", timeout: 3000 });
      const action = page.getByRole("menuitem", { name: "Open in Chat", exact: true });
      await action.waitFor({ timeout: 2200 });
      await press(page, action);
      await chat.waitFor({ timeout: 2000 });
      assert.ok(await page.locator("#terminal").isHidden());
      assert.equal(await page.locator("#chat dialog[open]").count(), 0);
    }
    await open("Lens");
    await chat.getByText("The first response").waitFor({ timeout: 2200 });
    assert.equal(await chat.getByRole("textbox").count(), 0);
    if (device.isMobile) await press(page, page.locator("#back"));
    await open("Build");
    await page.waitForFunction(() => window.chat?.frames && window.chat.id === "8", null, { timeout: 2300 });
    await push(page, { reset: true, items: [item("a", "text", { text: "The next response" })] });
    await chat.getByText("The next response").waitFor({ timeout: 2400 });
    assert.doesNotMatch(await chat.innerText(), /The first response|Read only/);
    assert.ok(await chat.getByRole("textbox").isVisible());
    assert.equal(await chat.getByRole("textbox").getAttribute("placeholder"), "Write a message");
    if (device.isMobile) await press(page, page.locator("#back"));
    await press(page, button(page, "Lens: working"));
    await chat.getByText("The first response").waitFor({ timeout: 2400 });
    assert.doesNotMatch(await chat.innerText(), /The next response/);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
  });

  test(platform + ": an unavailable Chat offers no composer and recovers the draft on retry", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    await push(page, { reset: true, transcript: "same", items: [item("prior", "text", { text: "Earlier conversation" })] });
    await field.fill("Only for this session");
    await page.evaluate(() => window.endChat("chat works with claude sessions only, for now"));
    await page.getByText("Chat unavailable", { exact: true }).waitFor();
    assert.equal(await page.getByText("Earlier conversation", { exact: true }).count(), 0);
    for (const name of ["Send", "Attach", "Stop", "Click to talk", "Hold to talk", "Find in chat"]) {
      assert.equal(await button(page, name).count(), 0, name);
    }
    assert.equal(await field.count(), 0);
    const retry = async () => {
      await page.evaluate(() => { window.chat = null; });
      await press(page, button(page, "Retry"));
      await page.waitForFunction(() => !!window.chat);
    };
    await retry();
    await page.evaluate(() => window.endChat("connection reset"));
    await page.getByText("Reconnecting to chat…", { exact: true }).waitFor();
    assert.equal(await field.count(), 0);
    assert.equal(await page.getByText("Earlier conversation", { exact: true }).count(), 0);
    await retry();
    await push(page, { reset: true, transcript: "same", items: [item("retry", "text", { text: "New messages" })] });
    await page.getByText("New messages", { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await field.inputValue(), "Only for this session");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a lost refresh keeps the verified chat until it recovers or verification fails", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    await page.clock.install();
    const reader = await openCodex(page, { saved: true });
    const reply = reader.getByText(/Only the failed file/);
    await reply.waitFor();
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "CodexMessages") return {};
        if (!window.reachable) throw "connection reset by peer";
        return window.thread;
      };
    });
    await press(page, button(page, "Refresh messages"));
    await reader.getByText(/reconnect|connection/i).first().waitFor({ timeout: 3000 });
    assert.ok(await reply.isVisible());
    assert.equal(await reader.getByRole("textbox").count(), 0);
    await page.evaluate(() => {
      window.thread.items.push({ id: "3", role: "assistant", text: "One retry succeeded." });
      window.reachable = true;
    });
    await page.clock.fastForward(8100);
    await reader.getByText("One retry succeeded.").waitFor({ timeout: 3000 });
    assert.doesNotMatch(await reader.innerText(), /reconnect|connection/i);

    // A covered Mac window and a phone in the background pause automatic
    // retries. Returning should check the same conversation immediately.
    await page.evaluate(() => { window.reachable = false; });
    await press(page, button(page, "Refresh messages"));
    await reader.getByText(/Reconnecting/).waitFor();
    assert.doesNotMatch(await reader.innerText(), /where to send replies/);
    await setPageVisible(page, false);
    const reads = () => sent(page, "CodexMessages").then(list => list.length);
    const before = await reads();
    await page.clock.fastForward(8100);
    assert.equal(await reads(), before);
    assert.ok(await reply.isVisible());
    await page.evaluate(() => { window.reachable = true; });
    await setPageVisible(page, true);
    await reader.getByText(/Reconnecting/).waitFor({ state: "hidden", timeout: 2000 });
    assert.ok(await reader.getByText(/where to send replies/).isVisible());
    assert.equal(await reads(), before + 1);
    assert.ok(await reply.isVisible());

    await page.evaluate(() => { window.reply = () => { throw "cannot verify the saved Codex thread: connection reset"; }; });
    await press(page, button(page, "Refresh messages"));
    await button(page, "Retry").waitFor({ timeout: 3000 });
    assert.equal(await reader.locator(".chat-msg").count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Chat explains when replies are unavailable and clears the reason after verification", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true });
    const controls = chat.locator(".chat-controls");
    const message = chat.getByRole("textbox", { name: "Message" });
    const publish = (extra = {}, check = false) => page.evaluate(({ extra, check }) => window.snapshot({
      sessions: [{ id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" }],
      views: { 7: { state: "working", chat: "read-only", check_chat_reply: check } }, ...extra,
    }), { extra, check });
    const unverified = "Moomux can’t confirm where to send replies.";
    const upgrade = "Update the Moomux core to 0.6.155 or later on the computer running Codex.";
    await chat.getByText("Read only", { exact: true }).waitFor();
    assert.ok(await controls.getByText(unverified).isVisible());
    await publish({ whats_new: { version: "0.6.154" } });
    assert.ok(await controls.getByText(upgrade).isVisible());
    await publish({ update_available: { current: "0.6.99", latest: "0.6.155" } });
    assert.ok(await controls.getByText(upgrade).isVisible());
    for (const version of ["0.6.155", "0.7.0", "dev", "0.6.154-dev", "0.6", null]) {
      await publish({ whats_new: { version } });
      assert.ok(await controls.getByText(unverified).isVisible(), String(version));
    }
    assert.equal(await message.count(), 0);
    await publish({ whats_new: { version: "0.6.154" } }, true);
    await page.waitForFunction(() => window.actions.some(a => a.method === "CodexMessages" && a.args.check_reply));
    assert.ok(await controls.getByText(unverified).isVisible());
    await page.evaluate(() => { window.thread.reply_busy = true; });
    await press(page, button(page, "Refresh messages"));
    await message.waitFor();
    assert.equal(await controls.count(), 0);
    assert.doesNotMatch(await chat.innerText(), /Read only|Update the Moomux core|where to send replies/);
    assert.deepEqual(await sent(page, "SendCodexReply"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex replies use the shared draft and the verified thread without Terminal", async t => {
    const page = await openApp(t, { device, csp: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await chat.getByText(/Only the failed file/).waitFor();
    assert.deepEqual((await sent(page, "CodexMessages"))[0].args, { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop"] });
    assert.equal(await chat.getByText("Read only").count(), 0);
    assert.ok(await box.isVisible());
    await press(page, button(page, "Quote"));
    assert.match(await box.inputValue(), /^> .*Only the failed file/);
    const prompt = "Please retry that file.\nKeep the others.";
    await box.fill(prompt);
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "CodexMessages") return window.thread;
        if (a.method === "SendCodexReply") return new Promise(resolve => {
          window.accept = () => {
            window.thread.reply_token = "";
            window.thread.reply_busy = true;
            window.thread.items.push({ id: "3", role: "user", text: a.args.prompt });
            resolve({ ok: true });
          };
        });
        return {};
      };
    });
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .pending").waitFor();
    await box.fill("Any updates?");
    assert.ok(await button(page, "Send").isDisabled());
    await page.evaluate(() => window.accept());
    await chat.locator(".chat-list .user", { hasText: "Please retry" }).waitFor();
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.ok(await button(page, "Send").isDisabled());
    assert.equal(await button(page, "Stop").count(), 0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.thread.items.push({ id: "4", role: "assistant", text: "The retry worked." });
      window.thread.reply_busy = false;
      window.thread.reply_token = "second";
    });
    await setPageVisible(page, true);
    await chat.getByText("The retry worked.").waitFor();
    assert.ok(await button(page, "Send").isEnabled());
    assert.equal(await box.inputValue(), "Any updates?");
    assert.deepEqual((await sent(page, "SendCodexReply")).map(a => a.args), [{ id: "7", thread: "pin", token: "first", prompt }]);
    assert.ok(!(await calls(page)).includes("attach"));
    for (const method of ["SendPrompt", "SendText", "SendKeys", "Interrupt", "PendingPrompt", "Capture"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": Codex stops only the turn the user chose and checks the next read", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const stop = button(page, "Stop");
    const stops = () => sent(page, "StopChatTurn");
    await box.fill("Keep my next draft");
    await box.press("Escape");
    assert.equal(await stop.count(), 0);
    assert.deepEqual(await stops(), []);

    await page.evaluate(() => {
      const busy = token => {
        delete window.thread.reply_token;
        window.thread.reply_busy = true;
        window.thread.actions = { stop: { token } };
      };
      window.busy = busy;
      busy("old-turn");
      window.reply = a => {
        if (a.method === "CodexMessages") {
          if (window.holdRead) {
            window.holdRead = false;
            return new Promise(resolve => { window.releaseRead = resolve; });
          }
          return window.thread;
        }
        if (a.method === "StopChatTurn") return new Promise((resolve, reject) => {
          window.stopResponse = resolve;
          window.stopRefusal = reject;
        });
        return {};
      };
    });
    await setPageVisible(page, true);
    await stop.waitFor();
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args,
      { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop"] });

    // A press begun on the old button cannot stop the replacement turn.
    const old = await stop.elementHandle();
    const at = await old.boundingBox();
    if (device.isMobile) assert.ok(at.height >= 44 && at.width >= 44, JSON.stringify(at));
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.busy("current-turn"));
    await setPageVisible(page, true);
    await page.waitForFunction(old => !old.isConnected, old);
    await page.mouse.up();
    assert.deepEqual(await stops(), []);

    await page.evaluate(() => { window.holdRead = true; });
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.releaseRead);
    await press(page, stop);
    await page.waitForFunction(() => window.stopResponse);
    await page.evaluate(() => window.releaseRead({ thread: "stale", items: [] }));
    await box.press("Escape");
    assert.deepEqual((await stops()).map(a => a.args), [{ id: "7", thread: "pin", token: "current-turn" }]);
    await page.evaluate(() => { window.stopResponse({ ok: true }); window.stopResponse = null; });
    await chat.getByText("Stop requested. Waiting for Codex.").waitFor();
    assert.doesNotMatch(await chat.innerText(), /You can send this when/);
    assert.ok(await chat.locator(".chat-busy").isVisible());
    assert.equal(await stop.count(), 0);
    await box.press("Escape");
    assert.equal((await stops()).length, 1);

    await page.evaluate(() => window.busy("another-turn"));
    await setPageVisible(page, true);
    await stop.waitFor();
    await box.press("Escape");
    await page.waitForFunction(() => window.stopResponse);
    await page.evaluate(() => {
      // While it holds the reservation, core omits Stop on busy reads.
      delete window.thread.actions;
      window.stopResponse({ unconfirmed: true });
      window.stopResponse = null;
    });
    await page.clock.fastForward(1600);
    assert.match(await chat.innerText(), /Couldn’t confirm the stop\. Checking Codex\./);
    assert.doesNotMatch(await chat.innerText(), /You can send this when/);
    assert.equal(await stop.count(), 0);
    assert.equal((await stops()).length, 2);

    await page.evaluate(() => {
      window.thread.reply_busy = false;
      window.thread.reply_token = "ready";
      window.thread.items.push({ id: "3", role: "assistant", text: "Ready for another message." });
    });
    await setPageVisible(page, true);
    await chat.getByText("Ready for another message.").waitFor();
    assert.ok(await button(page, "Send").isEnabled());
    assert.equal(await stop.count(), 0);
    assert.equal(await box.inputValue(), "Keep my next draft");
    assert.equal((await stops())[1].args.token, "another-turn");

    await page.evaluate(() => window.busy("refused-turn"));
    await setPageVisible(page, true);
    await press(page, stop);
    await page.waitForFunction(() => window.stopResponse);
    await page.evaluate(() => {
      window.releaseRead = null;
      window.holdRead = true;
      window.stopRefusal("internal refusal details");
      window.stopResponse = null;
    });
    await page.waitForFunction(() => window.releaseRead);
    await chat.getByText("Couldn’t stop this turn. Try again if it’s still active.").waitFor();
    assert.equal(await stop.count(), 0);
    await page.evaluate(() => window.releaseRead(window.thread));
    await stop.waitFor();
    assert.equal((await stops()).length, 3);
    assert.doesNotMatch(await chat.innerText(), /internal refusal/);

    await page.evaluate(() => {
      window.snapshot({ err: "Lost the status stream" });
      window.busy("next-turn");
    });
    await stop.waitFor({ state: "hidden" });
    await box.press("Escape");
    assert.equal((await stops()).length, 3);
    await page.evaluate(() => {
      window.publish("working", [{ id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" }],
        { chat: "read-only", check_chat_reply: true });
    });
    await setPageVisible(page, true);
    await press(page, stop);
    await page.waitForFunction(() => window.stopResponse);
    await page.evaluate(() => window.publish("done"));
    await page.waitForFunction(() => !!window.chat?.frames);
    await push(page, { reset: true, transcript: "new", items: [item("new", "text", { text: "Claude’s conversation" })] });
    await page.evaluate(() => window.stopRefusal("internal error details"));
    await chat.getByText("Claude’s conversation").waitFor();
    assert.doesNotMatch(await chat.innerText(), /internal error|Couldn’t stop/);
    assert.equal((await stops()).length, 4);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
    for (const method of ["SendCodexReply", "Interrupt", "SendKeys", "PendingPrompt", "Capture"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": Codex keeps Stop unavailable without live verified access", async t => {
    const page = await openApp(t, { device });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const stop = button(page, "Stop");
    await box.fill("Keep this draft here");
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "CodexMessages") return {};
        if (window.offline) throw "connection reset by peer";
        if (window.changing && !a.args.choice) return { choices: [{ thread: "pin", title: "Review uploads" }] };
        return window.thread;
      };
    });
    for (const [step, busy, token, reply] of [
      ["idle", false, "ignored", "ready"],
      ["malformed", true, { text: "ignored" }, ""],
      ["two capabilities", true, "ignored", "ready"],
      ["verified", true, "active", ""],
    ]) {
      await page.evaluate(({ step, busy, token, reply }) => {
        Object.assign(window.thread, { reply_busy: busy, reply_token: reply, actions: { stop: { token } } });
        window.thread.items.push({ id: step, role: "assistant", text: "Read " + step });
      }, { step, busy, token, reply });
      await setPageVisible(page, true);
      await chat.getByText("Read " + step, { exact: true }).waitFor();
      assert.equal(await stop.count(), step === "verified" ? 1 : 0);
      if (step !== "verified") await box.press("Escape");
    }
    await page.evaluate(() => { window.offline = true; });
    await setPageVisible(page, true);
    await chat.getByText("Reconnecting…", { exact: true }).waitFor();
    assert.equal(await stop.count(), 0);
    await box.press("Escape");
    assert.equal(await box.inputValue(), "Keep this draft here");

    await page.evaluate(() => { window.offline = false; window.changing = true; });
    await setPageVisible(page, true);
    await press(page, button(page, "Review uploads"));
    await chat.getByText("Read only", { exact: true }).waitFor();
    assert.equal(await stop.count(), 0);
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, choice: "pin" });
    assert.deepEqual(await sent(page, "StopChatTurn"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex restores a refused draft and never retries uncertain delivery", async t => {
    const page = await openApp(t, { device });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "CodexMessages") return window.thread;
        if (a.method === "SendCodexReply") {
          if (!window.refused) { window.refused = true; throw "Message declined by Codex"; }
          return { unconfirmed: true };
        }
        return {};
      };
    });
    const prompt = "Retry the missing upload";
    await box.fill(prompt);
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .failed").waitFor();
    assert.equal(await box.inputValue(), prompt);
    await press(page, button(page, "Send"));
    await chat.getByText("Connection lost. Check before sending again.").waitFor();
    assert.equal(await box.inputValue(), "");
    await page.evaluate(text => {
      window.thread.items.push({ id: "3", role: "user", text });
      window.thread.reply_token = "second";
    }, prompt);
    await setPageVisible(page, true);
    await chat.locator(".chat-list .user", { hasText: prompt }).waitFor();
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.equal((await sent(page, "SendCodexReply")).length, 2);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex waits for the same thread after a short reply without selecting a conversation", async t => {
    const page = await openApp(t, { device });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await box.fill("Yes");
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "SendCodexReply") throw "The computer disconnected before sending a complete reply.";
        if (a.method === "CodexMessages") {
          if (!window.waiting) {
            window.waiting = true;
            return { choices: [{ thread: "pin", title: "Review uploads" }] };
          }
          return { thread: "pin", reply_token: "second", items: [...window.thread.items,
            { id: "3", role: "user", text: "Yes" },
            { id: "4", role: "assistant", text: "Only the missing file was retried." }] };
        }
        return {};
      };
    });
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => window.waiting);
    assert.equal(await chat.locator(".chat-choices").count(), 0);
    assert.ok(await box.isVisible());
    await box.fill("Keep my next draft");
    assert.ok(await button(page, "Send").isDisabled());
    await chat.getByText("Only the missing file was retried.").waitFor({ timeout: 8000 });
    assert.equal(await box.inputValue(), "Keep my next draft");
    assert.ok(await button(page, "Send").isEnabled());
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.ok((await sent(page, "CodexMessages")).every(a => !a.args.choice));
    assert.equal((await sent(page, "SendCodexReply")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex ignores a late read and locks the draft when the host withdraws reply access", async t => {
    const page = await openApp(t, { device });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await box.fill("Only retry the failed upload");
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "SendCodexReply") {
          window.thread.items.push({ id: "3", role: "user", text: a.args.prompt },
            { id: "4", role: "assistant", text: "The upload is complete." });
          window.thread.reply_token = "second";
          return { ok: true };
        }
        if (a.method !== "CodexMessages") return {};
        if (!window.latePage) return new Promise(resolve => {
          window.latePage = () => resolve({ thread: "other", items: [], reply_token: "stale" });
        });
        return window.thread;
      };
    });
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.latePage);
    await press(page, button(page, "Send"));
    await chat.getByText("The upload is complete.").waitFor();
    await box.fill("Only in the verified chat");
    await page.evaluate(() => window.latePage());
    await page.evaluate(() => window.publish("working", [
      { id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" },
    ], { chat: "read-only" }));
    await chat.getByText("Read only", { exact: true }).waitFor({ timeout: 2500 });
    assert.equal(await box.count(), 0);
    assert.ok(await chat.getByText("The upload is complete.").isVisible());
    assert.equal(await button(page, "Quote").count(), 0);
    await page.evaluate(() => window.publish("working", [
      { id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" },
    ], { chat: "read-only", check_chat_reply: true }));
    await box.waitFor();
    assert.equal(await box.inputValue(), "Only in the verified chat");
    assert.equal((await sent(page, "SendCodexReply")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex moves no draft across a change of thread or manual selection", async t => {
    const page = await openApp(t, { device });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await box.fill("Stay in my first chat");
    await page.evaluate(() => {
      window.thread.thread = "different";
      window.thread.reply_token = "second";
    });
    await setPageVisible(page, true);
    await chat.getByText("The conversation changed").waitFor();
    assert.equal(await box.count(), 0);
    await press(page, button(page, "Open conversation"));
    await box.waitFor();
    assert.equal(await box.inputValue(), "");
    assert.match(await chat.getByLabel("Previous draft").innerText(), /Stay in my first chat/);
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages"
        ? a.args.choice ? window.thread : { choices: [{ thread: "different", title: "Review uploads" }] }
        : {};
    });
    await setPageVisible(page, true);
    await press(page, button(page, "Review uploads"));
    await chat.getByText(/Only the failed file/).waitFor();
    assert.equal(await box.count(), 0);
    assert.equal(await button(page, "Quote").count(), 0);
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, choice: "different" });

    // The core can now verify this same thread. Refresh must still read
    // the selected conversation until Switch chat asks for a fresh check.
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages" ? window.thread : {};
    });
    await press(page, button(page, "Refresh messages"));
    await page.waitForFunction(() => window.actions.filter(a => a.method === "CodexMessages" && a.args.choice === "different").length >= 2);
    assert.equal(await box.count(), 0);
    await press(page, button(page, "Choose another conversation"));
    await box.waitFor();
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop"] });
    assert.equal(await box.inputValue(), "");
    assert.equal(await chat.getByText("Only the active chat can receive replies.").count(), 0);
    assert.deepEqual(await sent(page, "SendCodexReply"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex reopens directly in Chat without a terminal connection", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true });
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3500 });
    assert.ok(await page.locator("#terminal").isHidden());
    assert.equal(await page.locator(".terminal-surface, #chat dialog[open]").count(), 0);
    assert.equal(await button(page, "Terminal").count(), 1);
    assert.equal(await page.locator("#chat").evaluate(el => el.clientWidth >= el.parentElement.clientWidth - 2), true);
    await page.evaluate(() => window.thread.items.push({ id: "3", role: "assistant", text: "Tests passed." }));
    await press(page, button(page, "Refresh messages"));
    await chat.getByText("Tests passed.").waitFor({ timeout: 3000 });
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "conversation", "conversation_stop", "write"].includes(c)));
    await press(page, button(page, "Terminal"));
    await page.waitForFunction(() => window.calls.includes("attach"));
    assert.equal(await chat.isHidden(), true);
    assert.equal(await button(page, "Chat").count(), 1);
  });

  test(platform + ": Codex uses the same Chat switch and remembers it across reloads", async t => {
    const page = await openApp(t, { device, csp: true });
    const chat = await openCodex(page);
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 4000 });
    assert.ok(await page.locator("#terminal").isHidden());
    assert.equal(await page.locator(".terminal-surface, #chat dialog[open]").count(), 0);
    assert.equal((await calls(page)).filter(c => c === "attach").length, 1);
    assert.equal((await calls(page)).filter(c => c === "detach").length, 1);
    assert.equal(await button(page, "Terminal").count(), 1);
    assert.equal(await chat.getByRole("textbox").count(), 0);
    assert.equal(await chat.getByRole("button", { name: /Send|Stop|Approve|Terminal/ }).count(), 0);
    assert.ok(await chat.getByText("Read only", { exact: true }).isVisible());
    await page.reload();
    await openCodex(page, { saved: true });
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3500 });
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "conversation", "write"].includes(c)));
    await page.evaluate(() => { window.thread = { thread: "other", items: [{ id: "4", role: "user", text: "Other task" }] }; });
    await press(page, button(page, "Refresh messages"));
    await chat.getByText(/conversation changed/i).waitFor({ timeout: 3000 });
    assert.doesNotMatch(await chat.innerText(), /Other task|Tests passed|failed file|Terminal/);
    await press(page, button(page, "Open conversation"));
    await chat.getByText("Other task").waitFor({ timeout: 3500 });
    for (const method of ["SendPrompt", "SendKeys", "Interrupt"]) assert.deepEqual(await sent(page, method), []);
    assert.ok((await sent(page, "CodexMessages")).every(a => a.args.id === "7"));
  });

  test(platform + ": Codex shares chat replies and reading position without draft actions", async t => {
    const page = await openApp(t, { device, csp: true });
    const reader = await openCodex(page);
    await reader.getByText(/Only the failed file/).waitFor({ timeout: 5000 });
    assert.equal(await reader.locator(".chat-list > .chat-msg.user").count(), 1);
    assert.equal(await reader.locator(".chat-msg.assistant strong").innerText(), "Yes.");
    assert.equal(await button(page, "Copy").count(), 1);
    assert.equal(await button(page, "Quote").count(), 0);
    await press(page, button(page, "Terminal"));
    await page.evaluate(() => window.thread.items.push({ id: "3", role: "assistant",
      text: "See `/check` and [the result](https://example.com/result).\n\n```sh\necho ok\n```" }));
    await press(page, button(page, "Chat"));
    const since = reader.locator(".chat-since");
    await since.waitFor({ timeout: 5000 });
    assert.match(await since.innerText(), /1 reply/);
    await press(page, since.locator("summary"));
    await press(page, button(page, "First new reply"));
    assert.ok(await reader.locator(".chat-unread").evaluate(el => document.activeElement === el));
    assert.equal(await reader.locator(".chat-code .chat-copy").count(), 1);
    assert.equal(await reader.locator(".chat-command, textarea, .chat-foot").count(), 0);
    await press(page, reader.getByRole("link", { name: "the result" }));
    await page.waitForFunction(() => window.opened.includes("https://example.com/result"));
    await press(page, since.locator("summary"));
    await press(page, button(page, "Mark as read"));
    assert.equal(await since.count(), 0);
    await press(page, button(page, "Terminal"));
    await page.evaluate(() => {
      window.thread.thread = "fork";
      window.thread.items.push({ id: "4", role: "assistant", text: "Another chat" });
    });
    await press(page, button(page, "Chat"));
    await reader.getByText("Another chat").waitFor({ timeout: 5000 });
    assert.equal(await since.count(), 0);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal((await calls(page)).includes("conversation_stop"), false);
  });

  test(platform + ": reconnecting chat keeps the draft and ignores a closed stream", async t => {
    const page = await openSavedChat(t, device);
    const text = page.getByRole("textbox", { name: "Message" });
    await text.fill("Keep this draft");
    await page.evaluate(() => {
      window.oldChat = window.chat;
      window.endChat("connection lost");
    });
    await button(page, "Retry").waitFor();
    assert.equal(await button(page, "Return to Terminal").count(), 0);
    await press(page, button(page, "Retry"));
    await page.waitForFunction(() => window.chat !== window.oldChat);
    await push(page, { reset: true, items: [item("a", "text", { text: "Current reply" })] });
    await page.evaluate(() => window.oldChat.frames.onmessage({ reset: true, items: [] }));
    await afterResize(page);
    assert.deepEqual(await page.locator(".chat-msg.assistant").allInnerTexts(), ["Current reply"]);
    assert.equal(await text.inputValue(), "Keep this draft");
    assert.equal(await button(page, "Retry").count(), 0);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });

  test(platform + ": Codex conversation choices stay in Chat and refresh only the selected chat", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const choices = [
      { thread: "choice-1", title: "Fix the missing receipt", started_at: "2025-11-01T12:30:00Z" },
      { thread: "choice-2", title: "Retry failed uploads", started_at: "2025-11-01T12:00:00Z" },
    ];
    const chat = await openCodex(page, { saved: true, choices });
    const pick = chat.getByRole("button", { name: /Retry failed uploads/ });
    await pick.waitFor({ timeout: 3500 });
    assert.ok(await chat.getByText(/These chats open read-only/).isVisible());
    assert.ok((await pick.boundingBox()).height >= 44);
    assert.doesNotMatch(await chat.innerText(), /Terminal|\/status|choice-[12]|Only the failed/);
    assert.equal(await chat.locator(".chat-msg").count(), 0);
    assert.deepEqual((await sent(page, "CodexMessages")).map(a => a.args), [{ id: "7", allow_choices: true }]);
    await press(page, pick);
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3500 });
    assert.equal(await chat.getByRole("textbox").count(), 0);
    assert.ok(await chat.getByText("Only the active chat can receive replies.").isVisible());
    if (device.isMobile) {
      const name = chat.getByText("Retry failed uploads", { exact: true });
      assert.ok(await name.evaluate(el => el.scrollWidth <= el.clientWidth), "the selected title fits");
      await page.setViewportSize({ width: 320, height: 568 });
      const controls = chat.locator(".chat-controls");
      assert.ok(await controls.evaluate(el => el.scrollWidth <= el.clientWidth &&
        [...el.querySelectorAll("button")].every(b => b.getBoundingClientRect().height >= 44)));
    }
    await press(page, button(page, "Refresh messages"));
    await page.waitForFunction(() => window.actions.filter(a => a.method === "CodexMessages").length === 3);
    const requests = await sent(page, "CodexMessages");
    assert.deepEqual(requests.slice(1).map(a => a.args.choice), ["choice-2", "choice-2"]);
    await press(page, button(page, "Choose another conversation"));
    await pick.waitFor({ timeout: 3500 });
    assert.equal(await chat.locator(".chat-msg").count(), 0);
    await page.evaluate(() => { window.reply = a => a.method === "CodexMessages" ? {
      thread: "other", items: [{ id: "1", role: "assistant", text: "Wrong conversation" }],
    } : {}; });
    await press(page, pick);
    await chat.getByText(/no longer available/i).waitFor({ timeout: 3500 });
    assert.doesNotMatch(await chat.innerText(), /Wrong conversation|Only the failed file|Terminal/);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "conversation", "conversation_stop", "write"].includes(c)));
    for (const method of ["SendPrompt", "SendKeys", "Interrupt"]) assert.deepEqual(await sent(page, method), []);
  });

  test(platform + ": Chat distinguishes conversations with identical names and close start times", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const title = "Review the new layout";
    const choices = [
      { thread: "newest", title, started_at: "2025-11-01T12:00:43Z" },
      { thread: "other", title, started_at: "2025-11-01T12:00:04Z" },
      { thread: "same-second", title, started_at: "2025-11-01T12:00:04Z" },
    ];
    const chat = await openCodex(page, { saved: true, choices });
    const options = chat.locator(".chat-choices button");
    await options.nth(2).waitFor({ timeout: 2600 });
    const labels = await options.allInnerTexts();
    assert.equal(new Set(labels).size, 3);
    assert.match(labels[0], /:43\b/);
    assert.match(labels[1], /:04\b/);
    assert.doesNotMatch(labels.join(" "), /newest|other|same-second/);
    await press(page, chat.getByRole("button", { name: /Chat 2 .*Review the new layout/ }));
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3000 });
    assert.match(await chat.getByRole("status").innerText(), /Chat 2 .*Review the new layout/);
    assert.equal((await sent(page, "CodexMessages")).at(-1).args.choice, "other");
    await press(page, button(page, "Choose another conversation"));
    await options.nth(2).waitFor({ timeout: 2600 });
    assert.deepEqual(await options.allInnerTexts(), labels);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex lets you leave a single empty chat from the conversation picker", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true, choices: [{ thread: "private-id" }] });
    await chat.getByText("Open this chat?").waitFor({ timeout: 2300 });
    assert.ok(await chat.getByText(/This chat opens read-only/).isVisible());
    const only = chat.getByRole("button", { name: "Conversation 1" });
    await page.evaluate(() => { window.thread.items = []; });
    await press(page, only);
    await chat.getByText("No messages yet").waitFor({ timeout: 2200 });
    await press(page, button(page, "Choose another conversation"));
    await only.waitFor({ timeout: 2200 });
    assert.doesNotMatch(await chat.innerText(), /Terminal|private-id|Invalid Date/);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex discards a late refresh after the session changes agents", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true });
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3500 });
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages" ? new Promise(resolve => { window.resolveChat = resolve; }) : {};
    });
    await press(page, button(page, "Refresh messages"));
    await page.waitForFunction(() => !!window.resolveChat);
    await page.evaluate(() => window.publish("working"));
    await page.waitForFunction(() => !!window.chat?.frames, null, { timeout: 2800 });
    await push(page, { reset: true, transcript: "new", items: [item("1", "text", { text: "The new conversation" })] });
    await page.evaluate(() => window.resolveChat({ thread: "pin", items: [
      { id: "5", role: "assistant", text: "Old response" },
    ] }));
    await chat.getByText("The new conversation").waitFor({ timeout: 3000 });
    assert.doesNotMatch(await chat.innerText(), /Old response|Only the failed file|Read only/);
    assert.ok(await chat.getByRole("textbox").isVisible());
    await page.evaluate(() => window.publish("working", [{ id: "7", name: "Lens", project: "Test", archived: true }]));
    await chat.waitFor({ state: "hidden", timeout: 2000 });
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex verification and retry stay in Chat without a connected terminal", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { error: "no saved Codex thread", saved: true });
    const retry = button(page, "Retry");
    await chat.getByRole("status").getByText(/which conversation/).waitFor({ timeout: 3000 });
    assert.doesNotMatch(await chat.innerText(), /Start fresh|hook|linked thread|Terminal|\/status/);
    assert.equal(await button(page, "Refresh messages").count(), 0);
    assert.ok((await retry.boundingBox()).height >= 44);
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages" ? new Promise(resolve => { window.resolveChat = resolve; }) : {};
    });
    await press(page, retry);
    await page.waitForFunction(() => !!window.resolveChat);
    assert.ok(await button(page, "Checking…").isDisabled());
    await page.evaluate(() => window.resolveChat(window.thread));
    await chat.getByText(/Only the failed file/).waitFor({ timeout: 3000 });
    assert.equal(await retry.count(), 0);
    assert.equal(await button(page, "Refresh messages").count(), 1);
    assert.deepEqual((await sent(page, "CodexMessages")).map(a => a.args.id), ["7", "7"]);
    await page.evaluate(() => { window.reply = () => { throw "cannot verify the saved Codex thread: show /status in Codex"; }; });
    await press(page, button(page, "Refresh messages"));
    await retry.waitFor({ timeout: 3000 });
    assert.match(await chat.innerText(), /Update Moomux/);
    assert.equal(await chat.locator(".chat-msg").count(), 0);
    assert.doesNotMatch(await chat.innerText(), /Terminal|\/status/);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "conversation", "write"].includes(c)));
    for (const method of ["SendPrompt", "SendKeys", "Interrupt"]) assert.deepEqual(await sent(page, method), []);
  });
}

test("Codex chat clears the last message when verification fails and explains older cores", async t => {
  const page = await openApp(t);
  const reader = await openCodex(page);
  await reader.getByText(/Only the failed file/).waitFor({ timeout: 3000 });
  await page.evaluate(() => { window.reply = () => { throw 'unknown method "CodexMessages"'; }; });
  await button(page, "Refresh messages").click();
  await reader.getByText(/Update Moomux/).waitFor({ timeout: 3000 });
  assert.doesNotMatch(await reader.innerText(), /Only the failed file/);
  assert.equal(await button(page, "Retry").count(), 0);
  assert.ok(await button(page, "Terminal").isVisible());
  assert.equal(await button(page, "Return to Terminal").count(), 0);
});

test("an older core says to update, and Terminal still works", async t => {
  const page = await openApp(t, { oldCore: true });
  await press(page, page.getByRole("button", { name: "Lens: working" }));
  await press(page, button(page, "Chat"));
  await page.locator("#chat").getByText("Update Moomux on the computer running Claude to read this chat.").waitFor();
  await press(page, button(page, "Terminal"));
  await page.locator("#terminal:not([hidden])").waitFor();
});

// A session started with another agent can run claude in its pane later; the
// core decides per pane, so the Chat button shows for every agent.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a session started with opencode shows the Chat button`, async t => {
    const page = await openApp(t, { device });
    await page.evaluate(() => window.publish("working", [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w", agent: "opencode" }]));
    await openChat(page);
  });
}

test("a session opens in chat again after a reload", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.reload();
  await press(page, page.getByRole("button", { name: "Lens: working" }));
  await page.waitForFunction(() => window.calls.includes("conversation"));
  assert.equal((await calls(page)).includes("attach"), false);
  assert.equal(await button(page, "Terminal").isVisible(), true);
});

for (const [platform, phone] of phones) {
  test(`${platform}: the header switches a session to chat`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "hello from claude" })] });
    await page.locator("#chat").getByText("hello from claude").waitFor();
    assert.equal(await page.locator("#terminal").isHidden(), true);
    assert.equal(await page.locator("#manage").evaluate(el => getComputedStyle(el).borderRadius), "0px", "Chat joins the pill");
  });
}

// The header's visible parts: what each is, where it sits, how it looks and what it says.
// Check the view switch and the change from a quip to a name separately.
const headerLook = async page => (await page.mouse.move(0, 0), page.evaluate(() => {
  const header = document.querySelector("#detail > header");
  return [header, ...header.querySelectorAll("*")].filter(el => !el.closest("svg, #selected-quip, #title") && el.checkVisibility()).map(el => {
    const s = getComputedStyle(el), b = el.getBoundingClientRect();
    const switcher = !!el.closest("#view-toggle");
    return [el.id || el.className, [b.x, b.y, b.width, b.height].map(Math.round).join(),
      s.background, s.border, s.borderRadius, s.boxShadow, s.font, s.color,
      switcher || el.childElementCount ? "" : el.textContent, switcher ? "" : el.getAttribute("aria-label")].join(" | ");
  });
}));

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: Chat keeps the session header in place before messages arrive`, async t => {
    const page = await openApp(t, { device });
    await press(page, page.getByRole("button", { name: "Lens: working" }));
    await page.locator("#terminal:not([hidden])").waitFor();
    const terminal = await headerLook(page);
    if (device.isMobile) assert.ok(await page.locator("#selected-quip").isVisible());
    if (!device.isMobile) assert.ok(await page.getByRole("group", { name: "Terminal actions" }).isVisible());
    await press(page, button(page, "Chat"));
    await page.waitForFunction(() => window.chat);
    if (!device.isMobile) assert.ok(await page.getByRole("group", { name: "Chat actions" }).isVisible());
    if (device.isMobile) {
      assert.ok(await page.locator("#title").isVisible());
      assert.equal(await page.locator("#title").innerText(), "Lens");
      assert.ok(await page.locator("#selected-quip").isHidden());
    }
    assert.deepEqual(await headerLook(page), terminal.map(part => part.replace(/\| Terminal actions$/, "| Chat actions")));
    const toggle = await button(page, "Terminal").boundingBox();
    await push(page, { reset: true, items: [item("reply", "text", { text: "A searchable reply" })] });
    await button(page, "Find in chat").waitFor();
    assert.deepEqual(await button(page, "Terminal").boundingBox(), toggle);
  });
}

for (const [platform, phone] of phones) {
  test(`${platform}: +/− and More work from the chat as from the terminal`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    await button(page, "More").tap();
    const sheet = page.locator("#manage-sheet");
    assert.ok(await sheet.getByRole("button", { name: "Choose Computer", exact: true }).isVisible());
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await button(page, "View Changes").tap();
    await page.locator("#diff-sheet[open]").waitFor();
  });
}

test("Mac: Info shows the session's details beside the chat, and Detach leaves the chat for them", async t => {
  const page = await openApp(t, { macMenu: true });
  await openChat(page);
  // The menu bar's Detach and Info (⇧⌃D, ⌘I) act on the chat as the buttons do.
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForFunction(() => window.menu?.actions.detach && window.menu.actions.info);
  await button(page, "Info").click();
  await page.locator("#detail.attached-info #placeholder:not([hidden])").waitFor();
  const [chat, details] = [await page.locator("#chat").boundingBox(), await page.locator("#placeholder").boundingBox()];
  assert.ok(chat.width > 300 && chat.x + chat.width <= details.x && chat.y === details.y, "the details sit beside the chat");
  await button(page, "Info").click();
  await page.locator("#placeholder").waitFor({ state: "hidden" });
  await button(page, "Detach from tmux").click();
  await page.locator("#placeholder:not([hidden])").waitFor();
  assert.equal(await page.locator("#chat").isHidden(), true);
  assert.ok((await calls(page)).includes("conversation_stop"));
  // As after a terminal's Detach, clicking the session again keeps its details.
  await page.getByRole("button", { name: "Lens: working" }).click();
  assert.equal(await page.locator("#chat").isHidden(), true);
});

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: the message box stays at the bottom of a short chat`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "hi" })] });
    await page.locator("#chat").getByText("hi", { exact: true }).waitFor();
    const gap = await page.evaluate(() => {
      const chat = document.getElementById("chat").getBoundingClientRect();
      return chat.bottom - document.querySelector("#chat .chat-compose").getBoundingClientRect().bottom;
    });
    assert.ok(gap < 40, `message box ends ${gap}px above the chat's bottom`);
  });
}

test("attaching from chat closes the chat", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.getByRole("button", { name: "Lens: working" }).dblclick();
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.equal(await page.locator("#chat").isHidden(), true);
  assert.ok((await calls(page)).includes("conversation_stop"));
  assert.equal(await button(page, "Chat").isVisible(), true);
});

for (const [platform, phone] of phones) {
  test(`${platform}: Details after a chat shows the session's details`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    await press(page, page.locator("#back"));
    // The row's swipe reveals Details; clicking it directly runs the same handler.
    await page.getByRole("button", { name: "Details for Lens" }).evaluate(b => b.click());
    await page.locator("#placeholder:not([hidden])").waitFor({ timeout: 3000 });
  });
}

for (const [what, state, sessions] of [["parked", "parked", undefined], ["deleted", null, []]]) {
  test(`a chat closes when its session is ${what}`, async t => {
    const page = await openApp(t);
    await openChat(page);
    await page.evaluate(([state, sessions]) => window.publish(state, sessions ?? undefined), [state, sessions ?? null]);
    await page.locator("#chat").waitFor({ state: "hidden", timeout: 3000 });
    assert.ok((await calls(page)).includes("conversation_stop"));
  });
}

test("a parked session opens its details, not chat", async t => {
  const page = await openApp(t, { state: "parked", chatOn: true });
  await press(page, page.getByRole("button", { name: /^Lens/ }));
  await page.locator("#placeholder:not([hidden])").waitFor();
  assert.equal((await calls(page)).includes("conversation"), false);
});

test("edits show their diff below the closed call in the work log, with unchanged lines as context", async t => {
  const page = await openSavedChat(t);
  const edit = { file_path: "a.ts", old_string: "keep\nold <img src=x onerror=window.pwned=1>\nend", new_string: "keep\nnew\nend" };
  await push(page, { reset: true, more: false, items: [
    item("e:0", "tool_call", { tool: "Edit", summary: "a.ts", tool_id: "e1", text: JSON.stringify(edit) }),
    item("w:0", "tool_call", { tool: "Write", summary: "b.ts", tool_id: "w1", text: JSON.stringify({ file_path: "b.ts", content: "one\ntwo" }) }),
    item("m:0", "tool_call", { tool: "MultiEdit", summary: "c.ts", tool_id: "m1",
      text: JSON.stringify({ file_path: "c.ts", edits: [{ old_string: "x", new_string: "y" }, { old_string: "p", new_string: "q" }] }) }),
    item("c:0", "tool_call", { tool: "Edit", summary: "d.ts", tool_id: "c1", text: '{"file_path":"d.ts","old_str', cut: true }),
  ] });
  const lines = id => page.locator(`.chat-change:has([data-tool-id="${id}"]) > .chat-diff > *`).evaluateAll(spans => spans.map(s => `${s.className}|${s.textContent}`));
  const editCard = page.locator('[data-tool-id="e1"]');
  assert.equal(await editCard.evaluate(d => d.open), false, "the call stays closed; its diff shows below it");
  assert.equal(await page.locator("#chat .chat-list > .chat-steps .chat-change").count(), 3, "edits fold into the work log");
  assert.equal(await page.locator("#chat .chat-list > :not(.chat-actions)").count(), 1, "one log for all four calls");
  assert.deepEqual(await lines("e1"), ["chat-same|  keep", "chat-del|- old <img src=x onerror=window.pwned=1>", "chat-add|+ new", "chat-same|  end"]);
  assert.equal(await page.locator("#chat img").count(), 0);
  assert.deepEqual(await lines("w1"), ["chat-add|+ one", "chat-add|+ two"]);
  assert.deepEqual(await lines("m1"), ["chat-del|- x", "chat-add|+ y", "chat-del|- p", "chat-add|+ q"]);
  assert.match(await page.locator('[data-tool-id="c1"] pre').first().textContent(), /old_str/, "a cut input shows as text");
  assert.equal(await page.evaluate(() => window.pwned), undefined);
});

test("a result's patch shows as a numbered diff below its closed call", async t => {
  const page = await openSavedChat(t);
  const edit = { file_path: "/w/a.ts", old_string: "b", new_string: "B" };
  await push(page, { reset: true, more: false, items: [
    item("b:0", "tool_call", { tool: "Bash", summary: "sed -i ...", tool_id: "b1" }),
    { ...item("b:1", "tool_result", { tool_id: "b1", text: "ok", more_files: 2,
      patch: [{ file: "/w/x.ts", hunks: [{ old_start: 104, new_start: 104, lines: [" a", "-b", "+B", "+C", " d"] }] }] }), role: "user" },
    item("e:0", "tool_call", { tool: "Edit", summary: "a.ts", tool_id: "e2", text: JSON.stringify(edit) }),
    { ...item("e:1", "tool_result", { tool_id: "e2", text: "updated",
      patch: [{ file: "/w/a.ts", hunks: [{ old_start: 9, new_start: 9, lines: ["-b", "+B"] }] }] }), role: "user" },
  ] });
  const card = page.locator('.chat-change:has([data-tool-id="b1"])');
  await page.locator("#chat .chat-steps > summary").click();
  assert.equal(await page.locator('[data-tool-id="b1"]').evaluate(d => d.open), false);
  assert.equal(await card.locator(".chat-result").isVisible(), false, "the command's output stays folded");
  assert.equal(await card.locator(".chat-diff").isVisible(), true);
  assert.deepEqual(await card.locator(".chat-diff > *").evaluateAll(s => s.map(x => `${x.className}|${x.textContent}`)),
    ["chat-same|104  a", "chat-del|105 -b", "chat-add|105 +B", "chat-add|106 +C", "chat-same|107  d"]);
  assert.match(await card.locator(".chat-diff-file").first().textContent(), /x\.ts/);
  assert.match(await card.textContent(), /2 more files/);
  const edited = page.locator('.chat-change:has([data-tool-id="e2"])');
  assert.equal(await edited.locator(".chat-diff").count(), 1, "the patch replaces the diff drawn from the input");
  assert.equal(await edited.locator(".chat-diff-file").count(), 0, "the call already names its file");
  assert.deepEqual(await edited.locator(".chat-diff > *").evaluateAll(s => s.map(x => x.textContent)), ["9 -b", "9 +B"]);
});

test("the calls and Claude's text between a message and the reply fold into one work log", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    { ...item("u:0", "text", { text: "go" }), role: "user" },
    item("a:0", "tool_call", { tool: "Bash", summary: "ls", tool_id: "f1" }),
    { ...item("r:0", "tool_result", { tool_id: "f1", text: "a.ts" }), role: "user" },
    item("a:1", "thinking", { text: "hmm" }),
    item("a:2", "tool_call", { tool: "Bash", summary: "pwd", tool_id: "f2" }),
    item("a:3", "tool_call", { tool: "Read", summary: "a.ts", tool_id: "f3" }),
    item("a:4", "text", { text: "done" }),
    item("a:5", "thinking", { text: "next" }),
    item("a:6", "tool_call", { tool: "Bash", summary: "git status", tool_id: "f4" }),
  ] });
  const groups = page.locator("#chat .chat-steps");
  const summary = group => group.locator(":scope > summary > :not(strong)").allTextContents();
  const steps = group => group.locator(":scope > .chat-step").evaluateAll(s => s.map(step =>
    [step.querySelector(":scope > .chat-msg")?.textContent ?? null, [...step.querySelectorAll(".chat-calls > .chat-card > summary")].map(x => x.textContent)]));
  await page.waitForFunction(() => document.querySelectorAll("#chat .chat-steps").length === 1);
  assert.equal(await groups.evaluate(d => d.open), false);
  assert.deepEqual(await summary(groups), ["2 steps · 4 tool calls"]);
  assert.deepEqual(await steps(groups), [[null, ["Bash ls", "Thinking", "Bash pwd", "Read a.ts"]], ["done", ["Thinking", "Bash git status"]]],
    "text followed by more work narrates the step after it");
  assert.deepEqual(await page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(r => r.map(e => e.className)), ["chat-msg user", "chat-steps"]);
  await push(page, { reset: false, more: false, items: [item("a:7", "text", { text: "all **set**" })] });
  assert.deepEqual(await page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(r => r.map(e => e.className)),
    ["chat-msg user", "chat-steps", "chat-msg assistant"], "the reply shows below the log");
  await push(page, { reset: false, more: false, items: [item("a:8", "tool_call", { tool: "Grep", summary: "x", tool_id: "f5" })] });
  assert.deepEqual(await summary(groups), ["3 steps · 5 tool calls"], "more work pulls the text in as the next step");
  await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "f4", text: "M a.ts",
    patch: [{ file: "/w/a.ts", hunks: [{ old_start: 1, new_start: 1, lines: ["-a", "+b"] }] }] }), role: "user" }] });
  assert.equal(await page.locator('#chat .chat-steps .chat-calls > .chat-change > [data-tool-id="f4"]').count(), 1, "a call that changed files stays in the log, with its diff");
  assert.deepEqual(await page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(r => r.map(e => e.className)), ["chat-msg user", "chat-steps"]);
  assert.deepEqual(await summary(groups), ["3 steps · 5 tool calls"]);
});

// Another session's message starts a turn the user didn't type: the core sends it as a
// `prompt` note, so the reply before it stays a reply instead of narrating the next calls.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a reply stays out of the work log when another session's message starts the next turn`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "go" }), role: "user" },
      item("a:0", "tool_call", { tool: "Bash", summary: "ls", tool_id: "m1" }),
      item("a:1", "text", { text: "The migration hasn't run yet" }),
      { ...item("p:0", "note", { summary: "prompt", text: 'Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/s.sock" from-name="review-e1">\nthe other fix is blocked\n</cross-session-message>' }), role: "user" },
      item("a:2", "tool_call", { tool: "Bash", summary: "pwd", tool_id: "m2" }),
      item("a:3", "text", { text: "The other fix is blocked too" }),
      { ...item("p:1", "note", { summary: "prompt", text: "[Cross-session idle notice] e1 went idle" }), role: "user" },
    ] });
    await page.locator("#chat .chat-note").first().waitFor();
    assert.deepEqual(await page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(r => r.map(e => e.className)),
      ["chat-msg user", "chat-steps", "chat-msg assistant", "chat-card chat-note", "chat-steps", "chat-msg assistant", "chat-card chat-note"]);
    assert.deepEqual(await page.locator("#chat .chat-list > .chat-msg.assistant").allTextContents(), ["The migration hasn't run yet", "The other fix is blocked too"]);
    assert.deepEqual(await page.locator("#chat .chat-note > summary").allTextContents(), ["Message from review-e1", "Automatic prompt"]);
  });
}

test("paths show from the session's folder, and MCP tools by name", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Read", summary: "/w/src/a.ts", tool_id: "p1" }),
    item("a:1", "tool_call", { tool: "Bash", summary: "git diff", tool_id: "p2" }),
    { ...item("r:1", "tool_result", { tool_id: "p2", text: "ok", patch: [
      { file: "/w/src/b.ts", hunks: [] }, { file: "/elsewhere/c.ts", hunks: [] }] }), role: "user" },
    item("a:2", "tool_call", { tool: "mcp__claude_ai_Claude_Docs__update", tool_id: "p3" }),
    item("a:3", "tool_call", { tool: "mcp__plugin_linear_linear__save_issue", tool_id: "p4" }),
  ] });
  assert.equal(await page.locator('[data-tool-id="p1"] > summary').textContent(), "Read src/a.ts");
  assert.deepEqual(await page.locator(".chat-diff-file").allTextContents(), ["src/b.ts", "/elsewhere/c.ts"]);
  assert.deepEqual(await page.locator("#chat .chat-steps .chat-calls > .chat-card > summary").allTextContents(),
    ["Read src/a.ts", "Claude Docs: update ", "linear: save issue "]);
});

test("a question shows its options outside the fold, until it is answered", async t => {
  const page = await openSavedChat(t);
  const ask = { questions: [{ question: "Which batch next?", header: "Next", multiSelect: true,
    options: [{ label: "Plan mode", description: "plan-approval card" }, { label: "Artifacts", preview: "● Bash  ls\n● Edit  a.ts" }] }] };
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Bash", summary: "ls", tool_id: "q0" }),
    item("a:1", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify(ask) }),
  ] });
  const card = page.locator("#chat .chat-list > .chat-ask");
  assert.equal(await card.count(), 1);
  assert.match(await card.textContent(), /Which batch next\?.*Plan mode.*plan-approval card.*Artifacts/s);
  assert.equal(await card.getByRole("button").count(), 0, "the menu above the message box answers it");
  assert.equal(await card.locator("pre").first().textContent(), "● Bash  ls\n● Edit  a.ts", "an option's preview shows as drawn");
  await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "q1", text: 'User answered: "Plan mode"' }), role: "user" }] });
  assert.match(await card.textContent(), /User answered/);
  assert.equal(await card.getByRole("button", { name: "Answer in terminal" }).count(), 0);
});

test("a paste shows without its tags, and a long one folds", async t => {
  const page = await openSavedChat(t);
  const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
  await push(page, { reset: true, more: false, items: [
    { ...item("u:0", "text", { text: '\n\n<pasted_content id="a1">\nshort paste\n</pasted_content id="a1">' }), role: "user" },
    { ...item("u:1", "text", { text: `<pasted_content id="b2">\n${long}\n</pasted_content id="b2">\nsee above` }), role: "user" },
  ] });
  const bubbles = page.locator("#chat .chat-msg.user");
  assert.equal(await bubbles.first().textContent(), "short paste");
  const paste = bubbles.last().locator(".chat-paste");
  assert.equal(await paste.evaluate(d => d.open), false);
  assert.equal(await paste.locator("summary").textContent(), "Pasted text · 12 lines");
  assert.match(await bubbles.last().textContent(), /see above$/);
});

test("calls show as plain text: Bash by its description, output without color codes", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Bash", summary: "ls", tool_id: "c1", text: JSON.stringify({ command: "ls\npwd", description: "List files" }) }),
    { ...item("r:0", "tool_result", { tool_id: "c1", error: true, text: "\x1b[31mred\x1b[0m ok" }), role: "user" },
    item("a:1", "tool_call", { tool: "Read", summary: "/w/a.ts", tool_id: "c2", text: JSON.stringify({ file_path: "/w/a.ts", limit: 5 }) }),
  ] });
  const bash = page.locator('[data-tool-id="c1"]');
  assert.equal(await bash.locator("summary").textContent(), "Bash List files");
  assert.equal(await bash.locator("pre").first().textContent(), "ls\npwd");
  assert.equal(await bash.locator(".chat-result").textContent(), "red ok");
  assert.equal(await page.locator('[data-tool-id="c2"] pre').first().textContent(), "file_path: /w/a.ts\nlimit: 5");
  assert.deepEqual(await page.locator("#chat .chat-steps > summary > *").allTextContents(), ["Work log", "1 step · 2 tool calls", "1 failed"]);
  assert.equal(await bash.locator("summary").evaluate(s => getComputedStyle(s, "::after").content), '" · failed"', "the failed chip says so");
});

test("a diff marks the gap between hunks", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Bash", summary: "sed", tool_id: "h1" }),
    { ...item("r:0", "tool_result", { tool_id: "h1", text: "", patch: [{ file: "/w/a.ts", hunks: [
      { old_start: 1, new_start: 1, lines: ["-a", "+b"] }, { old_start: 40, new_start: 40, lines: [" c"] }] }] }), role: "user" },
  ] });
  assert.deepEqual(await page.locator("#chat .chat-patch .chat-diff > *").allTextContents(), ["1 -a", "1 +b", "⋯", "40  c"]);
});

test("notes show plain labels, and an image shows as one line", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    { ...item("n:0", "note", { summary: "compacted", text: "summary text", cut: true }), role: "user" },
    { ...item("n:1", "note", { summary: "task-notification", text: '<task-notification>\n<status>completed</status>\n<summary>Background command "build" completed (exit code 0)</summary>\n</task-notification>' }), role: "user" },
    { ...item("n:2", "note", { summary: "image", images: 1 }), role: "user" },
  ] });
  assert.deepEqual(await page.locator("#chat .chat-note > summary").allTextContents(),
    ["Conversation compacted", 'Background command "build" completed (exit code 0)']);
  assert.equal(await page.locator("#chat .chat-list > :last-child").textContent(), "Image not shown in chat");
});

test("a plan waiting for approval shows outside the fold", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Bash", summary: "ls", tool_id: "p0" }),
    item("a:1", "tool_call", { tool: "ExitPlanMode", tool_id: "p1", text: JSON.stringify({ plan: "# Viewer\n\n- step **one**" }) }),
  ] });
  const card = page.locator("#chat .chat-list > .chat-plan");
  assert.equal(await card.locator("h1").textContent(), "Viewer");
  assert.equal(await card.locator("strong", { hasText: "one" }).count(), 1);
  assert.equal(await card.getByRole("button").count(), 0, "the menu above the message box answers it");
});

test("an artifact or PR a call made shows as a link outside the fold", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "mcp__claude-artifacts__publish_files", tool_id: "l1", text: '{"title":"Mockups"}' }),
    { ...item("r:0", "tool_result", { tool_id: "l1", text: '{"title":"Tool card mockups","url":"https://claude.ai/artifact/abc"}' }), role: "user" },
    item("a:1", "tool_call", { tool: "Bash", tool_id: "l2", text: '{"command":"gh pr create --title x","description":"Open the PR"}' }),
    { ...item("r:1", "tool_result", { tool_id: "l2", text: "https://github.com/o/r/pull/42\n" }), role: "user" },
  ] });
  const links = page.locator("#chat .chat-list > .chat-link");
  assert.deepEqual(await links.allTextContents(), ["Artifact: Tool card mockups", "Pull request #42"]);
  await press(page, links.first().locator("a"));
  // Chat links open through the one shared opener (open_url.rs), not the terminal-link command.
  assert.ok((await calls(page)).includes("open_external_url"));
});

// The session's pull request sits under the message box, as in Claude Code's footer.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: the session's pull request shows under the message box`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const pr = page.locator("#chat .chat-foot .chat-pr");
    // A PR link Claude only mentions doesn't count; one a `gh pr` command printed does.
    await push(page, { reset: true, more: false, items: [
      item("a:0", "text", { text: "See https://github.com/o/r/pull/7 upstream." }),
      item("a:1", "tool_call", { tool: "Bash", tool_id: "p1", text: '{"command":"gh pr create --title x"}' }),
      { ...item("r:1", "tool_result", { tool_id: "p1", text: "Creating pull request\nhttps://github.com/o/r/pull/42\n" }), role: "user" },
    ] });
    await pr.waitFor();
    assert.equal(await pr.innerText(), "PR #42");
    assert.ok((await pr.boundingBox()).y > (await page.locator("#chat .chat-compose").boundingBox()).y);
    await press(page, pr.getByRole("link"));
    await page.waitForFunction(() => window.opened.length === 1);
    assert.deepEqual(await page.evaluate(() => window.opened), ["https://github.com/o/r/pull/42"]);

    // The session's PR tag wins, with what the core knows of it.
    await page.evaluate(() => window.publish("working", [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w",
      pr: "https://github.com/o/r/pull/128" }], { pr: { state: "OPEN", ci: "FAILING" } }));
    await pr.getByText("PR #128").waitFor();
    assert.equal(await pr.locator(".chat-pr-status").innerText(), "open · checks failing");
    assert.match(await pr.getByRole("link").getAttribute("class"), /tone-warn/);
    // With no tag, and no command after a reset, nothing shows.
    await page.evaluate(() => window.publish("working"));
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "Hi" })] });
    await pr.waitFor({ state: "detached" });
  });
}

// Claude's own text: bare and Markdown web links open in the system browser through each
// platform's opener. Other schemes, fuzzy names like README.md and code stay text.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: web links in Claude's messages open in the system browser`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: [
      "Opened https://github.com/o/r/pull/7 and [the mockups](https://claude.ai/artifact/abc-1).",
      "Not [mail](mailto:a@b.invalid), ftp://files.invalid/x, [script](javascript:alert(1)), README.md or `https://code.invalid`.",
    ].join("\n") })] });
    const links = page.locator("#chat .chat-msg.assistant a");
    await links.first().waitFor();
    const urls = ["https://github.com/o/r/pull/7", "https://claude.ai/artifact/abc-1"];
    assert.deepEqual(await links.evaluateAll(as => as.map(a => [a.textContent, a.getAttribute("href")])),
      [["o/r #7View on GitHub", urls[0]], ["the mockups", urls[1]]], "a pull request's bare URL is a card");
    const app = page.url();
    for (const i of [0, 1]) await press(page, links.nth(i));
    await page.waitForFunction(() => window.opened.length === 2);
    assert.deepEqual(await page.evaluate(() => window.opened), urls);
    assert.equal(page.url(), app, "the webview stays on the app");
    // No right-click Open Link either: it would load the page in the app.
    assert.equal(await links.first().evaluate(a => !a.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))), true);
  });
}

// The reply to act on: labelled bullets read as terms, a pull request as a card that opens
// in the browser, and a slash command that can be edited before sending.
for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: your message, one work log, and a reply with terms, a PR card and a command button`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "ship it" }), role: "user" },
      item("a:0", "tool_call", { tool: "Bash", summary: "gh pr create", tool_id: "w1" }),
      { ...item("r:0", "tool_result", { tool_id: "w1", text: "boom", error: true }), role: "user" },
      item("a:1", "text", { text: ["Opened it against `main`:", "https://github.com/o/r/pull/9", "",
        "- **Linear:** attached", "- **CI**: green", "", "Type `/steward` to keep watching, not `/tmp` or `ls`."].join("\n") }),
    ] });
    const chat = page.locator("#chat");
    const reply = chat.locator(".chat-list > .chat-msg.assistant");
    await reply.waitFor();
    assert.equal(await chat.locator(".chat-msg.user").evaluate(m => getComputedStyle(m, "::before").content), '"You"');
    assert.deepEqual(await chat.locator(".chat-steps > summary > *").allTextContents(), ["Work log", "1 step · 1 tool call", "1 failed"]);
    assert.equal(await reply.evaluate(m => getComputedStyle(m).fontSize), "16px");
    assert.deepEqual(await reply.locator("dl > *").allTextContents(), ["Linear", "attached", "CI", "green"]);
    assert.equal(await reply.locator("ul").count(), 0);
    const card = reply.locator("a.chat-pr");
    assert.equal(await card.textContent(), "o/r #9View on GitHub");
    await press(page, card);
    await page.waitForFunction(() => window.opened.length === 1);
    assert.deepEqual(await page.evaluate(() => window.opened), ["https://github.com/o/r/pull/9"]);
    assert.deepEqual(await reply.locator(":scope > :not(.chat-actions)").getByRole("button").allTextContents(), ["/steward"],
      "only a slash command is a button in the reply itself");
    const box = page.getByRole("textbox", { name: "Message" });
    const compose = chat.locator(".chat-compose");
    const look = () => compose.evaluate(f => [getComputedStyle(f).borderTopColor, getComputedStyle(f).boxShadow]);
    const [idle] = await look();
    await box.fill("my draft");
    const [focusedBorder, glow] = await look();
    assert.notEqual(focusedBorder, idle, "focus darkens the box's border");
    assert.equal(glow, "none", "no ring around the focused box");
    await press(page, reply.getByRole("button", { name: "/steward" }));
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal(await box.inputValue(), "my draft\n\n/steward");
    await box.fill("/steward --help");
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendPrompt"));
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["/steward --help"]);
    // The composer is one box: attach, message, mic and send inside one border.
    const form = await chat.locator(".chat-compose").boundingBox();
    for (const name of ["Attach", "Send"]) {
      const b = await chat.locator(".chat-compose").getByRole("button", { name }).boundingBox();
      assert.ok(b.x >= form.x && b.x + b.width <= form.x + form.width, `${name} sits inside the box`);
    }
    assert.equal(await chat.locator(".chat-compose").evaluate(f => getComputedStyle(f).borderTopWidth), "1px");
    assert.equal(await box.evaluate(b => getComputedStyle(b).borderTopWidth), "0px");
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: draft from a recorded patch keeps old and new line numbers and waits for Send`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => {
      window.reply = a => a.method === "ReadFile"
        ? { path: "/w/src/queue.js", data: btoa("\n".repeat(9) + "limit < 4") } : {};
    });
    await push(page, { reset: true, items: [
      item("e", "tool_call", { tool: "Edit", tool_id: "e", summary: "src/queue.js", text: "{}" }),
      { ...item("r", "tool_result", { tool_id: "e", text: "done", patch: [{ file: "/w/src/queue.js", hunks: [
        { old_start: 12, new_start: 10, lines: ["-limit <= 3", "+limit < 3"] },
        { old_start: 18, new_start: 16, lines: [" return limit"] },
      ] }] }), role: "user" },
    ] });
    await press(page, page.locator(".chat-steps > summary"));
    const edit = button(page, "Review lines");
    assert.equal(await edit.count(), 1);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("Check this boundary.");
    assert.deepEqual(await sent(page, "ReadFile"), []);
    await press(page, edit);
    assert.deepEqual((await sent(page, "ReadFile")).map(a => a.args), [{ id: "7", path: "/w/src/queue.js" }]);
    const add = button(page, "Add to draft");
    assert.equal(await add.isDisabled(), true);
    assert.equal(await page.locator(".chat-diff button").count(), 3, "the hunk gap cannot be selected");
    await press(page, button(page, "Added line 10: limit < 3"));
    await press(page, button(page, "Removed line 12: limit <= 3"));
    assert.match(await page.locator(".chat-review").innerText(), /Line 10 has changed/);
    await press(page, add);
    assert.equal(await box.inputValue(), "Check this boundary.\n\nRecorded patch for src/queue.js\n> 12 -limit <= 3\n> 10 +limit < 3\n\n");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal(await page.locator(".chat-diff button").count(), 0);
    await press(page, edit);
    await press(page, button(page, "Context line 16: return limit"));
    await press(page, button(page, "Cancel review"));
    assert.doesNotMatch(await box.inputValue(), /return limit/);
  });

  test(`${platform}: selected reply text can be quoted without sending anything`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, items: [item("msg", "text", { text: "First part. **Keep this part.** Last part." })] });
    const quote = button(page, "Quote");
    await page.locator(".chat-msg strong").evaluate(el => {
      const r = document.createRange(); r.selectNodeContents(el);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    });
    await press(page, quote);
    assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "> Keep this part.\n\n");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    if (device.hasTouch) for (const name of ["Copy", "Quote"]) {
      const b = await button(page, name).boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44);
    }
  });
}

test("reviewing a recorded patch never reads an outside path or quotes today's content", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(() => {
    window.reply = a => a.method === "ReadFile" ? { path: "/w/wrong", data: btoa("current value") } : {};
  });
  const patch = ["/w/../other", "/elsewhere", "/w/src/queue.js"].map(file => ({
    file, hunks: [{ old_start: 1, new_start: 1, lines: ["+original"] }],
  }));
  await push(page, { reset: true, items: [
    item("c", "tool_call", { tool: "Edit", tool_id: "c", summary: "edit", text: "{}" }),
    { ...item("r", "tool_result", { tool_id: "c", text: "done", patch }), role: "user" },
  ] });
  await press(page, page.locator(".chat-steps > summary"));
  for (let i = 0; i < 3; i++) {
    await press(page, button(page, "Review lines").nth(i));
    await press(page, button(page, "Added line 1: original"));
    assert.match(await page.locator(".chat-review").innerText(), /Couldn’t check/);
    await press(page, button(page, "Add to draft"));
  }
  assert.deepEqual((await sent(page, "ReadFile")).map(a => a.args.path), ["/w/src/queue.js"]);
  const draft = await page.getByRole("textbox", { name: "Message" }).inputValue();
  assert.match(draft, /original/);
  assert.doesNotMatch(draft, /current value/);
});

test("a background shell shows as running until it finishes", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Bash", tool_id: "s1", text: '{"command":"sleep 9","description":"Serve the viewer","run_in_background":true}' }),
    { ...item("r:0", "tool_result", { tool_id: "s1", text: "Command running in background with ID: bx1. Output is being written to: /tmp/x" }), role: "user" },
  ] });
  const running = page.locator("#chat .chat-running");
  assert.equal(await running.textContent(), "1 shell running: Serve the viewer");
  await push(page, { reset: false, more: false, items: [{ ...item("n:0", "note", { summary: "task-notification",
    text: "<task-notification>\n<task-id>bx1</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>" }), role: "user" }] });
  assert.equal(await running.isVisible(), false);
});

test("charts from easel and Datadog draw below their call", async t => {
  const page = await openSavedChat(t);
  const easel = { title: "p95", x: "time", y: ["p95_ms"], by: ["service"], unit: "ms", marks: [{ at: "2026-12-01T02:00:00Z", label: "deploy" }],
    data: "time,service,p95_ms\n2026-12-01T00:00:00Z,checkout,120\n2026-12-01T04:00:00Z,checkout,310\n2026-12-01T00:00:00Z,gifts,80\n2026-12-01T04:00:00Z,gifts,90" };
  const top = { title: "Top", visualization_type: "toplist", tabular_data: { headers: ["endpoint", "requests"], rows: [["/a", 10], ["/b", 5]] } };
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "mcp__easel__chart", tool_id: "c1", text: JSON.stringify(easel) }),
    item("a:1", "tool_call", { tool: "mcp__claude_ai_Datadog_2__visualize_tabular_data", tool_id: "c2", text: JSON.stringify(top) }),
  ] });
  const line = page.locator('.chat-change:has([data-tool-id="c1"]) .chat-chart');
  assert.equal(await line.locator("svg polyline").count(), 2);
  assert.match(await line.textContent(), /p95.*deploy.*checkout.*gifts/s);
  const bars = page.locator('.chat-change:has([data-tool-id="c2"]) .chat-bar');
  assert.deepEqual(await bars.allTextContents(), ["/a10", "/b5"]);
});

test("an artifact link shows when the result has text after its JSON", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "mcp__claude-artifacts__publish_files", tool_id: "l1", text: '{"title":"Mockups"}' }),
    { ...item("r:0", "tool_result", { tool_id: "l1", text: '{"slug":"x","title":"Tool card mockups","url":"https://claude.ai/artifact/abc-1"}\nOnce this session\'s watch connects, comments wake it.' }), role: "user" },
  ] });
  assert.deepEqual(await page.locator("#chat .chat-list > .chat-link").allTextContents(), ["Artifact: Tool card mockups"]);
  assert.equal(await page.locator("#chat .chat-link a").getAttribute("href"), "https://claude.ai/artifact/abc-1");
});

async function openReview(page, device) {
  const changed = { ok: true, base_commit: "a".repeat(40), hunkwork_files: [
    { path: "src/upload.ts", status: "modified", additions: 1, deletions: 1,
      patch: "@@ -15,3 +15,3 @@\n function upload() {\n-  retry(1);\n+  retry(3);\n }" },
    { path: "src/queue.ts", status: "added", additions: 1, deletions: 0,
      patch: "@@ -0,0 +1 @@\n+queue.resume();" },
  ] };
  await page.evaluate(diff => {
    window.publish("working", undefined, { git_ok: true, dirty: true });
    window.diff = diff;
    window.reply = a => a.method === "Changes" ? (a.args.request.kind === "working" ? structuredClone(window.diff) : { commits: [] }) : {};
  }, changed);
  await page.getByRole("textbox", { name: "Message" }).fill("One more thing.");
  await press(page, page.locator(device.isMobile ? "#pane-changes" : "#desktop-changes-open"));
  await button(page, "Review in chat").waitFor({ timeout: 5000 });
  await press(page, button(page, "Review in chat"));
  return page.getByRole("dialog", { name: "Review in chat" });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": review in chat collects numbered lines without sending", async t => {
    const page = await openSavedChat(t, device);
    const dialog = await openReview(page, device);
    const note = dialog.getByRole("textbox", { name: "Review note" });
    const file = dialog.getByLabel("Changed file");
    await file.selectOption("src/queue.ts");
    await press(page, dialog.getByRole("button", { name: /Added line 1/ }));
    await note.fill("Keep retries configurable.");
    await press(page, button(page, "Clear selection"));
    assert.ok(await file.isEnabled());
    await file.selectOption("src/upload.ts");
    assert.equal(await note.inputValue(), "Keep retries configurable.");
    await press(page, dialog.getByRole("button", { name: /Removed line 16/ }));
    await press(page, dialog.getByRole("button", { name: /Added line 16/ }));
    await press(page, button(page, "Save & add another"));
    assert.equal(await note.inputValue(), "");
    assert.equal(await dialog.getByRole("status").innerText(), "1 note saved in this review");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await file.selectOption("src/queue.ts");
    await press(page, dialog.getByRole("button", { name: /Added line 1/ }));
    await note.fill("Skip completed uploads.");
    assert.ok(await button(page, "Add 2 notes to draft").isEnabled());
    await press(page, button(page, "Add 2 notes to draft"));
    await dialog.waitFor({ state: "hidden", timeout: 4500 });
    const field = page.getByRole("textbox", { name: "Message" });
    const draft = await field.inputValue();
    for (const text of ["One more thing.", "src/upload.ts", "aaaaaaaa", "old 16", "new 16",
      "Keep retries configurable.", "src/queue.ts", "Skip completed uploads."]) assert.ok(draft.includes(text), text);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.ok(await field.isVisible());
  });
}

test("review in chat warns on changed lines and keeps the original quote", async t => {
  const page = await openSavedChat(t);
  const dialog = await openReview(page, mac);
  await dialog.getByLabel("Changed file").selectOption("src/upload.ts");
  await dialog.getByRole("button", { name: /Added line 16/ }).click();
  await dialog.getByRole("textbox").fill("Keep this.");
  await page.evaluate(() => { window.diff.hunkwork_files[0].patch = "@@ -0,0 +1 @@\\n+New line"; });
  await button(page, "Add to draft").click();
  await button(page, "Use saved lines").waitFor({ timeout: 3000 });
  assert.deepEqual(await sent(page, "SendPrompt"), []);
  await button(page, "Use saved lines").click();
  assert.match(await page.getByRole("textbox", { name: "Message" }).inputValue(), /retry\(3\)/);
});

test("a plan saved to a file shows for approval, then as approved", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "Write", summary: "/h/.claude/plans/p.md", tool_id: "w1", text: JSON.stringify({ file_path: "/h/.claude/plans/p.md", content: "# Viewer\n\n- step **one**" }) }),
    item("a:1", "tool_call", { tool: "ExitPlanMode", tool_id: "p1", text: "{}" }),
  ] });
  const card = page.locator("#chat .chat-list > .chat-plan");
  assert.equal(await card.locator("h1").textContent(), "Viewer");
  await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "p1", text: "User has approved your plan. You can now start coding." }), role: "user" }] });
  assert.equal(await card.locator(".chat-ask-a").textContent(), "Approved");
  assert.equal(await card.locator(".chat-result").count(), 0);
  assert.equal(await card.getByRole("button", { name: "Answer in terminal" }).count(), 0);
});

test("a question's answers show under each question", async t => {
  const page = await openSavedChat(t);
  const ask = { questions: [
    { question: "Which batch next?", options: [{ label: "Plan mode" }, { label: "Artifacts" }] },
    { question: "Which layout?", options: [{ label: "Expanded card", preview: "┌ box" }] }] };
  await push(page, { reset: true, more: false, items: [
    item("a:0", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify(ask) }),
    { ...item("r:0", "tool_result", { tool_id: "q1", text: 'Your questions have been answered: "Which batch next?"="Plan mode, Artifacts", "Which layout?"="Expanded card" selected preview:\n┌ box\n. You can now continue with these answers in mind.' }), role: "user" },
  ] });
  const card = page.locator("#chat .chat-list > .chat-ask");
  assert.deepEqual(await card.locator(".chat-ask-a").allTextContents(), ["Answer: Plan mode, Artifacts", "Answer: Expanded card"]);
  assert.equal(await card.locator(".chat-result").count(), 0);
});

test("a mermaid block in a message draws as a diagram", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "```mermaid\ngraph LR; A --> B\n```" })] });
  await page.locator('#chat .chat-msg :is(iframe[sandbox], img[alt="Mermaid diagram"])').first().waitFor({ state: "attached", timeout: 5000 });
});

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: Copy on a code block copies its code and leaves the message box alone`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(() => {
      window.copied = [];
      if (/Android/.test(navigator.userAgent)) window.moomuxAndroidClipboard = { postMessage: text => window.copied.push(text) };
      else Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied.push(text); } } });
    });
    const code = "python3 - <<'PY'\nimport json\nfor f in []:\n    print(\"a  very long line \" * 12)\nPY";
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: `Run:\n\n\`\`\`sh\n${code}\n\`\`\`\n\nor \`inline\`:\n\n    ls -la` })] });
    const blocks = page.locator("#chat .chat-code");
    await blocks.first().waitFor();
    assert.equal(await blocks.count(), 2, "fenced and indented blocks, not inline code");
    const copy = blocks.first().getByRole("button", { name: "Copy" });
    const shown = () => copy.evaluate(b => getComputedStyle(b).opacity);
    if (device === mac) {
      assert.equal(await shown(), "0", "hidden until hover");
      await blocks.first().hover();
    }
    assert.equal(await shown(), "1");
    await press(page, copy);
    await blocks.first().getByRole("button", { name: "Copied" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.copied), [code]);
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
  });
}

const sent = (page, method) => page.evaluate(method => (window.actions || []).filter(a => a.method === method), method);
const screenAsk = "❯ Use AskUserQuestion\n─────────────────\n ☐ Color\n\nPick a color\n\n❯ 1. Red\n     Red\n  2. Green\n     Green\n  3. Type something.\n─────────────────\n  4. Chat about this\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n────── claude-code-transcript-viewer ─\n";
const screenPlan = "   1. Create hello.txt\n   2. Verify it\n  ╌╌╌╌╌╌╌╌╌╌╌╌\n\n  ─────────────────\n   Would you like to proceed?\n\n   ❯ 1. Yes, and use auto mode\n     2. Yes, manually approve edits\n\n   ctrl+g to edit in Zed\n────── claude-code-transcript-viewer ─\n";
const screenTabs = "─────────────────\n←  ☐ Toppings  ☐ Size  ✔ Submit  →\n\nPick toppings\n\n❯ 1. [✔] Cheese\n         Cheese\n  2. [ ] Ham\n     Next\n─────────────────\n  3. Chat about this\n\nEnter to select · Tab/Arrow keys to navigate · Esc to cancel\n────── claude-code-transcript-viewer ─\n";

test("the composer sends a message, and Shift+Enter starts a new line", async t => {
  const page = await openApp(t);
  await openChat(page);
  for (const name of ["Attach", "Send"]) {
    assert.equal(await button(page, name).textContent(), "", `${name} is an icon`);
    assert.equal(await button(page, name).locator("svg").count(), 1);
  }
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("fix the test");
  await box.press("Shift+Enter");
  await box.pressSequentially("now");
  await box.press("Enter");
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendPrompt"));
  assert.deepEqual(await sent(page, "SendPrompt"), [{ method: "SendPrompt", args: { id: "7", prompt: "fix the test\nnow" } }]);
  await page.waitForFunction(() => document.querySelector("#chat textarea").value === "");
});

// Your message shows the moment you send it, faded, and the transcript's copy takes its
// place. One that fails stays, marked, and its text goes back in the box.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a sent message shows at once, and the transcript's copy replaces it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.sent = r; }) : {}; });
    const chat = page.locator("#chat");
    const box = page.getByRole("textbox", { name: "Message" });
    const bubbles = () => chat.locator(".chat-msg.user").evaluateAll(b => b.map(x => [x.textContent, x.className]));
    await box.fill("hello there");
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .chat-msg.user.pending").waitFor();
    assert.deepEqual(await bubbles(), [["hello there", "chat-msg user pending"]], "before the send even returns");
    assert.equal(await box.inputValue(), "", "the box empties at once");
    await page.evaluate(() => window.sent({}));
    await push(page, { reset: true, more: false, items: [{ ...item("u:0", "text", { text: "older" }), role: "user" }] });
    assert.deepEqual(await bubbles(), [["older", "chat-msg user"], ["hello there", "chat-msg user pending"]], "history doesn't take its place");
    await push(page, { reset: false, more: false, items: [{ ...item("u:1", "text", { text: "hello there" }), role: "user" }] });
    assert.deepEqual(await bubbles(), [["older", "chat-msg user"], ["hello there", "chat-msg user"]], "one copy, from the transcript");
    // An image's path comes back as [Image #1].
    await box.fill("/tmp/moomux-images/1-shot.png look");
    await press(page, button(page, "Send"));
    await page.evaluate(() => window.sent({}));
    await push(page, { reset: false, more: false, items: [{ ...item("u:2", "text", { text: "[Image #1] look" }), role: "user" }] });
    assert.equal(await chat.locator(".chat-sent > *").count(), 0);
    await page.evaluate(() => { window.reply = a => { if (a.method === "SendPrompt") throw "Claude is busy"; return {}; }; });
    await box.fill("try again");
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .chat-msg.user.failed").waitFor();
    assert.equal(await chat.locator(".chat-sent .failed").evaluate(b => getComputedStyle(b, "::after").content), '"Not sent"');
    assert.equal(await box.inputValue(), "try again", "its text is back in the box");
    await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.sent = r; }) : {}; });
    await press(page, button(page, "Send"));
    assert.deepEqual(await chat.locator(".chat-sent > *").evaluateAll(b => b.map(x => x.className)), ["chat-msg user pending"], "the retry replaces it");
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": prompt confirmation ignores other writers, old messages and out-of-order echoes", async t => {
    const page = await openSavedChat(t, device);
    const user = (id, text) => item(id, "text", { role: "user", text });
    const old = user("old", "please review");
    await push(page, { reset: true, items: [old] });
    const box = page.getByRole("textbox", { name: "Message" });
    async function send(text) {
      await box.fill(text);
      await press(page, button(page, "Send"));
    }
    const pending = page.locator(".chat-sent .pending");
    const status = page.locator(".chat-sent [role=status]");
    await send("please review");
    await push(page, { reset: false, items: [user("other", "from another device")] });
    assert.deepEqual(await pending.allTextContents(), ["please review"]);
    assert.equal(await status.innerText(), "Awaiting confirmation");
    await send("read a.png");
    const b = user("other2", "read b.png");
    await push(page, { reset: true, items: [old, user("other", "from another device"), b] });
    assert.deepEqual(await pending.allTextContents(), ["please review", "read a.png"]);
    await push(page, { reset: false, items: [user("second", "read a.png")] });
    assert.deepEqual(await pending.allTextContents(), ["please review"]);
    await push(page, { reset: true, items: [old, b, user("second", "read a.png"), user("first", "please review")] });
    assert.equal(await pending.count(), 0);
    await send("/clear");
    await press(page, button(page, "Dismiss unconfirmed message"));
    assert.equal(await pending.count(), 0);
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["please review", "read a.png", "/clear"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
  });
}

// Leave for another session, or the list on a phone, and come back.
async function leaveChatAndComeBack(page, device) {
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

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: an unsent message stays with its session until it is sent`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    const draft = () => page.evaluate(() => document.querySelector("#chat textarea")?.value);
    const comeBack = () => leaveChatAndComeBack(page, device);
    await box.fill("half a thought");
    await comeBack();
    assert.equal(await draft(), "half a thought");
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => document.querySelector("#chat textarea").value === "");
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["half a thought"]);
    await comeBack();
    assert.equal(await draft(), "");
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": starting a draft while Chat loads preserves the cursor and binds only fresh text", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const open = transcript => push(page, { reset: true, transcript, items: [item("a", "text", { text: "Ready" })] });
    await field.fill("Keep typing");
    await field.evaluate(el => el.setSelectionRange(4, 4));
    await open("one");
    assert.equal(await field.inputValue(), "Keep typing");
    assert.ok(await field.evaluate(el => el === document.activeElement && el.selectionStart === 4));
    assert.equal(await button(page, "Bring draft here").count(), 0);
    await open("two");
    assert.equal(await field.inputValue(), "");
    await open("one");
    assert.equal(await field.inputValue(), "Keep typing");

    // Text left behind before a previous visit got a conversation ID is ambiguous.
    await page.reload();
    await button(page, "Lens: working").click();
    await page.waitForFunction(() => window.chat);
    await field.fill("From an earlier visit");
    await page.reload();
    await button(page, "Lens: working").click();
    await page.waitForFunction(() => window.chat);
    await open("one");
    assert.equal(await field.inputValue(), "Keep typing");
    await press(page, button(page, "Bring draft here"));
    assert.equal(await field.inputValue(), "Keep typing\n\nFrom an earlier visit");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });

  test(platform + ": a changed conversation offers a separate draft and only moves it on request", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const open = transcript => push(page, { reset: true, transcript, items: [item("a", "text", { text: "Ready" })] });
    await open("one");
    await field.fill("Private to the first chat");
    await open("one");
    assert.equal(await field.inputValue(), "Private to the first chat");
    await open("two");
    assert.equal(await field.inputValue(), "");
    await press(page, button(page, "Leave there"));
    await field.fill("Second chat");
    await open("one");
    assert.equal(await field.inputValue(), "Private to the first chat");
    await open("two");
    assert.equal(await field.inputValue(), "Second chat");
    await press(page, button(page, "Bring draft here"));
    assert.equal(await field.inputValue(), "Second chat\n\nPrivate to the first chat");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await open("one");
    assert.equal(await field.inputValue(), "");
    await open("two");
    assert.equal(await field.inputValue(), "Second chat\n\nPrivate to the first chat");
    assert.equal(await button(page, "Bring draft here").count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a send refused after changing chats restores only the original draft", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const open = transcript => push(page, { reset: true, transcript, items: [] });
    await open("one");
    await page.evaluate(() => {
      window.reply = a => a.method === "SendPrompt" ? new Promise((_, reject) => { window.reject = reject; }) : {};
    });
    await field.fill("First draft");
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => !!window.reject);
    await open("two");
    await field.fill("Later draft");
    await page.evaluate(() => window.reject("a menu is open"));
    assert.equal(await field.inputValue(), "Later draft");
    assert.doesNotMatch(await page.locator("#chat").innerText(), /a menu is open/);
    await open("one");
    assert.equal(await field.inputValue(), "First draft");
    assert.equal((await sent(page, "SendPrompt")).length, 1);
  });

  test(platform + ": a reload after a lost send never submits again or replaces a newer draft", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const start = { reset: true, transcript: "one", items: [item("ready", "text", { text: "Ready" })] };
    await push(page, start);
    await page.evaluate(() => {
      window.reply = action => {
        if (action.method === "SendPrompt") throw "The computer disconnected before sending a complete reply.";
        return {};
      };
    });
    const first = "Check the first build";
    await field.fill(first);
    await press(page, button(page, "Send"));
    await page.getByText("Connection lost. Check before sending again.", { exact: true }).waitFor();
    assert.equal((await sent(page, "SendPrompt")).length, 1);
    await field.fill("Keep the second draft");
    assert.ok(!await page.evaluate(text => Object.values(localStorage).some(value => value.includes(text)), first));

    await page.reload();
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    await push(page, start);
    assert.equal(await field.inputValue(), "Keep the second draft");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    const warning = page.getByText("A previous message may not have arrived.", { exact: true });
    await warning.waitFor({ timeout: 2200 });
    await press(page, button(page, "Review messages"));
    assert.equal(await page.locator("#chat .chat-list :focus").innerText(), "Ready");
    await push(page, { ...start, transcript: "two" });
    assert.ok(await warning.isHidden());
    assert.equal(await field.inputValue(), "");
    await push(page, start);
    assert.ok(await warning.isVisible());
    // A different message and a replay from before the send prove nothing.
    await push(page, { items: [item("other", "text", { role: "user", text: "Different" })] });
    await push(page, { ...start, items: [item("earlier", "text", { role: "user", text: first }), ...start.items] });
    assert.ok(await warning.isVisible());
    await push(page, start);
    // The host eventually confirms the first message. Only the second is editable.
    await push(page, { items: [item("first", "text", { role: "user", text: first })] });
    await warning.waitFor({ state: "hidden", timeout: 2200 });
    assert.equal(await page.getByText(first, { exact: true }).count(), 1);
    assert.equal(await field.inputValue(), "Keep the second draft");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": delivery follows the exact chat across switches without sending twice", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const current = { reset: true, transcript: "one", items: [item("old", "text", { role: "user", text: "Please check" })] };
    const reopen = async frame => {
      await press(page, button(page, "Terminal"));
      await page.evaluate(() => { window.chat = null; });
      await press(page, button(page, "Chat"));
      await page.waitForFunction(() => window.chat);
      await push(page, frame);
    };
    await push(page, current);
    await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.finish = r; }) : {}; });
    await field.fill("Please check");
    await press(page, button(page, "Send"));
    assert.equal(await page.getByText("Sending…", { exact: true }).count(), 1);
    await reopen(current);
    assert.equal(await field.inputValue(), "");
    await page.evaluate(() => window.finish({}));
    await page.getByText("Awaiting confirmation", { exact: true }).waitFor({ timeout: 3000 });
    await reopen({ ...current, transcript: "two" });
    assert.equal(await page.locator(".chat-sent .pending").count(), 0);
    await reopen(current);
    assert.equal(await page.locator(".chat-sent .pending").count(), 1);
    await reopen({ ...current, items: current.items.concat(item("seen", "text", { role: "user", text: "Please check" })) });
    assert.equal(await page.locator(".chat-sent .pending").count(), 0);
    assert.equal(await page.getByText("In chat", { exact: true }).count(), 1);
    await push(page, { items: [item("answer", "text", { text: "Done" })] });
    assert.equal(await page.getByText("In chat", { exact: true }).count(), 0);
    assert.equal((await sent(page, "SendPrompt")).length, 1);
  });
}

test("delivery after a lost connection stays uncertain until the transcript catches up", async t => {
  const page = await openSavedChat(t);
  await push(page, { reset: true, transcript: "same", items: [item("start", "text", { text: "Ready" })] });
  await page.evaluate(() => { window.reply = a => { if (a.method === "SendPrompt") throw "connection reset by peer"; return {}; }; });
  const field = page.getByRole("textbox", { name: "Message" });
  await field.fill("check build");
  await button(page, "Send").click();
  assert.equal(await field.inputValue(), "");
  assert.equal(await page.locator(".chat-receipt [role=status]").innerText(), "Connection lost. Check before sending again.");
  await push(page, { items: [item("u", "text", { role: "user", text: "check build" })] });
  assert.equal(await page.locator(".chat-receipt").count(), 0);
  assert.equal((await sent(page, "SendPrompt")).length, 1);
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": delivery accepts an omitted space after an attached image only", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "photos", items: [] });
    const field = page.getByRole("textbox", { name: "Message" });
    const photo = "Review this\n/tmp/moomux-uploads/screen-marked.png";
    const echo = (id, text) => push(page, { items: [item(id, "text", { role: "user", text })] });
    for (const prompt of ["Review this ", photo + " "]) {
      await field.fill(prompt);
      await press(page, button(page, "Send"));
    }
    await echo("other", "Review this");
    await echo("wrong", photo.replace("-marked", ""));
    const pending = page.locator(".chat-sent .pending");
    assert.equal(await pending.count(), 2);
    await echo("correct", photo);
    assert.equal(await pending.count(), 1);
    assert.equal(await pending.innerText(), "Review this");
    assert.equal((await sent(page, "SendPrompt")).length, 2);
  });
}

test("a refused message stays in the composer with the reason", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => { window.reply = a => { if (a.method === "SendPrompt") throw "Claude is showing a menu; answer it first"; return {}; }; });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("hi");
  await press(page, button(page, "Send"));
  await page.getByText("Claude is showing a menu; answer it first").waitFor();
  assert.equal(await box.inputValue(), "hi");
});

test("a menu shows as buttons while the session needs input, and a button presses its key", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  // The question tab (☐ Color) is the card's header chip, not part of the menu's text.
  assert.equal(await menu.locator("pre").textContent(), "Pick a color");
  assert.deepEqual(await menu.getByRole("button").allTextContents(),
    ["1. Red", "2. Green", "3. Type something.", "4. Chat about this", "Cancel"]);
  await press(page, button(page, "2. Green"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2"] } }]);
  await page.evaluate(() => window.publish("working"));
  await menu.waitFor({ state: "hidden" });
});

// A page nobody sees (a covered or minimized window, a phone app in the background) stops asking the
// core to read the pane every 1.5 s, and reads it again when it is back. The page's own `hidden` is
// replaced: neither engine's test browser hides a page.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: the menu stops reading the pane while the page is hidden`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
    await page.evaluate(() => window.publish("needs-input"));
    await page.locator("#chat .chat-menu").waitFor();
    const reads = () => sent(page, "Capture").then(list => list.length);
    await setPageVisible(page, false);
    const before = await reads();
    await page.waitForTimeout(2000); // Longer than one 1.5 s poll.
    assert.equal(await reads(), before, "no read while hidden");
    await setPageVisible(page, true);
    await page.waitForFunction(before => window.actions.filter(a => a.method === "Capture").length > before, before);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": a delayed capture cannot bring back a question answered on another device", async t => {
    const page = await openSavedChat(t, device);
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("Still editing");
    await page.evaluate(screen => {
      window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {};
      window.publish("needs-input");
      window.visible = shown => {
        Object.defineProperty(document, "hidden", { configurable: true, value: !shown });
        document.dispatchEvent(new Event("visibilitychange"));
      };
    }, screenAsk);
    const menu = page.locator("#chat .chat-menu");
    await menu.waitFor();
    // Two quick returns. The older capture finishes last, after the pane has moved on.
    await page.evaluate(() => {
      window.visible(false);
      window.reply = a => a.method === "Capture" ? new Promise(r => { window.earlier = r; }) : {};
      window.visible(true);
    });
    await page.waitForFunction(() => !!window.earlier);
    assert.ok(await menu.isHidden(), "wait for a current question before allowing an answer");
    await page.evaluate(() => {
      window.visible(false);
      window.reply = a => a.method === "Capture" ? new Promise(r => { window.later = r; }) : {};
      window.visible(true);
    });
    await page.waitForFunction(() => !!window.later);
    await page.evaluate(() => window.later({ screens: { 7: "Working" } }));
    await afterResize(page);
    await page.evaluate(screen => window.earlier({ screens: { 7: screen } }), screenAsk);
    await afterResize(page);
    assert.equal(await menu.getByRole("button").count(), 0);
    assert.equal(await draft.inputValue(), "Still editing");
    assert.deepEqual(await sent(page, "SendKeys"), []);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });
}

test("a plan's own numbered steps are not menu options; Next moves between questions", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPlan);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Yes, and use auto mode", "2. Yes, manually approve edits"]);
  assert.equal(await menu.locator("pre").textContent(), "Would you like to proceed?");
  // The questions show once the key is pressed.
  await page.evaluate(([plan, tabs]) => {
    window.reply = a => a.method === "Capture" ? { screens: { 7: window.pressed ? tabs : plan } } : (a.method === "SendKeys" && (window.pressed = true), {});
  }, [screenPlan, screenTabs]);
  await press(page, button(page, "1. Yes, and use auto mode"));
  await button(page, "Next").waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [✔] Cheese", "2. [ ] Ham", "3. Chat about this", "Next", "Cancel"]);
  await press(page, button(page, "Next"));
  await page.waitForFunction(() => (window.actions || []).filter(a => a.method === "SendKeys").length === 2);
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["1"], ["Tab"]]);
});

const screenPerm = "─────────────────\n Bash command\n Create an empty test file\n\n╌╌╌╌╌╌╌╌╌╌╌╌\n touch /tmp/x\n╌╌╌╌╌╌╌╌╌╌╌╌\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend\n────── claude-code-transcript-viewer ─\n";

test("a permission prompt shows its command without the dashed frame", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPerm);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.equal(await menu.locator("pre").textContent(), "Bash command\nCreate an empty test file\n\ntouch /tmp/x\n\nDo you want to proceed?");
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Yes", "2. No", "Cancel"]);
});

// The option that takes typed text gets a field in the chat: the arrows move
// Claude's cursor onto it, as only they focus it in a multi-select, and
// SendText types the answer there and presses Enter.
async function typeAnswer(page, option, text) {
  await press(page, button(page, option));
  const field = page.getByRole("textbox", { name: "Your answer" });
  await field.fill(text);
  await press(page, button(page, "Answer"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendText"));
}

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: an option that asks for typed text takes the answer in the chat`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
    await page.evaluate(() => window.publish("needs-input"));
    await typeAnswer(page, "3. Type something.", "Blue,\nplease");
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Down", "Down"] } }]);
    assert.deepEqual(await sent(page, "SendText"), [{ method: "SendText", args: { id: "7", key: "3", text: "Blue, please" } }]);
    assert.ok(await page.locator("#terminal").isHidden(), "the chat stays open");
  });
}

// A multi-select after a typed answer: its cursor sits on the Next row, where
// only Enter moves on.
const screenPets = "─────────────────\n  Ask  Pets ✔   Color   Submit\n\n  Which pets?\n    1. [✔] Cat\n           Cat\n    2. [ ] Dog\n           Dog\n" +
  "    3. [ ] Type something else\n  ❯    Next\n\n  ↑/↓ to navigate · Enter to confirm · Esc to cancel\n────── claude-code-transcript-viewer ─\n";

test("a multi-select with its cursor on Next keeps its menu: its typed option moves up to the field, and Next presses Enter", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPets);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [✔] Cat", "2. [ ] Dog", "3. [ ] Type something else", "Next", "Cancel"]);
  await typeAnswer(page, "3. [ ] Type something else", "a fish");
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Up"] } }]);
  assert.deepEqual(await sent(page, "SendText"), [{ method: "SendText", args: { id: "7", key: "3", text: "a fish" } }]);
  await page.waitForFunction(() => !document.querySelector("#chat .chat-menu button:disabled"));
  await press(page, button(page, "Next"));
  await page.waitForFunction(() => (window.actions || []).filter(a => a.method === "SendKeys").length === 2);
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["Up"], ["Enter"]]);
});

const screenSubmit = "─────────────────\n  Ask · Pets\n\n  Which pets?\n    1. [ ] Cat\n    2. [ ] Dog\n    3. [✔] Red fox\n" +
  "  ❯    Submit\n\n  ↑/↓ to navigate · enter to confirm · esc to cancel\n";

test("Next moves from a checked option to Submit without confirming it", async t => {
  const page = await openSavedChat(t);
  const choices = screenSubmit.replace("  ❯    Submit", "       Submit").replace("    1.", "  ❯ 1.").replace("enter to confirm", "space to toggle");
  await page.evaluate(([choices, submit]) => {
    let screen = choices;
    window.reply = a => {
      if (a.method === "Capture") return { screens: { 7: screen } };
      if (a.method === "SendKeys") screen = submit;
      return {};
    };
    window.publish("needs-input");
  }, [choices, screenSubmit]);
  await button(page, "Next").waitFor({ timeout: 4000 });
  await press(page, button(page, "Next"));
  await button(page, "Submit").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Tab"] } }]);
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a multi-select keeps Submit after a typed answer and waits for a tap`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(screen => {
      window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {};
      window.publish("needs-input");
    }, screenSubmit);
    const menu = page.locator("#chat .chat-menu");
    await menu.waitFor({ timeout: 4000 });
    assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [ ] Cat", "2. [ ] Dog", "3. [✔] Red fox", "Submit", "Cancel"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
    await press(page, button(page, "Submit"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Enter"] } }]);
  });
}

test("with a core too old to type an answer, the typed option opens the terminal", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => {
    window.reply = a => { if (a.method === "SendText") throw 'unknown method "SendText"'; return a.method === "Capture" ? { screens: { 7: screen } } : {}; };
  }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await typeAnswer(page, "3. Type something.", "Blue");
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("chatSessions"))), ["fixture.invalid|7"]);
});

test("a late answer error cannot switch a different chat to Terminal", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(screen => {
    window.reply = a => {
      if (a.method === "Capture") return { screens: { 7: screen } };
      if (a.method === "SendText") return new Promise((_, reject) => {
        window.unsupported = () => reject('unknown method "SendText"');
      });
      return {};
    };
    window.publish("needs-input");
  }, screenAsk);
  await typeAnswer(page, "3. Type something.", "Blue");
  const chat = await openCodex(page, { saved: true });
  await chat.getByText(/Only the failed file/).waitFor();
  await page.evaluate(() => window.unsupported());
  await afterResize(page);
  assert.ok(!(await calls(page)).includes("attach"));
  assert.ok(await chat.getByText(/Only the failed file/).isVisible());
});

test("a menu that changed on screen since it was drawn shows again instead of taking the key", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await button(page, "2. Green").waitFor();
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPerm);
  await press(page, button(page, "2. Green"));
  await button(page, "2. No").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), []);
});

test("while Claude works, the chat says so and counts the time", async t => {
  const page = await openApp(t);
  await openChat(page);
  const busy = page.locator("#chat .chat-busy");
  await page.evaluate(() => window.publish("done"));
  await busy.waitFor({ state: "hidden" });
  await page.clock.install();
  await page.evaluate(() => window.publish("working"));
  await busy.waitFor();
  assert.match(await busy.getByRole("status").textContent(), /^Working · \ds$/);
  // The eye gets a cow word for the turn instead, kept while the time ticks.
  const shown = busy.locator(".chat-busy-text");
  assert.equal(await shown.getAttribute("aria-hidden"), "true");
  const [, word] = /^(.+)… · \ds$/.exec(await shown.textContent());
  assert.match(word, /^(Mooing|Grazing|Ruminating|Chewing the cud|Moo-ving along|Udderly busy|Churning|Milking it|Herding tokens|Pasteurizing|Mooditating|Cowculating|Moosing|Hoofing it|Bovinating|Cud-crunching)$/);
  await page.clock.runFor(1000);
  assert.match(await busy.getByRole("status").textContent(), /· [1-9]s$/);
  assert.match(await shown.textContent(), new RegExp(`^${word}… · [1-9]s$`));
  await page.evaluate(() => window.publish("done"));
  await busy.waitFor({ state: "hidden" });
});

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: the busy line does not cover the last message`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(() => window.publish("done"));
    const busy = page.locator("#chat .chat-busy");
    await busy.waitFor({ state: "hidden" });
    await push(page, { reset: true, more: false, items: Array.from({ length: 40 }, (_, i) => item(`a:${i}`, "text", { text: `message ${i}` })) });
    await page.locator("#chat").getByText("message 39").waitFor();
    // A frame is drawn before the line shows, as in the app; the composer's
    // ResizeObserver compares sizes between drawn frames.
    const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await frames();
    await page.evaluate(() => window.publish("working"));
    await busy.waitFor();
    await frames();
    const covered = await page.evaluate(() => {
      const last = [...document.querySelectorAll("#chat .chat-msg")].at(-1).getBoundingClientRect();
      return last.bottom - document.querySelector("#chat .chat-foot").getBoundingClientRect().top;
    });
    assert.ok(covered <= 0, `the composer covers ${covered}px of the last message`);
  });
}

test("a sent message shows Sending, then Working before the session's state catches up", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.sent = r; }) : {}; });
  await page.evaluate(() => window.publish("done"));
  const busy = page.locator("#chat .chat-busy");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("go");
  await box.press("Enter");
  await page.waitForFunction(() => document.querySelector("#chat .chat-busy [role=status]")?.textContent === "Sending");
  await page.evaluate(() => window.sent({}));
  await page.waitForFunction(() => /^Working/.test(document.querySelector("#chat .chat-busy [role=status]").textContent));
  await page.evaluate(() => { window.publish("working"); window.publish("done"); });
  await busy.waitFor({ state: "hidden" });
});

// Escape stops Claude as it does from the terminal. A phone without a
// keyboard taps Stop. Both ask the core to Interrupt, which presses Escape
// only while Claude works: SendKeys refuses while Claude's input box shows.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: Escape or Stop interrupts Claude while it works`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    const stops = () => sent(page, "Interrupt").then(list => list.map(a => a.args));
    const stop = { id: "7" };
    await page.evaluate(() => window.publish("done"));
    await page.locator("#chat .chat-busy").waitFor({ state: "hidden" });
    // Idle, a second Escape would open the pane's rewind list out of sight.
    await box.press("Escape");
    assert.deepEqual(await stops(), []);
    await page.evaluate(() => window.publish("working"));
    // A popup that takes Escape keeps it.
    await page.evaluate(() => document.addEventListener("keydown", e => e.preventDefault(), { capture: true, once: true }));
    await box.press("Escape");
    assert.deepEqual(await stops(), []);
    await box.press("Escape");
    assert.deepEqual(await stops(), [stop]);
    await press(page, button(page, "Stop"));
    await page.waitForFunction(() => window.actions.filter(a => a.method === "Interrupt").length === 2);
    assert.deepEqual(await stops(), [stop, stop]);
    assert.deepEqual(await sent(page, "SendKeys"), [], "no keys pressed while Claude works");
    await page.evaluate(() => window.publish("done"));
    await button(page, "Stop").waitFor({ state: "hidden" });
  });
}

test("Escape cancels a menu the session waits on, as in the terminal", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await button(page, "Cancel").waitFor();
  await page.getByRole("textbox", { name: "Message" }).press("Escape");
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Escape"] } }]);
  assert.deepEqual(await sent(page, "Interrupt"), [], "Interrupt refuses while a menu shows");
});

// A question whose options have previews: Claude Code draws the focused
// option's preview in a box to the right of the options, on the same lines.
const screenPreview = "─────────────────\n←  ☐ Diff style  ☐ Next  ✔ Submit  →\n\nWhich diff style should your viewer use?\n\n" +
  "❯ 1. Unified                      ┌──────────────────┐\n  2. Side by side                 │ def total(items): │\n" +
  "                                  │ return t         │\n                                  └──────────────────┘\n\n" +
  "                                  Notes: press n to add notes\n\n─────────────────\n  Chat about this\n\n" +
  "Enter to select · ↑/↓ to navigate · n to add notes · Tab to switch questions · Esc to\ncancel\n────── write-hi-plan-test ─\n";

test("options with a preview box beside them show only their own labels", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPreview);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Unified", "2. Side by side", "Next", "Cancel"]);
  // The question tabs are left out: the card shows the header.
  assert.equal(await menu.locator("pre").textContent(), "Which diff style should your viewer use?");
  // There a digit only moves the cursor; Enter picks.
  await press(page, button(page, "2. Side by side"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2", "Enter"] } }]);
});

async function attachScreenshot(page, pauseUpload = false) {
  await page.evaluate(pause => {
    window.reply = async a => {
      if (a.method !== "SaveFile") return {};
      if (pause) {
        pause = false;
        await new Promise(resolve => { window.finishUpload = resolve; });
      }
      return { path: "/tmp/moomux-uploads/" + a.args.name };
    };
  }, pauseUpload);
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 860; c.height = 466;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#f3f5fa"; ctx.fillRect(0, 0, 860, 466);
    ctx.fillStyle = "#fff"; ctx.fillRect(46, 38, 768, 382);
    ctx.fillStyle = "#1e293b"; ctx.font = "bold 34px system-ui"; ctx.fillText("File uploads", 86, 115);
    ctx.font = "26px system-ui";
    ["design.png", "notes.txt", "preview.png"].forEach((name, i) => {
      ctx.fillStyle = "#edf1f7"; ctx.fillRect(76, 151+i*82, 697, 2);
      ctx.fillStyle = "#26334b"; ctx.fillText(name, 86, 205+i*82);
      ctx.fillStyle = i === 1 ? "#a85306" : "#116954"; ctx.fillText(i === 1 ? "Retrying" : "Complete", 590, 205+i*82);
    });
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#chat input[type=file]").setInputFiles({ name: "uploads.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  if (pauseUpload) {
    await page.waitForFunction(() => window.finishUpload, null, { timeout: 4000 });
    assert.equal(await button(page, "Mark up uploads.png").count(), 0);
    assert.ok(await button(page, "Uploading uploads.png").isDisabled());
    await page.evaluate(() => window.finishUpload());
  }
  await button(page, "Mark up uploads.png").waitFor({ timeout: 4000 });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": mark up an attachment, undo and save an annotated copy in the draft", async t => {
    const page = await openApp(t, { device, csp: true });
    await openChat(page);
    const message = page.getByRole("textbox", { name: "Message" });
    await message.fill("Check this");
    await attachScreenshot(page, true);
    const draft = await message.inputValue();
    assert.equal(draft, "Check this /tmp/moomux-uploads/uploads.png ");
    const edit = button(page, "Mark up uploads.png");
    assert.match(await edit.innerText(), /In draft/);
    await press(page, edit);
    const area = page.getByRole("dialog", { name: "Mark up screenshot" }).locator("canvas");
    const save = button(page, "Use in draft");
    assert.match(await page.locator(".chat-markup").innerText(), /original is already uploaded/);
    await area.waitFor();
    assert.ok(await save.isDisabled());
    await press(page, area);
    await press(page, button(page, "Undo"));
    assert.ok(await save.isDisabled());
    await press(page, button(page, "Cancel"));
    assert.equal(await message.inputValue(), draft);
    assert.equal((await sent(page, "SaveFile")).length, 1);
    await press(page, edit);
    await press(page, area);
    await press(page, save);
    await area.waitFor({ state: "hidden", timeout: 4000 });
    assert.equal(await message.inputValue(), "Check this /tmp/moomux-uploads/uploads-marked.png ");
    const saves = await sent(page, "SaveFile");
    assert.equal(saves.length, 2);
    const pixel = await page.evaluate(async data => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      ctx.drawImage(img, -img.width / 2 + 8, -img.height / 2);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }, saves[1].args.data);
    assert.ok(pixel[0] > pixel[1] * 1.4, "the exported image includes the red mark");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });
}

test("a markup save failure keeps the attachment, draft and marks for retry", async t => {
  const page = await openSavedChat(t);
  await attachScreenshot(page);
  await press(page, button(page, "Mark up uploads.png"));
  const canvas = page.locator(".chat-markup canvas");
  await canvas.waitFor();
  await canvas.press("ArrowRight");
  await canvas.press("Enter");
  await page.evaluate(() => { window.reply = a => { if (a.method === "SaveFile") throw "Offline"; return {}; }; });
  await button(page, "Use in draft").click();
  await page.getByText(/Couldn’t save the copy/).waitFor({ timeout: 2500 });
  assert.equal(await page.locator("#chat textarea").inputValue(), "/tmp/moomux-uploads/uploads.png ");
  assert.ok(await button(page, "Undo").isEnabled());
  await page.keyboard.press("Escape");
  await canvas.waitFor({ state: "hidden" });
  assert.deepEqual(await sent(page, "SendPrompt"), []);
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Stop offers the interrupted message without sending or replacing a newer edit", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [item("first", "text", { role: "user", text: "Wait for me" })] });
    await page.evaluate(() => {
      window.publish("working", undefined, { chat: "interactive" });
      window.pending = { text: "Wait for me", token: "revision-1" };
      window.reply = ({ method, args }) => {
        if (method === "Interrupt") window.publish("done", undefined, { chat: "interactive" });
        if (method === "PendingPrompt") {
          if (!args.token) return window.pending;
          if (args.token !== window.pending.token) throw "the prompt changed; check it again";
          window.pending = {};
        }
        return { ok: true };
      };
    });
    const field = page.getByRole("textbox", { name: "Message" });
    const preview = page.getByRole("region", { name: "Unsent message" });
    await field.fill("Start another check");
    await press(page, button(page, "Stop"));
    await preview.getByText("Wait for me", { exact: true }).waitFor({ timeout: 2400 });
    if (device.isMobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await press(page, button(page, "Find in chat"));
      await page.getByRole("searchbox", { name: "Find in chat" }).fill("Wait");
      await resizeVisualViewport(page, 332);
      await afterResize(page);
      assert.ok(await page.locator(".chat-scroll").evaluate(el => el.clientHeight > 110));
      assert.ok(await preview.isHidden());
      await press(page, button(page, "Go to message"));
      await resizeVisualViewport(page);
      await page.setViewportSize(device.viewport);
      assert.ok(await preview.isVisible());
      assert.equal(await field.inputValue(), "Start another check");
    }
    assert.deepEqual((await sent(page, "PendingPrompt")).map(a => a.args), [{ id: "7", transcript: "one" }]);
    assert.ok(await button(page, "Send").isDisabled());
    await page.evaluate(() => { window.pending = { text: "Wait for a review", token: "revision-2" }; });
    await press(page, button(page, "Set aside"));
    await preview.getByText("Wait for a review", { exact: true }).waitFor({ timeout: 2000 });
    assert.equal(await field.inputValue(), "Start another check");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await press(page, button(page, "Set aside"));
    await button(page, "Restore").waitFor({ timeout: 2000 });
    assert.equal(await field.inputValue(), "Start another check");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.deepEqual((await sent(page, "PendingPrompt")).filter(a => a.args.token).map(a => a.args), [
      { id: "7", transcript: "one", token: "revision-1" }, { id: "7", transcript: "one", token: "revision-2" },
    ]);
    await press(page, button(page, "Send"));
    await press(page, button(page, "Restore"));
    assert.equal(await field.inputValue(), "Wait for a review");
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["Start another check"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
    assert.equal((await sent(page, "Interrupt")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a folded paste stays in Claude and cannot be copied as a placeholder", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [] });
    await page.evaluate(() => {
      window.publish("working", undefined, { chat: "interactive" });
      window.reply = ({ method, args }) => {
        if (method === "Interrupt") window.publish("done", undefined, { chat: "interactive" });
        if (method === "PendingPrompt" && !args.token)
          return { text: "[Pasted text #2 +3 lines]", token: "version", stash_only: true };
        return { ok: true };
      };
    });
    const field = page.getByRole("textbox", { name: "Message" });
    await field.fill("Next question");
    await press(page, button(page, "Stop"));
    const stash = button(page, "Keep in Claude");
    await stash.waitFor({ timeout: 2000 });
    assert.equal(await button(page, "Add to draft").count(), 0);
    await press(page, stash);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal(await button(page, "Restore").count(), 0);
    assert.equal(await field.inputValue(), "Next question");
    await press(page, button(page, "Send"));
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["Next question"]);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a blocked send offers both texts for editing and never retries automatically", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "new", items: [] });
    await page.evaluate(() => {
      window.publish("done", undefined, { chat: "interactive" });
      window.reply = ({ method, args }) => {
        if (method === "SendPrompt") throw "the terminal's prompt has typed text; send or clear it there first";
        if (method === "PendingPrompt" && !args.token) return { text: "Previous message", token: "revision" };
        return { ok: true };
      };
    });
    const field = page.getByRole("textbox", { name: "Message" });
    await field.fill("Keep this draft");
    await press(page, button(page, "Send"));
    const add = button(page, "Add to draft");
    await add.waitFor({ timeout: 2400 });
    assert.equal(await field.inputValue(), "Keep this draft");
    await press(page, add);
    await page.waitForFunction(() => document.querySelector("#chat textarea")?.value.includes("Previous message"));
    assert.equal(await field.inputValue(), "Keep this draft\n\nPrevious message");
    assert.equal(await page.locator(".chat-msg.failed").count(), 0);
    assert.equal((await sent(page, "SendPrompt")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a fast reply or a single Stop ends optimistic activity without a working snapshot", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [] });
    await page.evaluate(() => {
      window.publish("done");
      window.reply = a => {
        if (a.method === "SendPrompt" && a.args.prompt === "Rejected follow-up") throw "Prompt already has text";
        if (a.method === "SendPrompt") return new Promise(resolve => { window.ack = resolve; });
        if (a.method === "Interrupt") return new Promise(resolve => { window.stopped = resolve; });
        return {};
      };
    });
    const field = page.getByRole("textbox", { name: "Message" });
    const stop = button(page, "Stop");
    const busy = page.locator("#chat .chat-busy");
    const start = async text => {
      await field.fill(text);
      await press(page, button(page, "Send"));
      await page.waitForFunction(() => !!window.ack);
    };
    const acknowledge = () => page.evaluate(() => { window.ack({}); window.ack = null; });
    for (const early of [true, false]) {
      const prompt = early ? "First check" : "Second check";
      await start(prompt);
      if (!early) {
        await acknowledge();
        await stop.waitFor();
        await push(page, { items: [item("other", "text", { text: "A reply from another turn." })] });
        assert.ok(await stop.isVisible());
      }
      await push(page, { items: [item("q-" + prompt, "text", { role: "user", text: prompt }),
        item("a-" + prompt, "text", { text: "Finished " + prompt })] });
      if (early) await acknowledge();
      await busy.waitFor({ state: "hidden", timeout: 1800 });
    }
    // A refused follow-up must not revive the completed turn's Stop button.
    await field.fill("Rejected follow-up");
    await press(page, button(page, "Send"));
    await page.getByRole("alert").filter({ hasText: "Prompt already has text" }).first().waitFor();
    assert.ok(await busy.isHidden(), "a rejected follow-up must not show Stop");
    assert.equal(await field.inputValue(), "Rejected follow-up");

    await start("Long check");
    await acknowledge();
    await press(page, stop);
    await page.waitForFunction(() => !!window.stopped);
    await field.press("Escape");
    assert.equal((await sent(page, "Interrupt")).length, 1);
    await page.evaluate(() => window.stopped({}));
    await busy.waitFor({ state: "hidden", timeout: 1800 });
    await field.press("Escape");
    assert.equal((await sent(page, "Interrupt")).length, 1);

    // Claude may restore the interrupted prompt. Keep the new draft and
    // never try to clear the other input or send it on the user's behalf.
    await page.evaluate(() => {
      window.reply = action => {
        if (action.method === "SendPrompt") throw "the terminal's prompt has typed text; send or clear it there first";
        return {};
      };
    });
    await field.fill("Next task");
    await press(page, button(page, "Send"));
    await page.getByRole("alert").filter({ hasText: "prompt has typed text" }).first().waitFor();
    assert.equal(await field.inputValue(), "Next task");
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt),
      ["First check", "Second check", "Rejected follow-up", "Long check", "Next task"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a draft waits for the last upload and the answer before Send", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const send = button(page, "Send");
    await page.evaluate(screen => {
      window.uploads = {};
      window.reply = a => {
        if (a.method === "Capture") return { screens: { 7: screen } };
        if (a.method === "SaveFile") return new Promise(resolve => {
          window.uploads[a.args.name] = () => resolve({ path: "/tmp/" + a.args.name });
        });
        return {};
      };
    }, screenAsk);
    await field.fill("Compare ");
    const pick = async (name, mimeType) => {
      await page.locator("#chat input[type=file]").setInputFiles({ name, mimeType, buffer: Buffer.from("example") });
      await page.waitForFunction(name => window.uploads[name], name);
    };
    const blocked = async () => {
      assert.ok(await send.isDisabled());
      // Exercise the form submission path too. Disabling the button alone cannot guard Enter.
      await field.evaluate(el => el.form.requestSubmit());
      assert.deepEqual(await sent(page, "SendPrompt"), []);
    };
    await pick("photo.png", "image/png");
    await pick("notes.txt", "text/plain");
    await blocked();
    await page.evaluate(() => window.uploads["photo.png"]());
    await page.waitForFunction(() => document.querySelector("#chat textarea").value.includes("photo.png"));
    await blocked();
    await page.evaluate(() => window.uploads["notes.txt"]());
    await page.waitForFunction(() => document.querySelector("#chat textarea").value.includes("notes.txt"));
    assert.ok(await send.isEnabled());
    const draft = await field.inputValue();
    assert.match(draft, /^Compare .*photo\.png .*notes\.txt/);
    await page.evaluate(() => window.publish("needs-input"));
    await button(page, "2. Green").waitFor();
    await field.fill(draft + "after the change");
    await blocked();
    await press(page, button(page, "2. Green"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    // The session can still need free-form input after the menu closes.
    await page.evaluate(() => { window.reply = a => a.method === "Capture" ? { screens: { 7: "Ready" } } : {}; });
    await button(page, "2. Green").waitFor({ state: "hidden" });
    assert.ok(await send.isEnabled());
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await press(page, send);
    assert.deepEqual(await sent(page, "SendPrompt"), [{ method: "SendPrompt", args: { id: "7", prompt: draft + "after the change" } }]);
    assert.equal(await field.inputValue(), "");
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

test("an attached file's path goes into the message", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-uploads/notes.txt" } : {}; });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("read ");
  await page.locator("#chat input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.waitForFunction(() => document.querySelector("#chat textarea").value.includes("/tmp/moomux-uploads/notes.txt"));
  assert.equal(await box.inputValue(), "read /tmp/moomux-uploads/notes.txt ");
  assert.equal((await sent(page, "SaveFile"))[0].args.name, "notes.txt");
});

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a pasted image goes into the message and shows as a thumbnail until its path is removed`, async t => {
    // Under the app's real CSP, which loads images from data: but not blob:.
    const page = await openApp(t, { device, csp: true });
    await openChat(page);
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-uploads/image.png" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("look at ");
    await box.evaluate(el => {
      // A 1x1 PNG, as a screenshot copied to the clipboard.
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([png], "image.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector("#chat .chat-thumb[data-path]"));
    assert.equal(await box.inputValue(), "look at /tmp/moomux-uploads/image.png ");
    assert.equal((await sent(page, "SaveFile"))[0].args.name, "image.png");
    const shown = () => page.waitForFunction(() => document.querySelector("#chat .chat-thumb img")?.naturalWidth === 1, null, { timeout: 5000 });
    await shown();
    // The thumbnail comes back with the unsent message.
    await leaveChatAndComeBack(page, device);
    assert.equal(await box.inputValue(), "look at /tmp/moomux-uploads/image.png ");
    await shown();
    assert.equal(await page.locator("#chat .chat-thumb").count(), 1);
    await box.fill("look at nothing");
    assert.equal(await page.locator("#chat .chat-thumb").count(), 0);
  });
}

const focused = page => page.evaluate(() => document.activeElement === document.querySelector("#chat textarea"));
const blur = page => page.evaluate(() => document.activeElement.blur());
const clickItems = [item("a:1", "tool_call", { tool: "Bash", tool_id: "f1", text: '{"command":"gh pr create --title x","description":"Open the PR"}' }),
  { ...item("r:1", "tool_result", { tool_id: "f1", text: "https://github.com/o/r/pull/42\n" }), role: "user" },
  item("a:0", "text", { text: "hello from claude" })];

for (const [platform, desktop] of desktops) test(`${platform}: a click in the chat puts the cursor in the message box, except on a link, a control or a selection`, async t => {
  const page = await openSavedChat(t, desktop);
  await push(page, { reset: true, more: false, items: clickItems });
  const chat = page.locator("#chat");
  const message = chat.getByText("hello from claude");
  await message.click();
  assert.equal(await focused(page), true, "a click on a message");
  await blur(page);
  await chat.getByRole("link", { name: "Pull request #42" }).click();
  assert.equal(await focused(page), false, "a link opens instead");
  assert.ok((await calls(page)).includes("open_external_url"));
  await chat.locator(".chat-steps > summary").click();
  assert.equal(await focused(page), false, "a fold opens instead");
  // Dragging across a message selects its text to copy, and keeps it.
  const at = await message.boundingBox();
  await page.mouse.move(at.x + 1, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width - 1, at.y + at.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => getSelection().toString()), "hello from claude");
  assert.equal(await focused(page), false, "a selection stays");
});

for (const [platform, phone] of phones) {
  test(`${platform}: only a tap on empty chat space raises the keyboard`, async t => {
    const page = await openApp(t, { device: phone, chatOn: true });
    await press(page, page.getByRole("button", { name: "Lens: working" }));
    await page.waitForFunction(() => window.chat);
    await push(page, { reset: true, more: false, items: clickItems });
    const chat = page.locator("#chat");
    await chat.getByText("hello from claude").tap();
    assert.equal(await focused(page), false, "a tap on a message leaves the keyboard down");
    await chat.getByRole("link", { name: "Pull request #42" }).tap();
    assert.equal(await focused(page), false, "a link opens instead");
    await chat.tap({ position: { x: 4, y: 4 } });
    assert.equal(await focused(page), true, "a tap on empty space");
  });
}

// A long question fills the menu. With the keyboard up (a short window on the
// Mac), the field for a typed answer and the message box stay in sight.
for (const [platform, device] of [...phones, ["Mac", mac]]) {
  test(`${platform}: a long question leaves the answer field and the message box above the keyboard`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const long = screenAsk.replace("Pick a color", Array.from({ length: 30 }, (_, i) => `Line ${i} of a long question`).join("\n"));
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, long);
    await page.evaluate(() => window.publish("needs-input"));
    await press(page, button(page, "3. Type something."));
    const visible = device.isMobile ? 474 : 500;
    if (device.isMobile) await resizeVisualViewport(page, visible);
    else await page.setViewportSize({ ...device.viewport, height: visible });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const selector of ["#chat .chat-menu-answer input", "#chat .chat-compose textarea"]) {
      const shown = await page.locator(selector).evaluate((el, visible) => {
        const r = el.getBoundingClientRect();
        return r.bottom <= visible && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }, visible);
      assert.ok(shown, `${selector} is in sight`);
    }
  });
}

// iPhone only (Native on the parity page): WebKit puts a form strip, ˄ ˅ ✓, above
// the keyboard. phone_navigation.m runs this focus report in the page and hides
// the strip while it reports true. Android and the Mac draw no such strip.
test("iPhone: the chat's message box gets no form strip above the keyboard; other fields keep it", async t => {
  const objc = await readFile(new URL("../src-tauri/src/phone_navigation.m", import.meta.url), "utf8");
  const block = objc.slice(objc.indexOf('NSString *source = @"(() => {"'), objc.indexOf('"})();";') + 8);
  const report = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]).join("");
  const page = await openApp(t, { device: phones[0][1] });
  await openChat(page);
  await page.evaluate(() => {
    window.bare = [];
    window.webkit = { messageHandlers: { moomuxTerminalAccessory: { postMessage: m => typeof m === "boolean" && window.bare.push(m) } } };
    document.body.append(Object.assign(document.createElement("input"), { id: "other-field" }));
  });
  await page.addScriptTag({ content: report });
  const strip = async selector => {
    await page.locator(selector).focus();
    await page.evaluate(() => new Promise(queueMicrotask));
    return !await page.evaluate(() => window.bare.at(-1));
  };
  assert.equal(await strip("#chat textarea"), false, "the message box");
  assert.equal(await strip("#other-field"), true, "a field outside the chat");
});

for (const [platform, phone] of phones) {
  test(`${platform}: +/−, More and Chat make one pill over the terminal`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage(phone);
    await installDemoBrowser(page);
    await page.goto(appUrl);
    await openPhoneRowDetails(page, "Compare terminal renderers");
    await button(page, "Attach terminal").tap();
    await page.locator(".xterm-rows span").first().waitFor();
    const look = id => page.locator(`#${id}`).evaluate(el => {
      const s = getComputedStyle(el), box = el.getBoundingClientRect();
      return { radius: s.borderRadius, left: s.borderLeftWidth, right: s.borderRightWidth, x: box.left, end: box.right };
    });
    const [changes, more, chat] = [await look("pane-changes"), await look("manage"), await look("view-toggle")];
    assert.deepEqual([changes.radius, changes.right], ["24px 0px 0px 24px", "0px"]);
    assert.deepEqual([more.radius, more.left, more.right], ["0px", "0px", "0px"]);
    assert.deepEqual([chat.radius, chat.left], ["0px 24px 24px 0px", "0px"]);
    assert.deepEqual([more.x, chat.x], [changes.end, more.end], "the segments touch");
  });
}

const many = n => Array.from({ length: n }, (_, i) => item(`a:${i}`, "text", { text: `message ${i}` }));
// The first frame measures the resized scroll area. The next frame sees
// the scroll position applied by ResizeObserver, even under load.
const afterResize = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

for (const [platform, device] of phones) {
  test(platform + ": narrowing Chat keeps the name and both lines of the draft above the keyboard", async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => window.publish("done", [{ id: "7", project: "Test", name: "Review Chat on phones", worktree_path: "/w" }],
      { chat: "interactive", quip: "All clear" }));
    await push(page, { reset: true, transcript: "one", items: [item("a", "text", { text: "Ready" })] });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("Check the menu instead.");
    await page.setViewportSize({ width: 320, height: 568 });
    await resizeVisualViewport(page, 314);
    await afterResize(page);
    assert.ok(await box.evaluate(el => el.scrollHeight <= el.clientHeight + 1), "the draft should grow after a resize");
    assert.ok(await page.locator("#title").evaluate(el => el.clientWidth >= 100 && el.scrollHeight <= el.clientHeight + 1));
    assert.ok(await box.evaluate(el => el.getBoundingClientRect().bottom <= 314));
    assert.ok(await page.locator("#chat .chat-scroll").evaluate(el => el.clientHeight > 40));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Find in chat previews matches without losing a draft or reading position", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true, macMenu: platform === "Mac" });
    if (device.isMobile) await page.setViewportSize({ width: 320, height: 680 });
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    const find = button(page, "Find in chat");
    assert.ok(await find.isHidden());
    const items = many(50);
    items[3].text = "Ship **v2.0** after review.";
    items[8].text = "Can we ship v2.0? Ship v2.0!";
    items[8].role = "user";
    const reset = { reset: true, transcript: "first", more: true, before: "older", items };
    await push(page, reset);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("Keep this draft");
    const origin = page.getByText("message 25", { exact: true });
    await afterResize(page);
    await origin.evaluate(el => el.scrollIntoView({ block: "center" }));
    await button(page, "Scroll to latest").waitFor();
    const before = (await origin.boundingBox()).y;
    assert.ok(await find.isVisible());
    if (device.isMobile) await press(page, find);
    else if (platform === "Mac") {
      assert.equal(await page.evaluate(() => window.menu.actions.find), "chat");
      assert.ok(await page.evaluate(() => window.moomuxSessionCommand("find", window.menu.revision)));
    } else await page.keyboard.press("Control+f");
    const input = page.getByRole("searchbox", { name: "Find in chat" });
    await input.waitFor({ timeout: 2000 });
    assert.ok(await input.evaluate(el => el === document.activeElement));
    const bar = page.locator(".chat-find");
    await input.fill("ship v2.0");
    const count = text => bar.getByText(text, { exact: true }).waitFor({ timeout: 2000 });
    await count("1 of 3");
    assert.ok(await bar.getByText("Loaded messages only").isVisible());
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    const expectVisible = text => page.waitForFunction(text => {
      const [match] = CSS.highlights.get("chat-current");
      const bounds = match.getBoundingClientRect();
      const view = document.querySelector(".chat-scroll").getBoundingClientRect();
      return match.toString() === text && bounds.top >= view.top && bounds.bottom <= view.bottom;
    }, text, { timeout: 2000 });
    await expectVisible("Ship v2.0");
    if (device.isMobile) {
      await resizeVisualViewport(page, 332);
      await page.locator("html.docked-keyboard").waitFor({ state: "attached" });
      assert.ok(await page.locator(".chat-scroll").evaluate(el => el.clientHeight > 110));
      await expectVisible("Ship v2.0");
      await resizeVisualViewport(page);
      await page.locator("html.docked-keyboard").waitFor({ state: "detached" });
    }
    await press(page, button(page, "Previous match"));
    await count("3 of 3");
    await input.press("Enter");
    await count("1 of 3");
    await press(page, button(page, "Next match"));
    await count("2 of 3");
    await expectVisible("ship v2.0");
    await push(page, { items: [item("more", "text", { text: "Ship v2.0" })] });
    await count("2 of 4");
    await expectVisible("ship v2.0");
    assert.deepEqual(await sent(page, "ConversationHistory"), []);
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "ConversationHistory") return {};
        if (a.args.before === "older") return { more: true, before: "oldest", items: [
          { id: "early", role: "user", kind: "text", text: "Ship v2.0 on Friday" },
        ] };
        return { items: [{ id: "first", role: "assistant", kind: "text", text: "Test on Wednesday" }] };
      };
    });
    await press(page, button(page, "Load earlier messages"));
    await count("3 of 5");
    await expectVisible("ship v2.0");
    await input.fill("Wednesday");
    await count("No matches");
    assert.equal(await button(page, "Load earlier messages").count(), 0);
    assert.equal((await sent(page, "ConversationHistory")).length, 1);
    await press(page, button(page, "Load earlier"));
    await count("1 of 1");
    await expectVisible("Wednesday");
    assert.equal(await bar.locator("small").count(), 0);
    await input.fill("Copy");
    await count("No matches");
    assert.ok(await button(page, "Next match").isDisabled());
    await input.fill("ship v2.0");
    await count("1 of 5");
    // Escape must never interrupt a turn, even after a click left the search field.
    await input.evaluate(el => el.blur());
    await page.keyboard.press("Escape");
    assert.deepEqual(await sent(page, "Interrupt"), []);
    assert.deepEqual(await sent(page, "SendKeys"), []);
    await input.waitFor({ state: "hidden", timeout: 1500 });
    const after = (await origin.boundingBox()).y;
    assert.ok(Math.abs(after - before) < 2, `starting message moved from ${before} to ${after}`);
    assert.equal(await box.inputValue(), "Keep this draft");
    assert.equal(await page.evaluate(() => CSS.highlights.has("chat-current")), false);
    assert.equal((await sent(page, "ConversationHistory")).length, 2);

    // Even at the end, a reply received during a search must not replace the
    // message the reader left when they opened Find.
    await page.locator(".chat-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await afterResize(page);
    const last = page.locator('[data-chat-id="more"]');
    const end = (await last.boundingBox()).y;
    await press(page, find);
    await input.fill("Wednesday");
    await count("1 of 1");
    await push(page, { items: many(54).slice(50) });
    await press(page, button(page, "Cancel"));
    await afterResize(page);
    assert.ok(Math.abs((await last.boundingBox()).y - end) < 2, "return to the old end of the chat");
    assert.ok(await button(page, "Scroll to latest").isVisible());
    assert.ok(!(await calls(page)).includes("attach"));
    if (!device.isMobile) {
      await button(page, "Find a session").click();
      await page.locator("#search").waitFor();
      if (platform === "Mac") {
        assert.equal(await page.evaluate(() => window.menu.actions.find), true);
        assert.ok(await page.evaluate(() => window.moomuxSessionCommand("find", window.menu.revision)));
      } else await page.keyboard.press("Control+f");
      await page.locator("#search").waitFor({ state: "hidden", timeout: 2000 });
      assert.ok(await input.isHidden());
    }
  });

  test(platform + ": Find in chat follows a read-only refresh and keeps a chosen message", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true });
    await chat.getByText("Can we retry the failed upload?").waitFor();
    await page.evaluate(extra => {
      window.thread.more = true;
      window.thread.items.push(...extra);
    }, many(40));
    await press(page, button(page, "Refresh messages"));
    await chat.getByText("message 39", { exact: true }).waitFor();
    assert.doesNotMatch(await chat.innerText(), /terminal/i);
    const find = button(page, "Find in chat");
    assert.ok(await find.isVisible());
    await press(page, find);
    const input = page.getByRole("searchbox", { name: "Find in chat" });
    await input.fill("failed");
    const bar = chat.locator(".chat-find");
    await bar.getByText("1 of 2").waitFor({ timeout: 2000 });
    assert.ok(await bar.getByText("Recent messages only").isVisible());
    await input.press("Shift+Enter");
    await bar.getByText("2 of 2").waitFor({ timeout: 2000 });
    await page.evaluate(() => {
      window.thread.items.unshift({ id: "old", role: "user", text: "Failed again" });
      window.thread.more = false;
    });
    await press(page, button(page, "Refresh messages"));
    await bar.getByText("3 of 3").waitFor({ timeout: 2000 });
    assert.doesNotMatch(await bar.innerText(), /Recent messages only/);
    await press(page, button(page, "Go to message"));
    await bar.waitFor({ state: "hidden", timeout: 1500 });
    const view = await chat.locator(".chat-scroll").boundingBox();
    const match = await chat.locator('[data-chat-id="2"]').boundingBox();
    assert.ok(match.y >= view.y && match.y < view.y + view.height);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.chatId), "2");
    await press(page, find);
    assert.equal(await input.inputValue(), "");
    await input.fill("message 39");
    await bar.getByText("1 of 1").waitFor({ timeout: 2000 });
    await press(page, button(page, "Cancel"));
    assert.ok(Math.abs((await chat.locator('[data-chat-id="2"]').boundingBox()).y - match.y) < 2);
    await press(page, find);
    await input.fill("failed");
    await page.evaluate(() => { window.thread.thread = "changed"; });
    await press(page, button(page, "Refresh messages"));
    await chat.getByText("The conversation changed").waitFor({ timeout: 2000 });
    assert.ok(await find.isHidden() && await input.isHidden());
    assert.equal(await page.evaluate(() => CSS.highlights.has("chat-current")), false);
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

test("Find in chat restores a scrolled code block without custom highlights", async t => {
  const page = await openSavedChat(t);
  const code = Array.from({ length: 100 }, (_, i) => `list(${i})[0]`).join("\n");
  await push(page, { reset: true, items: [item("code", "text", { text: "```\n" + code + "\n```" })] });
  const block = page.locator(".chat-code pre");
  await block.evaluate(el => {
    Object.defineProperty(CSS, "highlights", { value: undefined });
    el.scrollTop = 120;
  });
  await button(page, "Find in chat").click();
  const input = page.getByRole("searchbox", { name: "Find in chat" });
  await input.fill("list(95)[0]");
  await page.locator(".chat-find-current").waitFor({ timeout: 2000 });
  await page.waitForFunction(() => document.querySelector(".chat-code pre").scrollTop > 1000, null, { timeout: 2000 });
  await input.press("Escape");
  assert.equal(await block.evaluate(el => el.scrollTop), 120);
  assert.equal(await page.locator(".chat-find-match, .chat-find-current").count(), 0);
  assert.equal((await block.textContent()).trim(), code);
});

async function returnToChat(page, frame) {
  await press(page, button(page, "Terminal"));
  await page.evaluate(() => { window.chat = null; });
  await press(page, button(page, "Chat"));
  await page.waitForFunction(() => window.chat);
  await push(page, frame);
  await afterResize(page);
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": since you left finds the first reply and successful edits in this transcript", async t => {
    const page = await openSavedChat(t, device);
    const start = { reset: true, transcript: "one", items: many(10) };
    await push(page, start);
    await afterResize(page);
    const summary = page.getByText("Since you left", { exact: true });
    assert.equal(await summary.count(), 0);
    const next = { ...start, items: [...start.items,
      item("r", "tool_result", { patch: [{ file: "/w/lib/retry.ts" }] }),
      item("bad", "tool_result", { error: true, patch: [{ file: "/w/bad.ts" }] }),
      item("first", "text", { text: "Retries now stop after three attempts." }),
      ...many(20).map((m, i) => ({ ...m, id: "later-" + i, text: "Update " + i }))] };
    await returnToChat(page, next);
    assert.equal(await summary.count(), 1);
    await press(page, summary);
    const details = page.locator(".chat-recap");
    assert.match(await details.innerText(), /lib\/retry.ts/);
    assert.doesNotMatch(await details.innerText(), /bad.ts/);
    await press(page, button(page, "First new reply"));
    await afterResize(page);
    const top = (await box(page, ".chat-unread")).top;
    assert.ok(Math.abs(top - (await box(page, ".chat-scroll")).top) < 16);
    assert.equal(await page.locator(".chat-unread + [data-chat-id]").getAttribute("data-chat-id"), "first");
    await press(page, summary);
    await press(page, button(page, "Mark as read"));
    assert.equal(await summary.count(), 0);
    await returnToChat(page, next);
    assert.equal(await summary.count(), 0);
    await returnToChat(page, { ...next, transcript: "fork", items: next.items.concat(item("z", "text", { text: "Other thread" })) });
    assert.equal(await summary.count(), 0);
    assert.equal(await page.locator("#chat").evaluate(el => el.scrollWidth > el.clientWidth), false);
  });
}

test("since you left ignores ambiguous boundaries, older cores and missing pages", async t => {
  const page = await openSavedChat(t);
  const start = { reset: true, transcript: "one", items: many(2) };
  await push(page, start);
  await afterResize(page);
  for (const frame of [{ ...start, items: [...many(2), ...many(3)] }, { ...paged(), transcript: "one", items: many(60).slice(8) },
                       { reset: true, items: many(85) }]) {
    await returnToChat(page, frame);
    assert.equal(await page.getByText("Since you left", { exact: true }).count(), 0);
  }
});

const paged = () => ({
  reset: true, more: true, before: "p2", items: many(55),
  recap: { request: "Check the retry count", latest: "All checks finished.", files: ["/w/queue/retry.go"] },
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: earlier chat keeps the visible message and the live tail`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => {
      window.publish("done", [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w" }], { pr: { ci: "PASSING" } });
      window.reply = a => a.method === "ConversationHistory" ? new Promise(resolve => { window.older = resolve; }) : {};
    });
    await push(page, paged());
    const summary = page.getByText("Catch up", { exact: true });
    assert.equal(await summary.count(), 1);
    await press(page, summary);
    const recap = page.locator(".chat-recap");
    for (const text of ["Check the retry count", "All checks finished.", "queue/retry.go", "PR checks passing"]) {
      assert.ok((await recap.innerText()).includes(text), text);
    }
    await press(page, summary);
    const load = button(page, "Load earlier messages");
    const scroll = page.locator("#chat .chat-scroll");
    // Let the resize after closing Catch up settle before the reader scrolls up.
    await afterResize(page);
    await scroll.evaluate(el => el.scrollTop = 0);
    await button(page, "Scroll to latest").waitFor();
    const first = page.getByText("message 0", { exact: true });
    const top = () => first.evaluate(el => el.getBoundingClientRect().top);
    const before = await top();
    await press(page, load);
    await page.waitForFunction(() => window.older);
    assert.equal(await page.locator(".chat-history button").isDisabled(), true);
    await push(page, { reset: false, more: false, items: [item("tail", "text", { text: "New reply" })], recap: { latest: "New reply" } });
    await page.evaluate(items => window.older({ items, more: false }), many(26).map(m => ({ ...m, id: "old-" + m.id, text: "Earlier " + m.text })));
    await page.getByText("Earlier message 0", { exact: true }).waitFor();
    const after = await top();
    assert.ok(Math.abs(after - before) < 2, `the same message stays put (${before} → ${after})`);
    assert.equal(await load.count(), 0);
    assert.equal(await page.locator(".chat-list").getByText("New reply", { exact: true }).count(), 1);
    assert.deepEqual(await sent(page, "ConversationHistory"), [{ method: "ConversationHistory", args: { id: "7", before: "p2" } }]);
    await press(page, summary);
    assert.ok((await recap.innerText()).includes("New reply"));
    if (device.isMobile) {
      await page.evaluate(() => {
        window.reply = a => a.method === "Capture" ? { screens: { 7: "────\n" + "Long question\n".repeat(16) + "❯ 1. Yes\n  2. No" } } : {};
        window.publish("needs-input");
      });
      await page.locator(".chat-menu").waitFor();
      await resizeVisualViewport(page, 332);
      await afterResize(page);
      assert.ok(await page.locator(".chat-foot").evaluate(el => el.getBoundingClientRect().bottom <= 333));
    }
  });
}

test("chat history ignores a delayed page after the stream resets, even with the same cursor", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(() => { window.reply = a => a.method === "ConversationHistory" ? new Promise(resolve => { window.older = resolve; }) : {}; });
  await push(page, paged());
  const load = button(page, "Load earlier messages");
  assert.equal(await load.count(), 1);
  await press(page, load);
  await page.waitForFunction(() => window.older);
  await push(page, { ...paged(), items: [item("new", "text", { text: "Fresh view" })] });
  await page.evaluate(async () => {
    window.older({ more: false, items: [{ id: "wrong", role: "user", kind: "text", text: "Stale" }] });
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.equal(await page.getByText("Stale").count(), 0);
  assert.equal(await load.isEnabled(), true);
  await push(page, { reset: true, items: [] });
  assert.equal(await load.count(), 0);
  assert.equal(await page.locator(".chat-recap").count(), 0);
});

test("chat history retries the same page, joins a split tool call and preserves pending text", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(() => {
    let attempts = 0;
    window.reply = a => {
      if (a.method !== "ConversationHistory") return {};
      if (!attempts++) throw "Offline";
      if (a.args.before === "p2") return { more: true, before: "p1", items: [
        { id: "c", kind: "tool_call", tool: "Bash", summary: "run checks", tool_id: "b1", role: "assistant", text: "{}" },
      ] };
      return { more: false, items: [{ id: "old", role: "user", kind: "text", text: "repeat" }] };
    };
  });
  await push(page, { ...paged(), items: [{...item("r", "tool_result", { tool_id: "b1", text: "passed" }), role: "user" }] });
  const load = button(page, "Load earlier messages");
  assert.equal(await load.count(), 1);
  await page.getByRole("textbox", { name: "Message" }).fill("repeat");
  await press(page, button(page, "Send"));
  await page.locator(".chat-sent .pending").waitFor();
  await press(page, load);
  await page.locator(".chat-history [role=alert]").waitFor();
  await press(page, load);
  await page.locator(".chat-steps .chat-tool").waitFor({ state: "attached" });
  await press(page, load);
  await page.locator(".chat-list .user").waitFor();
  assert.equal(await page.locator(".chat-sent .pending").count(), 1);
  assert.equal(await page.locator(".chat-tool").count(), 1);
  assert.equal(await page.locator(".chat-tool .chat-result").textContent(), "passed");
  assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["p2", "p2", "p1"]);
});

const box = (page, selector) => page.locator(selector).evaluate(el => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a chat reconnect keeps the message being read in place`, async t => {
    const page = await openSavedChat(t, device);
    const scroll = page.locator("#chat .chat-scroll");
    const message = page.locator("#chat").getByText("message 20", { exact: true });
    const top = () => message.evaluate(el => el.getBoundingClientRect().top);
    const latest = button(page, "Scroll to latest");
    await push(page, { reset: true, more: true, items: many(60) });
    await message.waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await message.evaluate(el => el.scrollIntoView({ block: "start" }));
    await latest.waitFor();
    const before = await top();

    // Reconnecting replays a moving window. Even when older messages have fallen
    // out of it, a message still in the window should stay under the reader's eye.
    await push(page, { reset: true, more: true, items: many(65).slice(5) });
    await page.locator("#chat").getByText("message 64", { exact: true }).waitFor();
    assert.ok(Math.abs(await top() - before) < 2, "the same message stays put");
    assert.equal(await latest.isVisible(), true);

    // A new conversation has no such message. Open it at the latest reply.
    await push(page, { reset: true, more: false, items: many(40).map(m => ({ ...m, id: "new-" + m.id })) });
    await latest.waitFor({ state: "hidden" });
    assert.ok(await scroll.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2));
  });
}

for (const [platform, phone] of phones) {
  test(`${platform}: the message box sits at the bottom and never scrolls with the messages`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    await push(page, { reset: true, more: false, items: many(1) });
    await page.locator("#chat").getByText("message 0").waitFor();
    const chat = await box(page, "#chat"), foot = await box(page, "#chat .chat-foot");
    assert.ok(Math.abs(foot.bottom - chat.bottom) < 1, `glued to the bottom with one message: ${foot.bottom} vs ${chat.bottom}`);
    await push(page, { reset: true, more: false, items: many(60) });
    await page.locator("#chat").getByText("message 59").waitFor();
    // Messages scroll in their own area, above the box: none can show behind or below it.
    assert.equal(await page.locator("#chat .chat-foot").evaluate(foot => {
      for (let el = foot.parentElement; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el.id || el.className;
      return null;
    }), null);
    await page.locator("#chat .chat-list").evaluate(list => list.parentElement.scrollTop = 0);
    assert.deepEqual(await box(page, "#chat .chat-foot"), foot);
  });
}

for (const [platform, phone] of phones) {
  test(`${platform}: with the keyboard up, the message box sits right above it`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    await push(page, { reset: true, more: false, items: many(60) });
    await page.locator("#chat").getByText("message 59").waitFor();
    // iOS pans the page to show the focused box; app.js reports the visible area.
    await page.evaluate(() => {
      const root = document.documentElement;
      root.classList.add("docked-keyboard");
      root.style.setProperty("--viewport-top", "300px");
      root.style.setProperty("--viewport-height", "474px");
    });
    await afterResize(page);
    const foot = await box(page, "#chat .chat-foot");
    assert.ok(foot.top >= 300 && Math.abs(foot.bottom - 774) < 1, `inside the visible area, on its bottom edge: ${JSON.stringify(foot)}`);
    const left = await page.locator("#chat .chat-list").evaluate(list => {
      const s = list.parentElement;
      return [s.scrollHeight, s.scrollTop, s.clientHeight];
    });
    assert.ok(left[0] - left[1] - left[2] < 2, `the last message stays in view: ${left}`);
  });
}

for (const [platform, device] of [...phones, ["Mac", mac]]) {
  test(`${platform}: scrolled up, a button brings the latest message back`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: many(60) });
    await page.locator("#chat").getByText("message 59").waitFor();
    const jump = button(page, "Scroll to latest");
    assert.equal(await jump.isVisible(), false, "at the bottom, no button");
    // A reader scrolls up after the chat has laid out, not in its first frame.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.locator("#chat .chat-scroll").evaluate(s => { s.scrollTop = 0; });
    await jump.waitFor();
    const at = await box(page, "#chat .chat-jump");
    // The arrow sits in the middle of the round button.
    const offset = await page.locator("#chat .chat-jump").evaluate(el => {
      const b = el.getBoundingClientRect(), a = el.querySelector("svg").getBoundingClientRect();
      return [a.x + a.width / 2 - (b.x + b.width / 2), a.y + a.height / 2 - (b.y + b.height / 2)].map(Math.abs);
    });
    assert.ok(offset.every(d => d <= 1), `arrow off centre: ${offset}`);
    const foot = await box(page, "#chat .chat-foot");
    assert.ok(at.bottom <= foot.top, `above the message box: ${JSON.stringify([at, foot])}`);
    await press(page, jump);
    await page.waitForFunction(() => {
      const s = document.querySelector("#chat .chat-scroll");
      return s.scrollHeight - s.scrollTop - s.clientHeight < 2;
    });
    await jump.waitFor({ state: "hidden" });
  });
}

// WebKit on iOS moves an area's native scroll view only when a script scroll
// changes scrollTop. The clamp that follows the area growing leaves that view on
// the old offset, so the messages hang above the box until it snaps back.
// Track that offset and measure where the messages show.
for (const [platform, device] of [...phones, ["Mac", mac]]) {
  test(`${platform}: the messages move with the message box, in the same frame, as the chat shrinks and grows`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: many(60) });
    await page.locator("#chat").getByText("message 59").waitFor();
    await page.locator("#chat .chat-scroll").evaluate(s => {
      const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
      window.nativeTop = s.scrollTop;
      Object.defineProperty(s, "scrollTop", { get() { return get.call(this); }, set(value) {
        const before = get.call(this);
        set.call(this, value);
        if (get.call(this) !== before) window.nativeTop = get.call(this);
      } });
    });
    const gap = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const s = document.querySelector("#chat .chat-scroll");
      const shown = s.querySelector(".chat-list > :last-child").getBoundingClientRect().bottom + s.scrollTop - window.nativeTop;
      resolve(document.querySelector("#chat .chat-foot").getBoundingClientRect().top - shown);
    }))));
    // A phone's keyboard rises and hides; the Mac's window shrinks and grows.
    const resize = height => device.isMobile ? resizeVisualViewport(page, height) : page.setViewportSize({ ...device.viewport, height });
    const attached = await gap();
    await resize(device.isMobile ? 474 : 500);
    const up = await gap();
    assert.ok(Math.abs(up - attached) < 1, `keyboard up: ${up} vs ${attached}`);
    await resize(device.viewport.height);
    const down = await gap();
    assert.ok(Math.abs(down - attached) < 1, `keyboard down: ${down} vs ${attached}`);
  });
}

for (const [platform, phone] of phones) {
  test(`${platform}: the chat neither zooms on a tap in the message box nor on a pinch`, async t => {
    const page = await openApp(t, { device: phone });
    await openChat(page);
    // iOS zooms in on a focused box whose text is smaller than 16px.
    const size = await page.locator("#chat textarea").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(size >= 16, `message box text is ${size}px`);
    // The field for a typed answer in Claude's question dialog, too.
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
    await page.evaluate(() => window.publish("needs-input"));
    await press(page, button(page, "3. Type something."));
    const answer = await page.getByRole("textbox", { name: "Your answer" }).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(answer >= 16, `answer field text is ${answer}px`);
  });
}

// Voice input: a fake microphone and recorder stand in for getUserMedia and
// MediaRecorder; each recording is the bytes "clip".
const fakeMic = (page, refuse) => page.evaluate(refuse => {
  window.mic = { opened: 0, closed: 0, recording: false };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { async getUserMedia() {
    if (refuse) throw new DOMException("Permission denied", refuse);
    window.mic.opened++;
    return { getTracks: () => [{ stop: () => window.mic.closed++ }] };
  } } });
  window.MediaRecorder = class {
    mimeType = "audio/webm";
    start() { window.mic.recording = true; }
    stop() {
      window.mic.recording = false;
      this.ondataavailable?.({ data: new Blob(["clip"], { type: this.mimeType }) });
      this.onstop?.();
    }
  };
}, refuse);
// Start the mic: a computer clicks it, a phone holds it with a finger. The
// returned function stops it: a second click, or letting go.
async function startMic(page) {
  if (await page.evaluate(() => window.moomuxDesktop)) {
    await button(page, "Click to talk").click();
    return () => page.evaluate(() => document.querySelector("#chat .chat-mic.recording")?.click());
  }
  const b = await button(page, "Hold to talk").boundingBox();
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const touch = await touchscreen(page);
  await touch.send("touchStart", [at]);
  return () => touch.send("touchEnd");
}
async function talk(page) {
  const release = await startMic(page);
  await page.waitForFunction(() => window.mic.recording);
  await page.waitForTimeout(400);
  await release();
}

for (const [name, device] of phones) {
  test(`${name}: holding the mic records, and releasing puts the words at the cursor, unsent`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? new Promise(r => { window.transcribed = r; }) : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("hey  please");
    await box.evaluate(el => el.setSelectionRange(4, 4));
    await talk(page);
    await page.waitForFunction(() => window.transcribed);
    assert.deepEqual(await sent(page, "Transcribe"), [{ method: "Transcribe", args: { data: Buffer.from("clip").toString("base64") } }]);
    assert.equal(await page.evaluate(() => window.mic.closed), 1, "the microphone is off once released");
    assert.equal(await box.getAttribute("placeholder"), "Transcribing…");
    assert.equal(await button(page, "Hold to talk").isDisabled(), true);
    await page.evaluate(() => window.transcribed({ text: "check the logs" }));
    await page.waitForFunction(() => document.querySelector("#chat textarea").value !== "hey  please");
    assert.equal(await box.inputValue(), "hey check the logs please");
    assert.equal(await box.getAttribute("placeholder"), "Write a message");
    assert.equal(await button(page, "Hold to talk").isDisabled(), false);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });
}

for (const [name, device] of desktops) {
  test(`${name}: a click starts the mic and a second click stops it, then the words go in the box, unsent`, async t => {
    const page = await openSavedChat(t, device);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: "check the logs" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("hey");
    await button(page, "Click to talk").click();
    await page.waitForFunction(() => window.mic.recording);
    // It records, and shows it, until the second click: no hold, and no minimum length.
    const stop = button(page, "Click to stop");
    assert.equal(await stop.evaluate(b => b.classList.contains("recording")), true);
    assert.equal(await stop.getAttribute("title"), "Click to stop");
    await stop.click();
    await page.waitForFunction(() => document.querySelector("#chat textarea").value === "hey check the logs");
    assert.deepEqual(await sent(page, "Transcribe"), [{ method: "Transcribe", args: { data: Buffer.from("clip").toString("base64") } }]);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    // Space and Enter on the focused mic start and stop it too.
    for (const key of ["Space", "Enter"]) {
      await page.waitForFunction(() => !document.querySelector("#chat .chat-mic").disabled);
      await button(page, "Click to talk").focus();
      await page.keyboard.press(key);
      await page.waitForFunction(() => window.mic.recording);
      await page.keyboard.press(key);
      await page.waitForFunction(() => !window.mic.recording);
    }
    await page.waitForFunction(() => window.actions.filter(a => a.method === "Transcribe").length === 3);
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: a refused microphone says how to allow it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page, "NotAllowedError");
    const release = await startMic(page);
    await page.locator("#chat .chat-compose-error", { hasText: "Microphone access is off" }).waitFor();
    await release();
    assert.deepEqual(await sent(page, "Transcribe"), []);
  });
}

// A tap under the finger as the mic starts and stops listening: the iPhone through
// haptic.rs, Android through MainActivity. The Mac has none.
for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: the mic taps under the finger as it starts and stops listening, on a phone`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    const release = await startMic(page);
    await page.waitForFunction(() => window.mic.recording);
    assert.deepEqual(await page.evaluate(() => window.haptics), device === mac ? [] : ["press"]);
    await page.waitForTimeout(400);
    await release();
    await page.waitForFunction(() => (window.actions || []).some(a => a.method === "Transcribe"));
    assert.deepEqual(await page.evaluate(() => window.haptics), device === mac ? [] : ["press", "release"]);
  });
}

for (const [name, device] of phones) {
  test(`${name}: sliding left while holding the mic drops the clip`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("draft");
    const b = await button(page, "Hold to talk").boundingBox();
    const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const touch = await touchscreen(page);
    await touch.send("touchStart", [at]);
    await page.waitForFunction(() => window.mic.recording);
    await page.locator("#chat .chat-mic-hint", { hasText: "‹ Slide to cancel" }).waitFor();
    // A short slide keeps recording; past 80 px it cancels.
    await touch.send("touchMove", [{ ...at, x: at.x - 40 }]);
    assert.equal(await page.evaluate(() => window.mic.recording), true);
    await touch.send("touchMove", [{ ...at, x: at.x - 120 }]);
    await page.waitForFunction(() => !window.mic.recording);
    await touch.send("touchEnd");
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.deepEqual(await page.evaluate(() => window.haptics), ["press", "release"], "a light tap as it cancels");
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
    assert.equal(await page.locator("#chat .chat-mic-hint").isHidden(), true);
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    assert.equal(await box.inputValue(), "draft");
    assert.equal(await button(page, "Hold to talk").isEnabled(), true);
  });
}

for (const [name, device] of desktops) {
  test(`${name}: Esc while the mic records drops the clip, and Claude keeps working`, async t => {
    const page = await openSavedChat(t, device);
    await fakeMic(page);
    await page.locator("#chat .chat-busy").waitFor();
    await button(page, "Click to talk").click();
    await page.waitForFunction(() => window.mic.recording);
    await page.locator("#chat .chat-mic-hint", { hasText: "Esc to cancel" }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.mic.recording);
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.deepEqual(await sent(page, "Interrupt"), [], "Claude is not interrupted");
    assert.equal(await page.locator("#chat .chat-mic-hint").isHidden(), true);
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
    assert.equal(await button(page, "Click to talk").isEnabled(), true);
    // Not recording, Esc interrupts Claude again.
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => (window.actions || []).some(a => a.method === "Interrupt"));
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: a silent clip adds nothing and says nothing`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: "" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    const transcribed = n => page.waitForFunction(n => (window.actions || []).filter(a => a.method === "Transcribe").length === n &&
      !document.querySelector("#chat .chat-mic").disabled, n);
    await talk(page);
    await transcribed(1);
    assert.equal(await box.inputValue(), "");
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    await box.fill("draft");
    await talk(page);
    await transcribed(2);
    assert.equal(await box.inputValue(), "draft");
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    // An older core passes on whisper's notes for silence.
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: " [BLANK_AUDIO] (crickets chirping)" } : {}; });
    await talk(page);
    await transcribed(3);
    assert.equal(await box.inputValue(), "draft");
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) test(`${name}: a computer without whisper shows the setup note, and the mic stays`, async t => {
  const page = await openApp(t, { device });
  await openChat(page);
  const micName = device === mac ? "Click to talk" : "Hold to talk";
  await fakeMic(page);
  const note = page.locator("#chat .chat-compose-error");
  // The Rust client turns a voice_setup refusal into this reply.
  await page.evaluate(() => { window.reply = a => a.method === "Transcribe"
    ? { code: "voice_setup", err: "Transcribe: voice input isn't set up on the computer running moomux: whisper-cli is not installed" } : {}; });
  await talk(page);
  await note.getByText("whisper-cli is not installed").waitFor();
  // That core says only what is missing: the README has the steps for each OS.
  assert.doesNotMatch(await note.textContent(), /brew/);
  assert.equal(await note.getByRole("link", { name: "Voice input in the moomux README" }).getAttribute("href"),
    "https://github.com/erickgnclvs/moomux#voice-input");
  assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "");
  assert.equal(await button(page, micName).isEnabled(), true);
  // A newer core sends the steps for the OS it runs on (moomux core #432): shown as they are.
  const steps = "voice input isn't set up on the computer running moomux: whisper-cli is not installed; no model at /Users/me/.local/share/moomux/models/ggml-small.en.bin\n\n" +
    "To set it up, run this in a terminal on the Mac running moomux:\nbrew install whisper.cpp\nmoomux voice setup\n\n" +
    "moomux voice setup downloads the speech model (466 MB) to /Users/me/.local/share/moomux/models/ggml-small.en.bin. Or download it yourself from https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin and save it there.";
  await page.evaluate(err => { window.reply = a => a.method === "Transcribe" ? { code: "voice_setup", err } : {}; }, `Transcribe: ${steps}`);
  await talk(page);
  await note.getByText(/moomux voice setup downloads/).waitFor();
  assert.equal(await note.textContent(), "V" + steps.slice(1));
  assert.equal(await note.getByRole("link").count(), 0);
  // Each command on its own line, and a long URL wraps instead of widening the chat.
  assert.match(await note.innerText(), /\nbrew install whisper\.cpp\nmoomux voice setup\n/);
  assert.ok(await note.evaluate(el => el.scrollWidth <= el.clientWidth), "the note fits the chat's width");
  // An older core has no Transcribe: it needs updating, so it gets a setup note too.
  await page.evaluate(() => { window.reply = a => { if (a.method === "Transcribe") throw 'unknown method "Transcribe"'; return {}; }; });
  await talk(page);
  await note.getByText(/newer moomux/).waitFor();
});

test("a clip the core cannot read shows its error and leaves the message alone", async t => {
  const page = await openApp(t);
  await openChat(page);
  await fakeMic(page);
  await page.evaluate(() => { window.reply = a => { if (a.method === "Transcribe") throw "Transcribe: could not read the recording"; return {}; }; });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("draft");
  await talk(page);
  await page.locator("#chat .chat-compose-error", { hasText: "could not read the recording" }).waitFor();
  assert.equal(await box.inputValue(), "draft");
});

for (const [name, device] of phones) {
  test(`${name}: a tap on the mic records nothing and says to hold it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await press(page, button(page, "Hold to talk"));
    await page.locator("#chat .chat-compose-error", { hasText: "Hold the mic" }).waitFor();
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
  });
}

// A headless browser can't pinch, so check the viewport limits that WKWebView
// and Android WebView honor. touch-action alone did not stop a pinch on a device.
for (const [platform, phone] of phones) {
  test(`${platform}: the page can't be zoomed by a pinch, a double tap or a focused box`, async t => {
    const page = await openApp(t, { device: phone });
    const content = await page.locator("meta[name=viewport]").getAttribute("content");
    const limits = Object.fromEntries(content.split(",").map(part => part.trim().split("=")));
    assert.equal(limits["maximum-scale"], "1", content);
    assert.equal(limits["user-scalable"], "no", content);
    await openChat(page);
    assert.equal(await page.evaluate(() => visualViewport.scale), 1);
  });
}

// The busy line's mark is moomux's cow filling with milk; reduced motion swaps the rise for a slow breath.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: while Claude works, the cow fills from the bottom up`, async t => {
    const page = await openApp(t, { device });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openChat(page);
    const cow = page.locator("#chat .chat-busy svg.chat-cow");
    await cow.waitFor();
    assert.equal(await cow.getAttribute("aria-hidden"), "true");
    assert.match(await page.locator("#chat .chat-cow > g").getAttribute("mask"), /^url\(#chat-cow-/);
    // The milk rises: lower early in the loop than late, from below the middle to the top.
    const milkTop = at => page.evaluate(at => {
      for (const a of document.getAnimations()) if (a.animationName === "chat-cow-fill") { a.pause(); a.currentTime = at; }
      return document.querySelector("#chat .chat-cow-wave").getBoundingClientRect().top;
    }, at);
    const box = await cow.boundingBox();
    const [early, late] = [await milkTop(200), await milkTop(1500)];
    assert.ok(early > box.y + box.height / 2 && late <= box.y + 2, `${early} then ${late}`);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => document.getAnimations().some(a => a.animationName === "chat-cow-breathe"));
    assert.ok(!(await page.evaluate(() => document.getAnimations().some(a => /chat-cow-(fill|wave)/.test(a.animationName)))));
  });
}

// The busy line, the jump to the latest message, the API's own tools, and each reply's
// time, Copy and Quote: shared chat code, checked on every platform.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: while Claude works, the busy line names the call it is running`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const busy = page.locator("#chat .chat-busy");
    await busy.waitFor();
    const step = busy.locator(".chat-busy-step");
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "run the tests" }), role: "user" },
      item("c:0", "tool_call", { tool: "Bash", summary: "npm test", tool_id: "b1",
        text: JSON.stringify({ command: "npm test", description: "Run the tests" }) }),
    ] });
    assert.equal(await step.textContent(), "Bash Run the tests");
    assert.match(await busy.getByRole("status").textContent(), /^Working · \d+s$/, "the step is not part of the status");
    await push(page, { reset: false, more: false, items: [{ ...item("r:0", "tool_result", { tool_id: "b1", text: "ok" }), role: "user" }] });
    assert.equal(await step.textContent(), "");
    assert.ok(await step.isHidden());
    // The API's own web search is a call too: in the busy line, then in the work log with its result.
    await push(page, { reset: false, more: false, items: [
      item("s:0", "unknown", { summary: "server_tool_use", text: JSON.stringify({ id: "w1", name: "web_search", input: { query: "tauri tray icon" } }) }),
    ] });
    assert.equal(await step.textContent(), "Web search tauri tray icon");
    await push(page, { reset: false, more: false, items: [
      item("s:1", "unknown", { summary: "web_search_tool_result", text: JSON.stringify({ tool_use_id: "w1",
        content: [{ title: "System tray | Tauri", url: "https://v2.tauri.app/learn/system-tray/" }] }) }),
    ] });
    assert.equal(await step.textContent(), "");
    const search = page.locator('#chat .chat-steps .chat-server[data-tool-id="w1"]');
    assert.match(await search.locator("summary").textContent(), /Web search tauri tray icon/);
    assert.match(await search.locator(".chat-result").textContent(), /System tray \| Tauri — https:\/\/v2\.tauri\.app/);
    assert.equal(await page.locator("#chat").getByText("Not shown in chat").count(), 0);
  });

  test(`${platform}: each reply says how long it took, and copies or quotes`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(() => {
      window.copied = [];
      if (/Android/.test(navigator.userAgent)) window.moomuxAndroidClipboard = { postMessage: text => window.copied.push(text) };
      else Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied.push(text); } } });
    });
    const answer = "The check used **<** where it needed **<=**.\n\nFixed in `src/auth.ts`.";
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "why does it fail?", ts: "2026-12-04T10:00:00Z" }), role: "user" },
      item("a:0", "text", { text: "Looking.", ts: "2026-12-04T10:00:05Z" }),
      item("c:0", "tool_call", { tool: "Read", summary: "src/auth.ts", tool_id: "r1", text: "{}", ts: "2026-12-04T10:00:06Z" }),
      item("a:1", "text", { text: answer, ts: "2026-12-04T10:01:12Z" }),
    ] });
    const reply = page.locator("#chat .chat-list > .chat-msg.assistant").last();
    const actions = reply.locator("xpath=following-sibling::*[1][contains(@class, 'chat-actions')]");
    assert.match(await actions.locator(".chat-meta").textContent(), /^Replied in 1m 12s · /);
    // Narration folded into the work log is not a reply: no time, no Copy, no Quote.
    assert.equal(await page.locator("#chat .chat-steps .chat-actions").count(), 0);
    const copy = actions.getByRole("button", { name: "Copy" });
    if (device === mac) {
      assert.equal(await copy.evaluate(b => getComputedStyle(b).opacity), "0", "faint until hover");
      await reply.hover();
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#chat .chat-list > .chat-msg.assistant + .chat-actions .chat-action")).opacity === "1");
    }
    await press(page, copy);
    await actions.getByRole("button", { name: "Copied" }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.copied), [answer], "the reply as Claude wrote it");
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("about this:");
    await press(page, actions.getByRole("button", { name: "Quote" }));
    assert.equal(await box.inputValue(),
      "about this:\n\n> The check used **<** where it needed **<=**.\n> Fixed in `src/auth.ts`.\n\n");
  });
}

// Claude sends the question in the transcript and draws its controls in the pane.
const colorQuestion = item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "color", text: JSON.stringify({ questions: [{
  header: "Color", question: "Pick a color", options: [
    { label: "Red", description: "Use a warm accent." }, { label: "Green", description: "Use a cool accent." },
  ],
}] }) });
const colorAnswer = item("r:0", "tool_result", { tool_id: "color", role: "user", text: '"Pick a color"="Green"' });
const colorPane = screenAsk.replace("☐ Color", "Ask · Color").replace("Type something.", "Type something else");

async function showColors(page, question = colorQuestion, pane = colorPane) {
  await push(page, { reset: true, items: [question] });
  await page.evaluate(screen => {
    window.pane = screen;
    window.reply = a => a.method === "Capture" ? { screens: { 7: window.pane } } : {};
    window.publish("needs-input");
  }, pane);
  await page.locator(".chat-menu").waitFor();
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a live single choice puts descriptions inside the buttons and returns to history`, async t => {
    const page = await openSavedChat(t, device);
    await showColors(page);
    const menu = page.locator("#chat .chat-menu");
    const green = menu.getByRole("button", { name: "2. Green" });
    assert.equal(await green.locator("strong").count(), 1);
    assert.equal(await green.locator("strong").textContent(), "Green");
    assert.equal(await green.locator(".chat-ask-d").textContent(), "Use a cool accent.");
    assert.equal(await page.locator(".chat-list .chat-ask").count(), 0);
    assert.equal(await menu.getByText("Pick a color", { exact: true }).count(), 1);
    assert.ok((await green.boundingBox()).height >= 44);
    assert.equal(await menu.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await press(page, green);
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2"] } }]);
    await push(page, { reset: false, items: [colorAnswer] });
    await page.evaluate(() => window.publish("working"));
    await menu.waitFor({ state: "hidden" });
    assert.equal(await page.locator(".chat-list .chat-ask-a").textContent(), "Answer: Green");
    assert.equal(await page.getByText("Pick a color", { exact: true }).count(), 1);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Chat colors separate the message, question and primary actions in both themes", async t => {
    const page = await openSavedChat(t, device);
    await showColors(page);
    await push(page, { reset: true, items: [
      item("mine", "text", { role: "user", text: "Which accent suits this preview?" }), colorQuestion,
    ] });
    await press(page, button(page, "Other…"));
    await page.getByRole("textbox", { name: "Your answer" }).fill("Amber");

    async function checkFills(colorScheme) {
      await page.emulateMedia({ colorScheme });
      const fills = await page.locator("#chat").evaluate(chat => {
        // Canvas resolves both rgb() and color-mix() without depending on CSS serialization.
        const ctx = document.createElement("canvas").getContext("2d");
        return [".chat-msg.user", ".chat-menu", ".chat-menu-answer button", ".chat-send"].map(selector => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = getComputedStyle(chat.querySelector(selector)).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data];
        });
      });
      for (const [r, g, b, alpha] of fills) {
        assert.equal(alpha, 255, colorScheme + " background is missing");
        assert.ok(Math.max(r, g, b) - Math.min(r, g, b) >= 8, colorScheme + " accent is missing");
      }
      const [message, question, answer, send] = fills;
      assert.notDeepEqual(message, question);
      assert.notDeepEqual(question, answer);
      assert.deepEqual(answer, send);
    }
    await checkFills("light");
    await checkFills("dark");

    // Have the real CSS parser reject the two system colors, as in Android WebView 134.
    const css = await readFile(new URL("app.css", appUrl), "utf8");
    await page.evaluate(css => {
      const style = document.createElement("style");
      style.textContent = css;
      document.querySelector('link[href$="app.css"]').replaceWith(style);
    }, css.replace(/\bAccentColor(Text)?\b/gi, "UnknownSystemColor"));
    await checkFills("light");
    await checkFills("dark");
  });

  test(platform + ": a waiting question keeps an unsent answer through Find and a failed check", async t => {
    const page = await openSavedChat(t, device);
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("Next message");
    await showColors(page);
    const frame = { reset: true, transcript: "one", items: [...many(32), colorQuestion] };
    await push(page, frame);
    await press(page, button(page, "Other…"));
    const answer = page.getByRole("textbox", { name: "Your answer" });
    await answer.fill("Blue with a light border");
    // Reopening the active typed option should focus the existing answer.
    const other = button(page, "Other…");
    async function checkChoices() {
      const body = await page.locator(".chat-menu-body").boundingBox();
      const choices = await page.locator(".chat-menu-options").boundingBox();
      assert.ok(choices.y >= body.y && choices.y + choices.height <= body.y + body.height + 1,
        `both short options need to fit above Other, got ${body.height}px for the question and choices`);
      assert.ok(await answer.isVisible());
    }
    if (device.isMobile) {
      await page.setViewportSize({ width: device.viewport.width, height: 530 });
      await afterResize(page);
      await checkChoices();
      assert.equal(await draft.inputValue(), "Next message");
    }
    const option = await other.boundingBox();
    const input = await answer.boundingBox();
    assert.ok(option.y + option.height <= input.y, "Other and the answer need separate tap targets");
    await press(page, other);
    assert.equal(await answer.inputValue(), "Blue with a light border");
    assert.ok(await answer.evaluate(el => el === document.activeElement));
    if (device.isMobile) {
      // A short phone keyboard can leave just the top border of the first choice.
      await page.setViewportSize(device.viewport);
      await resizeVisualViewport(page, 360);
      await afterResize(page);
      await checkChoices();
      assert.ok(await page.locator(".chat-compose").isHidden());
      await resizeVisualViewport(page);
      await afterResize(page);
      assert.equal(await draft.inputValue(), "Next message");
    }

    const start = page.getByText("message 22", { exact: true });
    await start.evaluate(el => el.scrollIntoView({ block: "center" }));
    await afterResize(page);
    const y = (await start.boundingBox()).y;
    await press(page, button(page, "Find in chat"));
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("message 4");
    const bar = page.locator(".chat-find");
    await bar.getByText("1 of 1").waitFor();
    if (device.isMobile) {
      // Some phones resize the whole WebView. The visual and layout viewports
      // then agree, even though a software keyboard is in front of the user.
      await page.setViewportSize({ width: device.viewport.width, height: 530 });
      await afterResize(page);
      assert.ok(await page.locator(".chat-menu").isHidden());
      assert.ok(await page.locator(".chat-compose").isHidden());
      const go = await button(page, "Go to message").boundingBox();
      assert.ok(go && go.y > 0 && go.y + go.height < 530);
      await page.setViewportSize(device.viewport);
      await resizeVisualViewport(page, 332);
    }
    await afterResize(page);
    const area = await page.locator(".chat-scroll").boundingBox();
    const result = await page.getByText("message 4", { exact: true }).boundingBox();
    assert.ok(area.height > 110 && result.y >= area.y && result.y + result.height <= area.y + area.height,
      `the match needs room above the keyboard, got ${area.height}px`);
    await press(page, bar.getByRole("button", { name: "Cancel" }));
    if (device.isMobile) await resizeVisualViewport(page);
    await afterResize(page);
    assert.ok(Math.abs((await start.boundingBox()).y - y) < 2);
    assert.equal(await answer.inputValue(), "Blue with a light border");

    // Neither a dropped connection nor a missing pane proves the question is gone.
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "Capture") return {};
        if (window.stale === "offline") throw Error("connection lost");
        return window.stale ? { screens: {} } : { screens: { 7: window.pane } };
      };
      window.check = stale => {
        window.stale = stale;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.check("offline");
    });
    const menu = page.locator(".chat-menu");
    await menu.waitFor({ state: "hidden" });
    assert.ok(await page.getByText("Checking the question again…").isVisible());
    assert.equal(await page.getByRole("status").filter({ hasText: "Checking the question" }).count(), 1);
    assert.ok(await button(page, "Send").isDisabled());
    await push(page, frame);
    await page.evaluate(() => window.check(false));
    await menu.waitFor();
    assert.equal(await answer.count(), 1, "the same question still has its unfinished answer");
    assert.equal(await answer.inputValue(), "Blue with a light border");

    // A failed check on Answer must never turn into a send when the next read succeeds.
    await page.evaluate(() => { window.stale = "missing"; });
    await press(page, button(page, "Answer"));
    await menu.waitFor({ state: "hidden" });
    assert.ok(await page.getByText("Checking the question again…").isVisible());
    await page.evaluate(() => window.check(false));
    await menu.waitFor();
    assert.equal(await answer.inputValue(), "Blue with a light border");
    for (const method of ["SendKeys", "SendText", "SendPrompt", "Interrupt"]) assert.deepEqual(await sent(page, method), []);
    await press(page, button(page, "Answer"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendText"));
    assert.deepEqual((await sent(page, "SendText")).map(a => a.args.text), ["Blue with a light border"]);
    assert.equal(await draft.inputValue(), "Next message");
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

test("identical question labels cannot carry an answer to a different question or conversation", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  const field = page.getByRole("textbox", { name: "Your answer" });
  for (const [transcript, tool_id] of [["one", "color"], ["one", "new"], ["two", "new"]]) {
    await push(page, { reset: true, transcript, items: [{ ...colorQuestion, tool_id }] });
    assert.equal(await field.count(), 0);
    await press(page, button(page, "Other…"));
    await field.fill("Keep this with the original question");
  }
  assert.deepEqual(await sent(page, "SendText"), []);
});

test("a delayed answer check cannot submit after a newer screen check", async t => {
  const page = await openSavedChat(t, phones[0][1]);
  await showColors(page);
  // The phone loses the response to the click and checks again on return.
  await button(page, "2. Green").evaluate(button => {
    const previous = window.reply;
    window.reply = a => a.method === "Capture" ? new Promise(resolve => {
      window.finish = () => resolve({ screens: { 7: window.pane } });
    }) : {};
    button.click();
    window.reply = previous;
  });
  await page.waitForFunction(() => window.finish);
  await page.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await button(page, "2. Green").waitFor();
  assert.ok(await button(page, "2. Green").isEnabled(), "the lost check must not block a fresh answer");
  await page.evaluate(() => window.finish());
  await afterResize(page);
  assert.deepEqual(await sent(page, "SendKeys"), []);
  assert.ok(await button(page, "2. Green").isEnabled());
});

test("a live single choice offers the existing typed answer, discussion and cancel actions", async t => {
  const page = await openSavedChat(t, { ...phones[0][1], viewport: { width: 320, height: 568 } });
  await showColors(page);
  const actions = page.locator(".chat-menu button");
  assert.deepEqual((await actions.allTextContents()).slice(2), ["Other…", "Chat about this", "Cancel"]);
  await typeAnswer(page, "Other…", "Blue");
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["Down", "Down"]]);
  assert.deepEqual((await sent(page, "SendText")).map(a => a.args), [{ id: "7", key: "3", text: "Blue" }]);
});

test("a live single choice refuses a changed option and shows the original transcript again", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  assert.equal(await page.locator(".chat-list .chat-ask").count(), 0);
  await page.evaluate(() => { window.pane = window.pane.replace("2. Green", "2. Blue"); });
  await press(page, button(page, "2. Green"));
  await button(page, "2. Blue").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), []);
  assert.equal(await page.locator(".chat-list .chat-ask").count(), 1);
});

test("a live single choice keeps discussion separate from selecting an answer", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  await press(page, button(page, "Chat about this"));
  await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["4"] } }]);
  assert.deepEqual(await sent(page, "SendText"), []);
});

test("a live single choice answered elsewhere while the pane is being checked sends no key", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  await page.evaluate(() => {
    window.reply = a => a.method === "Capture" ? new Promise(resolve => {
      window.finishCheck = () => resolve({ screens: { 7: window.pane } });
    }) : {};
  });
  await press(page, button(page, "2. Green"));
  await page.waitForFunction(() => window.finishCheck);
  await push(page, { reset: false, items: [colorAnswer] });
  await page.locator(".chat-ask-a").waitFor();
  await page.evaluate(() => window.finishCheck());
  assert.equal(await page.locator(".chat-menu").isVisible(), false);
  assert.deepEqual(await sent(page, "SendKeys"), []);
});

test("a live single choice named like the custom answer action still selects its digit", async t => {
  const page = await openSavedChat(t);
  await showColors(page, { ...colorQuestion, text: colorQuestion.text.replace("Red", "Type something short") },
    colorPane.replace("1. Red", "1. Type something short"));
  await press(page, button(page, "1. Type something short"));
  assert.equal(await page.getByRole("textbox", { name: "Your answer" }).count(), 0);
  await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["1"]]);
});

// The pane and transcript can arrive in either order.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a question shows once, in its card, with the buttons below`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const question = "Which partner must the partner user behind the PMA session belong to?";
    await push(page, { reset: true, more: false, items: [
      item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify({ questions: [{
        header: "Root partner", question, multiSelect: false, options: [
          { label: "Root …001 only", description: "Keep the decided rule." },
          { label: "…001 or …002", description: "Accept both partners." },
        ] }] }) }),
    ] });
    const card = page.locator("#chat .chat-ask");
    assert.equal(await card.locator(".chat-ask-h").textContent(), "Root partner");
    const option = card.locator("li").first();
    assert.equal(await option.locator("strong").textContent(), "Root …001 only");
    const [label, description] = await Promise.all([option.locator("strong").boundingBox(), option.locator(".chat-ask-d").boundingBox()]);
    assert.ok(description.y >= label.y + label.height - 1, "the description sits under its label");

    const screen = "─────────────────\n ☐ Root partner\n\n│ Which partner must the partner\n│ user behind the PMA session belong to?\n\n" +
      "❯ 1. Root …001 only\n     Keep the decided rule.\n  2. …001 or …002\n     Accept both partners.\n  3. Type something.\n─────────────────\n" +
      "  4. Chat about this\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n";
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
    await page.evaluate(() => window.publish("needs-input"));
    const menu = page.locator("#chat .chat-menu");
    await menu.getByRole("button", { name: "1. Root …001 only" }).waitFor();
    assert.equal(await menu.locator("pre:visible").count(), 0, "no second copy of the question");
    assert.equal(await page.locator("#chat").getByText(question).filter({ visible: true }).count(), 1);
    assert.equal(await page.locator("#chat").getByText("☐").count(), 0);
  });

  test(`${platform}: a question read off the screen before its card arrives still shows once`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const screen = "─────────────────\n ☐ Scope\n\n│ Which scope applies?\n\n❯ 1. All\n  2. Some\n\nEnter to select · Esc to cancel\n";
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
    await page.evaluate(() => window.publish("needs-input"));
    const menu = page.locator("#chat .chat-menu");
    await menu.locator("pre").waitFor();
    await push(page, { reset: true, more: false, items: [
      item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify({ questions: [{
        header: "Scope", question: "Which scope applies?", options: [{ label: "All" }, { label: "Some" }] }] }) }),
    ] });
    await menu.locator("pre").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#chat").getByText("Which scope applies?").filter({ visible: true }).count(), 1);
  });
}

test("a menu's text drops the question tabs and the bar beside the question", async t => {
  const page = await openApp(t);
  await openChat(page);
  const screen = "─────────────────\n←  ☐ Scope  ✔ Submit  →\n\n│ Which scope?\n\n❯ 1. All\n  2. Some\n\nEnter to select · Esc to cancel\n";
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.locator("pre").waitFor();
  assert.equal(await menu.locator("pre").textContent(), "Which scope?");
});

// Claude Code's suggested next message, read off the terminal once a reply ends.
const screenIdle = suggestion => "  Fixed it.\n✻ Worked for 16s · done 16:36\n" +
  "──────────────────────────────────────\n❯ " + suggestion + "\n──────────────────────────────────────\n  ⏵⏵ auto mode on (shift+tab to cycle)\n";
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: Claude Code's suggested next message shows in the empty box and fills it`, async t => {
    const page = await openApp(t, { device });
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenIdle("commit and push"));
    await openChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    const tab = page.locator("#chat .chat-suggestion-tab");
    const use = page.getByRole("button", { name: "Use the suggested message" });
    assert.equal(await box.getAttribute("placeholder"), "Write a message", "nothing while Claude works");
    await page.evaluate(() => window.publish("done"));
    await page.waitForFunction(() => document.querySelector("#chat textarea").placeholder === "commit and push");
    // Tab is a computer's key; a phone gets a Use button in the box.
    assert.equal(await tab.isVisible(), device === mac);
    assert.equal(await use.isVisible(), device !== mac);
    // Typing puts the usual placeholder back; an empty box shows the suggestion again.
    await box.fill("x");
    await box.fill("");
    assert.equal(await box.getAttribute("placeholder"), "commit and push");
    await box.fill("y");
    assert.ok(await tab.isHidden() && await use.isHidden());
    await box.fill("");
    if (device === mac) {
      await box.focus();
      await page.keyboard.press("Tab");
    } else await press(page, use);
    assert.equal(await box.inputValue(), "commit and push");
    assert.equal(await box.getAttribute("placeholder"), "Write a message");
    // A new turn drops it.
    await box.fill("");
    await page.evaluate(() => window.publish("working"));
    assert.equal(await box.getAttribute("placeholder"), "Write a message");
    assert.ok(await tab.isHidden() && await use.isHidden());
  });
}

test("the suggestion shows while snapshots keep coming with the same idle state", async t => {
  const page = await openApp(t);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenIdle("open the PR"));
  await openChat(page);
  // The app hands the chat every snapshot, often several a second, whatever changed.
  await page.evaluate(() => { window.publish("done"); window.stream = setInterval(() => window.publish("done"), 100); });
  await page.waitForFunction(() => document.querySelector("#chat textarea").placeholder === "open the PR", null, { timeout: 4000 });
  const captures = await page.evaluate(() => { clearInterval(window.stream); return window.actions.filter(a => a.method === "Capture").length; });
  assert.ok(captures <= 3, `reads once per idle turn, not per snapshot (${captures})`);
});

test("an empty input box is no suggestion, and Tab then leaves the box", async t => {
  const page = await openApp(t);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenIdle(""));
  await openChat(page);
  await page.evaluate(() => window.publish("done"));
  await page.waitForTimeout(500);
  const box = page.getByRole("textbox", { name: "Message" });
  assert.equal(await box.getAttribute("placeholder"), "Write a message");
  await box.focus();
  await page.keyboard.press("Tab");
  assert.equal(await box.inputValue(), "");
});

// Subagents: a card each (type, task, status, report as Markdown), the ones started together
// in one block, and the busy line naming all that still run.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: subagents show as their own cards, grouped, with their reports`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const agent = (id, tool_id, type, description, ts) => item(id, "tool_call", { tool: "Agent", tool_id, ts,
      summary: description, text: JSON.stringify({ description, prompt: `Please ${description.toLowerCase()}.`, subagent_type: type }) });
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "look into it", ts: "2026-12-04T10:00:00Z" }), role: "user" },
      agent("c:0", "g1", "Explore", "Map the auth code", "2026-12-04T10:00:01Z"),
      agent("c:1", "g2", "general-purpose", "Review the PR", "2026-12-04T10:00:01Z"),
    ] });
    const group = page.locator("#chat .chat-steps .chat-agents");
    assert.equal(await group.locator(".chat-agents-head").textContent(), "2 agents · 2 running");
    const first = group.locator('.chat-agent[data-tool-id="g1"]');
    assert.equal(await first.locator(".chat-agent-type").textContent(), "Explore");
    assert.equal(await first.locator("summary strong").textContent(), "Map the auth code");
    assert.equal(await first.locator(".chat-agent-status").textContent(), "Running");
    assert.equal(await first.locator(".chat-agent-prompt").textContent(), "Please map the auth code.");
    const step = page.locator("#chat .chat-busy-step");
    assert.equal(await step.textContent(), "2 agents: Map the auth code, Review the PR");

    await push(page, { reset: false, more: false, items: [{ ...item("r:0", "tool_result", { tool_id: "g1", ts: "2026-12-04T10:01:13Z",
      text: "## Findings\n\n- `src/auth.ts` checks the token\n\n```ts\nverify(token)\n```" }), role: "user" }] });
    assert.equal(await first.locator(".chat-agent-status").textContent(), "Done in 1m 12s");
    assert.equal(await group.locator(".chat-agents-head").textContent(), "2 agents · 1 running");
    assert.equal(await step.textContent(), "1 agent: Review the PR");
    const report = first.locator(".chat-agent-report");
    assert.equal(await report.locator("h2").textContent(), "Findings", "the report is Markdown");
    assert.equal(await report.locator(".chat-code button").textContent(), "Copy");
    assert.equal(await page.locator("#chat .chat-steps .chat-steps-count").textContent(), "1 step · 2 tool calls");

    await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "g2", error: true,
      ts: "2026-12-04T10:00:31Z", text: "Agent hit an error" }), role: "user" }] });
    const second = group.locator('.chat-agent[data-tool-id="g2"]');
    assert.equal(await second.locator(".chat-agent-status").textContent(), "Failed in 30s");
    assert.equal(await group.locator(".chat-agents-head").textContent(), "2 agents");
    assert.equal(await step.textContent(), "");
  });

  test(`${platform}: a subagent that never reported is stopped when the next turn starts`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await push(page, { reset: true, more: false, items: [
      { ...item("u:0", "text", { text: "go" }), role: "user" },
      item("c:0", "tool_call", { tool: "Task", tool_id: "g1", summary: "Search", text: JSON.stringify({ description: "Search the logs", prompt: "x" }) }),
    ] });
    const card = page.locator('#chat .chat-agent[data-tool-id="g1"]');
    assert.equal(await card.locator(".chat-agent-type").textContent(), "agent", "no type given");
    // One agent alone needs no group heading.
    assert.ok(await page.locator("#chat .chat-agents-head").isHidden());
    await push(page, { reset: false, more: false, items: [{ ...item("u:1", "text", { text: "never mind" }), role: "user" }] });
    assert.equal(await card.locator(".chat-agent-status").textContent(), "Stopped");
    assert.equal(await page.locator("#chat .chat-busy-step").textContent(), "");
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: Chat previews worktree-relative image paths`, async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const previewImage = await readFile(new URL("../Resources/PeekabooPlate.png", import.meta.url), "base64");
    const windows = platform === "Windows";
    const root = windows ? "C:\\Work\\fixture\\" : "/fixture/worktree/";
    const path = windows ? "C:\\Work\\fixture\\images\\example.png" : "/fixture/worktree/images/example.png";
    const relative = "./images/example.png";
    await page.evaluate(({ previewImage, root, path }) => {
      window.publish("working", [{ id: "7", project: "Test", name: "Lens", worktree_path: root }]);
      window.reply = action => {
        if (action.method === "ReadFile" && action.args.path === path) return { path, data: previewImage };
        if (action.method === "ReadFile") throw Error("File unavailable");
        return {};
      };
    }, { previewImage, root, path });
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    const chat = page.locator("#chat");
    await push(page, { reset: true, items: [item("a:0", "text", { text: `Screenshot ready.\n\n${relative}` })] });
    const link = chat.getByRole("link", { name: relative });
    assert.equal(await link.count(), 1);
    await chat.locator(".chat-image-preview:not([hidden]) img").waitFor();
    const screenshots = process.env.MOOMUX_CHAT_IMAGE_SCREENSHOTS;
    if (screenshots && platform === "Mac") {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${screenshots}/relative-${process.env.MOOMUX_TEST_ENGINE || "chromium"}-${colorScheme}.png` });
      }
    }
    await press(page, link);
    const viewer = page.getByRole("dialog", { name: "example.png" });
    const image = viewer.getByRole("img", { name: "example.png" });
    await image.waitFor();
    const back = viewer.getByRole("button", { name: "Back to chat" });
    assert.equal(await back.evaluate(button => button.classList.contains("chrome-glass-button")), true);
    assert.ok((await back.boundingBox()).height >= 44);
    const resetZoom = viewer.getByRole("button", { name: "Reset image zoom" });
    const zoomOut = viewer.getByRole("button", { name: "Zoom out" });
    const bounds = await image.boundingBox();
    assert.equal(await zoomOut.isDisabled(), true);
    await press(page, viewer.getByRole("button", { name: "Zoom in" }));
    assert.equal(await resetZoom.textContent(), "125%");
    assert.ok(Math.abs((await image.boundingBox()).width - bounds.width * 1.25) < 1);
    await press(page, zoomOut);
    assert.equal(await resetZoom.textContent(), "100%");
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + Math.min(bounds.height / 2, 80);
    if (device.isMobile) {
      const { send: touch } = await touchscreen(page);
      const points = span => [-1, 1].map((sign, id) => ({ id, x: x + sign * span / 2, y }));
      await touch("touchStart", points(40));
      await touch("touchMove", points(80));
      await touch("touchEnd");
    } else {
      await image.dispatchEvent("wheel", { ctrlKey: true, deltaY: -150 * Math.log(2), clientX: x, clientY: y, cancelable: true, bubbles: true });
    }
    assert.equal(await resetZoom.textContent(), "200%");
    assert.ok(await viewer.getByRole("region", { name: "File contents" }).evaluate(body => body.scrollWidth > body.clientWidth));
    if (screenshots && platform === "Mac") {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${screenshots}/zoom-${process.env.MOOMUX_TEST_ENGINE || "chromium"}-${colorScheme}.png` });
      }
    }
    await press(page, resetZoom);
    assert.equal(await resetZoom.textContent(), "100%");
    await press(page, viewer.getByRole("button", { name: "Zoom in" }));
    await press(page, back);
    await viewer.waitFor({ state: "hidden" });
    await press(page, link);
    assert.equal(await resetZoom.textContent(), "100%");
    await press(page, back);

    await push(page, { reset: false, items: [item("a:1", "text", { text: "![Screenshot](images/example.png)" })] });
    await chat.locator('[data-chat-id="a:1"] .chat-image-preview:not([hidden]) img').waitFor();
    assert.deepEqual(await sent(page, "ReadFile"), [{ method: "ReadFile", args: { id: "7", path } }]);
  });

  test(`${platform}: Chat shows clickable previews for image paths`, async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const previewImage = await readFile(new URL("../Resources/PeekabooPlate.png", import.meta.url), "base64");
    const path = platform === "Windows" ? "C:\\Temp\\moomux-images\\snap.png"
      : "/var/folders/fixture/T/moomux-images/snap.png";
    const markdownPath = platform === "Windows" ? "C:/Temp/moomux-images/screen shot.png"
      : "/tmp/moomux-images/screen shot.png";
    const missing = "/tmp/moomux-images/missing.png";
    await page.evaluate(({ previewImage, path, markdownPath }) => {
      window.reply = action => {
        if (action.method === "ReadFile" && [path, markdownPath].includes(action.args.path)) {
          return { path: action.args.path, data: previewImage };
        }
        if (action.method === "ReadFile") throw Error("File unavailable");
        return {};
      };
    }, { previewImage, path, markdownPath });
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    const chat = page.locator("#chat");
    const message = (id, text) => ({ ...item(id, "text", { text }), role: "user" });
    await push(page, { reset: true, items: [
      message("u:0", `See ${path}`),
      item("a:0", "text", { text: `The attachment is at \`${path}\`. [Web image](https://example.test/cat.png).` }),
      item("a:2", "text", { text: `[Open screenshot](<${markdownPath}>) ![Inline screenshot](<${markdownPath}>) ![Remote screenshot](https://example.test/remote.png)` }),
      item("a:1", "text", { text: `Old attachment: ${missing}` }),
    ] });
    const links = chat.locator(".chat-image-link");
    assert.equal(await links.count(), 5);
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".chat-image-preview:not([hidden]) img")].filter(img => img.naturalWidth > 0).length === 4);
    const aligned = await chat.locator(".chat-image-preview:not([hidden])").evaluateAll(previews => previews.map(preview => {
      const message = preview.closest(".chat-msg");
      const bubble = message.getBoundingClientRect();
      const image = preview.getBoundingClientRect();
      return message.classList.contains("user")
        ? Math.abs(bubble.right - parseFloat(getComputedStyle(message).paddingRight) - image.right) < 1
        : Math.abs(bubble.left - image.left) < 1;
    }));
    assert.deepEqual(aligned, [true, true, true, true], "user thumbnails align right and assistant thumbnails align left");
    assert.equal(await chat.getByRole("link", { name: "Web image" }).getAttribute("href"), "https://example.test/cat.png");
    assert.equal(await chat.getByRole("img", { name: "Remote screenshot" }).count(), 0);
    await press(page, chat.getByRole("link", { name: "Inline screenshot" }));
    const screenshot = page.getByRole("dialog", { name: "screen shot.png" });
    await screenshot.getByRole("img", { name: "screen shot.png" }).waitFor();
    await press(page, screenshot.getByRole("button", { name: "Back to chat" }));
    await press(page, chat.getByRole("link", { name: "Open screenshot" }));
    await screenshot.getByRole("img", { name: "screen shot.png" }).waitFor();
    await press(page, screenshot.getByRole("button", { name: "Back to chat" }));
    const screenshots = process.env.MOOMUX_CHAT_IMAGE_SCREENSHOTS;
    if (screenshots && platform === "Mac") {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${screenshots}/chat-images-${process.env.MOOMUX_TEST_ENGINE || "chromium"}-${colorScheme}.png` });
      }
    }
    await press(page, chat.locator(".chat-image-preview img").first());
    const file = page.getByRole("dialog", { name: "snap.png" });
    await file.getByRole("img", { name: "snap.png" }).waitFor();
    assert.equal(await file.getByRole("img").evaluate(img => img.naturalWidth), 600);
    await press(page, file.getByRole("button", { name: "Back to chat" }));
    await press(page, links.first());
    await file.getByRole("img", { name: "snap.png" }).waitFor();
    await press(page, file.getByRole("button", { name: "Back to chat" }));
    await press(page, links.last());
    const alert = page.getByRole("alertdialog");
    await alert.getByText(`Unable to preview ${missing}`).waitFor();
    await press(page, alert.getByRole("button", { name: "OK" }));

    await chat.getByRole("textbox", { name: "Message" }).fill(`"${path}" have a look`);
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .chat-image-preview img").waitFor();
    await push(page, { reset: false, items: [message("u:1", "[Image #1] have a look")] });
    await chat.locator('[data-chat-id="u:1"] .chat-image-preview img').waitFor();
    assert.equal(await chat.locator(".chat-sent .chat-image-link").count(), 0);
    assert.deepEqual(await page.evaluate(path =>
      window.actions.filter(a => a.method === "ReadFile" && a.args.path === path), path),
    [{ method: "ReadFile", args: { id: "7", path } }]);
  });
}
