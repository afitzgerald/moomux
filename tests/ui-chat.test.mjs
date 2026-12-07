import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const mac = { userAgent: "Macintosh", viewport: { width: 1060, height: 800 } };
const phones = phoneUserAgents.map(([platform, userAgent]) =>
  [platform, { userAgent, viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }]);

let browser;
before(async () => { browser = await launchBrowser(); });
after(() => browser?.close());

async function openApp(t, { device = mac, oldCore = false, state = "working", chatOn = false } = {}) {
  const page = await browser.newPage(device);
  t.after(() => page.close());
  await page.addInitScript(([desktop, oldCore, state, chatOn]) => {
    window.moomuxDesktop = desktop;
    if (chatOn) localStorage.setItem("chatSessions", JSON.stringify(["fixture.invalid|7"]));
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("WhatsNew.lastSeenVersion", "999.0.0");
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      window.calls.push(method);
      if (method === "watch") {
        window.publish = (state, sessions = [{ id: "7", project: "Test", name: "Lens", worktree_path: "/w" }]) =>
          args.snapshots.onmessage({ sessions, views: state ? { 7: { state } } : {} });
        window.publish(state);
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") return new Promise(() => {});
      if (method === "conversation") {
        if (oldCore) throw 'unknown method "Conversation"';
        window.chat = args;
        return new Promise(() => {});
      }
      if (method === "session_action") {
        (window.actions ||= []).push(args.action);
        if (window.reply && args.action.method !== "Config") return window.reply(args.action);
        return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
      }
    } } };
  }, [!device.isMobile, oldCore, state, chatOn]);
  await gotoStoredApp(page);
  return page;
}

const press = (page, locator) => page.evaluate(() => window.moomuxDesktop) .then(desktop => desktop ? locator.click() : locator.tap());
const button = (page, name) => page.getByRole("button", { name, exact: true });
const push = (page, frame) => page.evaluate(frame => window.chat.frames.onmessage(frame), frame);
const calls = page => page.evaluate(() => window.calls);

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
  ] });
  const chat = page.locator("#chat");
  await chat.locator("strong", { hasText: "bold" }).waitFor();
  assert.equal(await chat.getByText("fix it").count(), 1);
  const thinking = chat.locator(".chat-thinking");
  assert.equal(await thinking.evaluate(d => d.open), false);
  const call = chat.locator('[data-tool-id="t1"]');
  assert.match(await call.locator("summary").textContent(), /Bash.*git status/);
  assert.match(await call.textContent(), /<img src=x onerror/);
  assert.equal(await chat.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await chat.locator("details", { hasText: "Background task update" }).count(), 1);
  assert.equal(await chat.locator("details", { hasText: "server_tool_use" }).count(), 1);
  assert.ok(await chat.getByText("Earlier messages are in the terminal.").count());
  await press(page, chat.getByRole("button", { name: "Open in terminal" }).last());
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.ok((await calls(page)).includes("conversation_stop"));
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

test("an older core says to update, and Terminal still works", async t => {
  const page = await openApp(t, { oldCore: true });
  await press(page, page.getByRole("button", { name: "Lens: working" }));
  await press(page, button(page, "Chat"));
  await page.locator("#chat").getByText("Chat needs a newer moomux on this computer.").waitFor();
  await press(page, button(page, "Terminal"));
  await page.locator("#terminal:not([hidden])").waitFor();
});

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

test("edits show their diff below the closed call, with unchanged lines as context", async t => {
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

test("tool calls between messages fold into one closed count", async t => {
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
  await page.waitForFunction(() => document.querySelectorAll("#chat .chat-steps").length === 2);
  assert.deepEqual(await groups.evaluateAll(g => g.map(d => [d.open, d.querySelector("summary").textContent])),
    [[false, "Ran 2 shell commands, read 1 file"], [false, "Ran 1 shell command"]]);
  assert.deepEqual(await page.locator("#chat .chat-list > *").evaluateAll(r => r.map(e => e.className)),
    ["chat-msg user", "chat-steps", "chat-msg assistant", "chat-steps"]);
  await push(page, { reset: false, more: false, items: [item("a:7", "tool_call", { tool: "Grep", summary: "x", tool_id: "f5" })] });
  assert.equal(await groups.last().locator(":scope > summary").textContent(), "Ran 1 shell command, searched for 1 pattern", "a later call joins the open run");
  await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "f4", text: "M a.ts",
    patch: [{ file: "/w/a.ts", hunks: [{ old_start: 1, new_start: 1, lines: ["-a", "+b"] }] }] }), role: "user" }] });
  assert.equal(await page.locator('#chat .chat-list > .chat-change > [data-tool-id="f4"]').count(), 1, "a call that changed files leaves the fold");
  assert.equal(await groups.last().locator(":scope > summary").textContent(), "Searched for 1 pattern");
});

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
  assert.equal(await page.locator("#chat .chat-steps > summary").last().textContent(), "Called Claude Docs: update, called linear: save issue");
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
  assert.equal(await page.locator("#chat .chat-steps > summary").textContent(), "Ran 1 shell command, read 1 file · 1 failed");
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
  assert.match(await menu.locator("pre").textContent(), /☐ Color\s+Pick a color/);
  assert.deepEqual(await menu.getByRole("button").allTextContents(),
    ["1. Red", "2. Green", "3. Type something.", "4. Chat about this", "Cancel"]);
  await press(page, button(page, "2. Green"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2"] } }]);
  await page.evaluate(() => window.publish("working"));
  await menu.waitFor({ state: "hidden" });
});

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

test("an option that asks for typed text presses its key and opens the terminal to type in", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await press(page, button(page, "3. Type something."));
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["3"] } }]);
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
  assert.match(await busy.textContent(), /^Working · \ds$/);
  await page.clock.runFor(1000);
  assert.match(await busy.textContent(), /· [1-9]s$/);
  await page.evaluate(() => window.publish("done"));
  await busy.waitFor({ state: "hidden" });
});

test("a sent message shows Sending, then Working before the session's state catches up", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.sent = r; }) : {}; });
  await page.evaluate(() => window.publish("done"));
  const busy = page.locator("#chat .chat-busy");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("go");
  await box.press("Enter");
  await page.waitForFunction(() => document.querySelector("#chat .chat-busy")?.textContent === "Sending");
  await page.evaluate(() => window.sent({}));
  await page.waitForFunction(() => /^Working/.test(document.querySelector("#chat .chat-busy").textContent));
  await page.evaluate(() => { window.publish("working"); window.publish("done"); });
  await busy.waitFor({ state: "hidden" });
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
  assert.equal(await menu.locator("pre").textContent(), "←  ☐ Diff style  ☐ Next  ✔ Submit  →\n\nWhich diff style should your viewer use?");
  // There a digit only moves the cursor; Enter picks.
  await press(page, button(page, "2. Side by side"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2", "Enter"] } }]);
});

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

const focused = page => page.evaluate(() => document.activeElement === document.querySelector("#chat textarea"));
const blur = page => page.evaluate(() => document.activeElement.blur());
const clickItems = [item("a:0", "text", { text: "hello from claude" }),
  item("a:1", "tool_call", { tool: "Bash", tool_id: "f1", text: '{"command":"gh pr create --title x","description":"Open the PR"}' }),
  { ...item("r:1", "tool_result", { tool_id: "f1", text: "https://github.com/o/r/pull/42\n" }), role: "user" }];

const desktops = [["Mac", mac], ["Windows", { ...mac, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }],
  ["Ubuntu", { ...mac, userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)" }]];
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
