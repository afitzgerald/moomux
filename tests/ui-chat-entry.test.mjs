import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";
import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import {
  mac, desktops, phones, openApp, press, button, push, calls, resizeVisualViewport, openChat,
  openSavedChat, item, sent,
} from "./ui-chat-fixtures.mjs";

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
    // The turn ends without it.
    await page.evaluate(() => window.publish("done"));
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

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Terminal is the default and session choices override the Chat preference", async t => {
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
    await press(page, lens);
    await page.waitForFunction(() => window.calls.includes("attach"));
    assert.ok(!(await calls(page)).includes("conversation"));
    await back();
    await press(page, device.isMobile ? button(page, "List options") : page.locator("#mac-workspace-options"));
    await press(page, button(page, "Settings…"));
    const sheet = page.locator(device.isMobile ? "#phone-settings" : "#settings-sheet");
    if (!device.isMobile) await press(page, button(page, "General"));
    const preference = sheet.getByLabel("Open in Chat by Default");
    assert.equal(await preference.isChecked(), false);
    await press(page, preference);
    assert.equal(await preference.isChecked(), true);
    await page.reload();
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
}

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

// Older Chromium takes only colors in light-dark() and drops the whole line for a gradient. The browsers these tests run
// in take both, so read the styles: on an Android WebView two of the four buttons over a chat were gray.
test("light-dark() only holds colors", () => {
  const ui = new URL("../ui/", import.meta.url);
  const bad = readdirSync(ui, { recursive: true }).filter(name => /\.(css|vue)$/.test(name)).flatMap(name =>
    (readFileSync(new URL(name, ui), "utf8").match(/light-dark\(\s*[\w-]*(gradient|url|image-set)\(.*/g) || []).map(line => `${name}: ${line}`));
  assert.deepEqual(bad, []);
});
