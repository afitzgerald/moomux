import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { touchscreen } from "./ui-browser.mjs";
import {
  mac, desktops, phones, openApp, press, button, push, calls, openChat, openSavedChat, item, sent, screenAsk, afterResize, watchPaint, painted, moves, atRest } from "./ui-chat-fixtures.mjs";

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
  assert.equal(await chat.locator(".chat-list > .chat-msg[data-narration] strong").textContent(), "bold", "text before a call stays in the conversation");
  assert.equal(await chat.getByText("fix it").count(), 1);
  assert.match(await chat.locator(".chat-steps .chat-thinking").textContent(), /plan the fix/);
  const call = chat.locator('[data-tool-id="t1"]');
  assert.match(await call.locator("summary").textContent(), /Run git status.*failed/s);
  assert.match(await call.textContent(), /<img src=x onerror/);
  assert.equal(await chat.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await chat.locator(".chat-steps details.chat-event", { hasText: "Background task update" }).count(), 1);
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
  await page.evaluate(() => window.publish("idle"));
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

test("the agent's words stay in the conversation, with one line of work between them", async t => {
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
  const summary = group => group.locator(".chat-steps-did").allTextContents();
  const calls = group => group.evaluateAll(g => g.map(x => [...x.querySelectorAll(".chat-calls > .chat-card > summary")].map(s => s.textContent.trim())));
  const rows = () => page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(r => r.map(e => e.className));
  await page.waitForFunction(() => document.querySelectorAll("#chat .chat-steps").length === 2);
  assert.deepEqual(await groups.evaluateAll(g => g.map(d => d.open)), [false, true], "only the work going on now is open");
  assert.deepEqual(await summary(groups), ["Ran 2 commands · read 1 file", "Ran 1 command"]);
  assert.deepEqual(await calls(groups), [["Ran ls", "Ran pwd", "Read a.ts"], ["Running git status"]]);
  assert.deepEqual(await rows(), ["chat-msg user", "chat-steps", "chat-msg assistant", "chat-steps"]);
  assert.equal(await page.locator("#chat .chat-actions").count(), 0, "words before more work are not the reply: no time, Copy or Quote");
  await push(page, { reset: false, more: false, items: [item("a:7", "text", { text: "all **set**" })] });
  assert.deepEqual(await rows(), ["chat-msg user", "chat-steps", "chat-msg assistant", "chat-steps", "chat-msg assistant"]);
  assert.equal(await page.locator("#chat .chat-actions").count(), 0, "the turn still runs, so these may not be its last words");
  await page.evaluate(() => window.publish("idle"));
  await page.waitForFunction(() => document.querySelectorAll("#chat .chat-actions").length === 1, null, { timeout: 5000 });
  // An update from the background after the reply leaves it the reply.
  await push(page, { reset: false, more: false, items: [{ ...item("n:0", "note", { summary: "task-notification", text: "<summary>Build finished</summary>" }), role: "user" }] });
  assert.equal(await page.locator("#chat .chat-actions").count(), 1);
  assert.deepEqual((await summary(groups)).at(-1), "Build finished");
  await push(page, { reset: false, more: false, items: [item("a:8", "tool_call", { tool: "Grep", summary: "x", tool_id: "f5" })] });
  assert.deepEqual(await summary(groups), ["Ran 2 commands · read 1 file", "Ran 1 command", "Searched once"], "more work joins the update's line");
  await push(page, { reset: false, more: false, items: [{ ...item("r:1", "tool_result", { tool_id: "f4", text: "M a.ts",
    patch: [{ file: "/w/a.ts", hunks: [{ old_start: 1, new_start: 1, lines: ["-a", "+b"] }] }] }), role: "user" }] });
  assert.equal(await page.locator('#chat .chat-steps .chat-calls > .chat-change > [data-tool-id="f4"]').count(), 1, "a call that changed files stays in the log, with its diff");
  assert.deepEqual(await summary(groups), ["Ran 2 commands · read 1 file", "Edited 1 file · ran 1 command", "Searched once"], "a command's patch counts the file it changed");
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
  assert.equal(await page.locator('[data-tool-id="p1"] .chat-row-target').textContent(), "src/a.ts");
  assert.deepEqual(await page.locator(".chat-diff-file").allTextContents(), ["src/b.ts", "/elsewhere/c.ts"]);
  assert.deepEqual((await page.locator("#chat .chat-steps .chat-calls > .chat-card > summary").allTextContents()).map(s => s.trim()),
    ["Reading src/a.ts", "Claude Docs: update", "linear: save issue"]);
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
  assert.equal((await bash.locator("summary").textContent()).replace(/\s+/g, " ").trim(), "List files failed");
  assert.equal(await bash.locator("pre").first().textContent(), "ls\npwd");
  assert.equal(await bash.locator(".chat-result").textContent(), "red ok");
  assert.equal(await page.locator('[data-tool-id="c2"] pre').first().textContent(), "file_path: /w/a.ts\nlimit: 5");
  assert.deepEqual(await page.locator("#chat .chat-steps > summary > *").allTextContents(), ["Ran 1 command · read 1 file", "1 failed"]);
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
    ["Conversation compacted"]);
  assert.deepEqual(await page.locator("#chat .chat-steps-did").allTextContents(), ['Background command "build" completed (exit code 0)']);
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
    // Its color reads as well as the text around it, and a thumb gets 44px, clear of Send.
    const link = pr.getByRole("link");
    assert.equal(await link.evaluate(a => getComputedStyle(a).color), await page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--chat-ink)";
      document.querySelector("#chat").append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    }));
    if (device.isMobile) {
      assert.ok(await link.evaluate(a => parseFloat(getComputedStyle(a, "::before").height)) >= 44);
      assert.ok(await page.locator("#chat .chat-go").evaluate(go => {
        const { left, width, bottom } = go.getBoundingClientRect();
        return go.contains(document.elementFromPoint(left + width / 2, bottom - 2));
      }));
    }
    await press(page, link);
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
    assert.equal(await chat.locator(".chat-msg.user").evaluate(m => getComputedStyle(m, "::before").content), '"You: "', "screen readers hear whose it is");
    assert.deepEqual(await chat.locator(".chat-steps > summary > *").allTextContents(), ["Ran 1 command", "1 failed"]);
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
    // The composer is one box: attach, message, mic and the round button inside one border.
    const form = await chat.locator(".chat-compose").boundingBox();
    for (const name of ["Attach", "Stop"]) {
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
    assert.equal(await page.locator(".chat-steps-did").textContent(), "Edited 1 file", "the call and its patch name one file");
    await page.evaluate(() => window.publish("idle"));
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
    await page.evaluate(() => window.publish("idle"));
    const quote = button(page, "Quote in your message");
    await page.locator(".chat-msg strong").evaluate(el => {
      const r = document.createRange(); r.selectNodeContents(el);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    });
    await press(page, quote);
    assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "> Keep this part.\n\n");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    if (device.hasTouch) for (const name of ["Copy the reply", "Quote in your message"]) {
      const b = await button(page, name).boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44);
    }
  });
}

// What the agent says while it works may not be its last word, so nothing under it calls it the reply.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  const you = (id, text) => ({ ...item(id, "text", { text }), role: "user" });
  const footed = page => page.locator("#chat .chat-actions").evaluateAll(rows => rows.map(r => r.previousElementSibling.dataset.chatId));
  const waitFooted = (page, ids) => page.waitForFunction(ids =>
    JSON.stringify([...document.querySelectorAll("#chat .chat-actions")].map(r => r.previousElementSibling.dataset.chatId)) === ids, JSON.stringify(ids), { timeout: 5000 });

  test(`${platform}: a reply gets its time, Copy and Quote when its turn ends, and an older reply keeps its own`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, more: false, transcript: "one", items: [you("u:0", "Can it resume?"), item("a:0", "text", { text: "It can." }),
      you("u:1", "Do it."), item("a:1", "text", { text: "Looking first." })] });
    await page.locator('[data-chat-id="a:1"]').waitFor();
    assert.deepEqual(await footed(page), ["a:0"]);
    await push(page, { items: [item("a:2", "text", { text: "Uploads resume now." })] });
    await page.evaluate(() => window.publish("needs-input"));
    await page.locator('[data-chat-id="a:2"]').waitFor();
    assert.deepEqual(await footed(page), ["a:0"], "a question is not the end of the turn");
    await page.evaluate(() => window.publish("idle"));
    await waitFooted(page, ["a:0", "a:2"]);
    if (device === mac) {
      // The reply that just finished shows its buttons until the pointer has been there.
      const shown = id => page.locator(`[data-chat-id="${id}"] + .chat-actions > .chat-action`).first().evaluate(b => getComputedStyle(b).opacity);
      assert.equal(await shown("a:0"), "0");
      assert.equal(await shown("a:2"), "1");
      await page.locator('[data-chat-id="a:2"]').hover();
      await page.getByRole("textbox", { name: "Message" }).hover();
      await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-chat-id="a:2"] + .chat-actions > .chat-action')).opacity === "0", null, { timeout: 5000 });
    }

    // Sending starts a turn, but the reply on screen is already finished.
    await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(resolve => { window.accept = () => resolve({}); }) : {}; });
    await page.getByRole("textbox", { name: "Message" }).fill("Now test it.");
    await press(page, button(page, "Send"));
    await page.locator("#chat .chat-sent .pending").waitFor();
    assert.deepEqual(await footed(page), ["a:0", "a:2"]);
    await page.evaluate(() => { window.publish("working"); window.accept(); });
    await push(page, { items: [you("u:2", "Now test it."), item("a:3", "text", { text: "Running the tests." })] });
    await page.locator('[data-chat-id="a:3"]').waitFor();
    assert.deepEqual(await footed(page), ["a:0", "a:2"]);
  });

  test(`${platform}: Copy and Quote answer the keyboard, and only a failed copy needs words`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => {
      window.copied = [];
      const write = async text => { if (window.refuse) throw Error("no"); window.copied.push(text); };
      if (/Android/.test(navigator.userAgent)) window.moomuxAndroidClipboard = { postMessage: write };
      else Object.defineProperty(navigator, "clipboard", { value: { writeText: write } });
      window.publish("idle");
    });
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "It **can**." })] });
    const copy = button(page, "Copy the reply"), note = page.locator("#chat .chat-actions [role=status]");
    await copy.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#chat .chat-actions [role=status]")?.textContent === "Copied", null, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.copied), ["It **can**."]);
    assert.ok((await note.boundingBox()).width <= 1, "the tick says it on screen");
    await page.evaluate(() => { window.refuse = true; });
    await copy.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("#chat .chat-actions [role=status]")?.textContent === "Couldn’t copy", null, { timeout: 5000 });
    assert.ok((await note.boundingBox()).width > 20);
    await button(page, "Quote in your message").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "> It **can**.\n\n");
  });

  test(`${platform}: a reply that arrives washes in block by block, and history stands still`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const text = Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n");
    const motion = id => page.locator(`[data-chat-id="${id}"] > *`).evaluateAll(blocks => blocks.map(b => {
      const s = getComputedStyle(b);
      return s.animationName === "none" ? null : Math.round(parseFloat(s.animationDelay) * 1000);
    }));
    await push(page, { reset: true, more: false, transcript: "one", items: [you("u:0", "go"), item("a:0", "text", { text })] });
    await page.locator('[data-chat-id="a:0"]').waitFor();
    assert.deepEqual(await motion("a:0"), Array(10).fill(null));
    // The scroll follows the final layout from the first frame: the blocks only fade and slide.
    const heights = await page.evaluate(async item => {
      const area = document.querySelector("#chat .chat-scroll"), frame = () => new Promise(requestAnimationFrame);
      window.chat.frames.onmessage({ items: [item] });
      while (!document.querySelector('[data-chat-id="a:1"]')) await frame();
      const first = area.scrollHeight;
      await Promise.all(document.getAnimations().filter(a => a.animationName === "chat-wash").map(a => a.finished));
      return [first, area.scrollHeight];
    }, item("a:1", "text", { text }));
    assert.equal(heights[0], heights[1]);
    assert.deepEqual(await motion("a:1"), [0, 45, 90, 135, 180, 225, 270, 300, 300, 300]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await motion("a:1"), Array(10).fill(null));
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
  await page.evaluate(() => window.publish("idle"));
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
  assert.equal(await page.locator("#chat .chat-row-ring").count(), 0, "a drawn chart is not waiting for anything");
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
    assert.equal(await copy.evaluate(b => getComputedStyle(b).opacity), "1", "shown without a pointer on the block");
    await press(page, copy);
    await blocks.first().getByRole("button", { name: "Copied", exact: true }).waitFor();
    await copy.waitFor({ timeout: 3000 });
    // The indented block has no language.
    assert.equal(await blocks.nth(1).evaluate(b => getComputedStyle(b, "::before").content), '"text"');
    await press(page, blocks.nth(1).getByRole("button", { name: "Copy" }));
    assert.deepEqual(await page.evaluate(() => window.copied), [code, "ls -la"]);
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    await page.evaluate(() => {
      window.moomuxAndroidClipboard = { postMessage() { throw Error("refused"); } };
    });
    await press(page, copy);
    const failed = blocks.first().getByRole("button", { name: "Couldn’t copy", exact: true });
    await failed.waitFor();
    assert.ok(await failed.evaluate(b => parseFloat(getComputedStyle(b).fontSize) >= 12), "a failure shows its words");
    // High contrast replaces backgrounds, which is how the icons are drawn.
    await page.emulateMedia({ forcedColors: "active" });
    if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
      const [icon, block] = await blocks.first().evaluate(b => [getComputedStyle(b.querySelector(".chat-wrap"), "::before"), getComputedStyle(b)].map(s => s.backgroundColor));
      assert.notEqual(icon, block);
    }
  });

  test(`${platform}: long code scrolls sideways on a computer and wraps on a phone, for every block at once`, async t => {
    const page = await openSavedChat(t, device);
    const line = "const answer = [" + "'a long entry', ".repeat(20) + "];";
    const code = Array.from({ length: 63 }, (_, i) => i === 2 ? line : `line(${i + 1});`).join("\n");
    const reply = { reset: true, more: false, transcript: "one", items: [
      item("a:0", "text", { text: `${"Before.\n\n".repeat(30)}\`\`\`js\n${line}\n\`\`\`\n\nThen:\n\n\`\`\`js\n${code}\n\`\`\`` })] };
    await push(page, reply);
    const blocks = page.locator("#chat .chat-code"), pres = blocks.locator("pre");
    const wrap = blocks.getByRole("button", { name: "Wrap lines" });
    const wide = wanted => page.waitForFunction(wanted => [...document.querySelectorAll("#chat .chat-code pre")]
      .every(p => (p.scrollWidth > p.clientWidth) === wanted && (p.tabIndex === 0) === wanted && p.classList.contains("more-right") === wanted), wanted, { timeout: 3000 });
    const pressed = () => wrap.evaluateAll(all => all.map(b => b.ariaPressed));
    const phone = device !== mac;
    await wide(!phone);
    assert.deepEqual(await pressed(), [String(phone), String(phone)]);
    assert.equal(await pres.first().locator("code").evaluate(c => getComputedStyle(c).fontSize), "13px");
    assert.deepEqual(await pres.evaluateAll(all => all.map(p => [p.role, p.ariaLabel])), Array(2).fill(phone ? [null, null] : ["group", "Code, js"]), "a keyboard stop has a name");
    if (phone) assert.ok(await wrap.first().evaluate(b => b.offsetWidth >= 44 && b.offsetHeight >= 44), "a full touch target");

    // The button that was pressed stays under the finger while the code above it changes height.
    const second = () => wrap.last().evaluate(b => Math.round(b.getBoundingClientRect().top));
    await wrap.last().evaluate(b => b.scrollIntoView({ block: "center" }));
    await afterResize(page);
    const top = await second();
    await press(page, wrap.last());
    await wide(phone);
    await afterResize(page);
    assert.ok(Math.abs(await second() - top) <= 1, `${top} moved to ${await second()}`);
    assert.deepEqual(await pressed(), [String(!phone), String(!phone)]);
    await page.reload();
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    await push(page, reply);
    await wide(phone);
    assert.deepEqual(await pressed(), [String(!phone), String(!phone)], "remembered after the app starts again");

    if (!phone) await press(page, wrap.first());
    await wide(true);
    await pres.first().evaluate(p => { p.scrollLeft = p.scrollWidth; });
    await page.waitForFunction(() => document.querySelector("#chat .chat-code pre").className === "more-left");

    // The long block shows its first 20 lines, and opening it doesn't pull a reader at the end of the chat further down.
    const height = () => blocks.last().evaluate(b => b.offsetHeight);
    const folded = await height();
    assert.ok(folded > 20 * 20 && folded < 20 * 20 + 110, `folded: ${folded}`);
    assert.equal(await blocks.first().locator(".chat-more").count(), 0);
    const scroll = page.locator("#chat .chat-scroll");
    await scroll.evaluate(s => { s.scrollTop = s.scrollHeight; });
    await afterResize(page);
    const at = await second();
    await press(page, button(page, "Show all 63 lines"));
    await afterResize(page);
    assert.ok(await height() > 63 * 20);
    assert.ok(Math.abs(await second() - at) <= 1, "the code stays in place");
    const less = button(page, "Show less");
    await less.scrollIntoViewIfNeeded();
    await afterResize(page);
    const end = (await less.boundingBox()).y;
    await press(page, less);
    await afterResize(page);
    assert.equal(await height(), folded);
    const more = (await button(page, "Show all 63 lines").boundingBox()).y;
    assert.ok(Math.abs(more - end) <= 1, `${end} moved to ${more}`);
    assert.ok(await scroll.evaluate(x => x.scrollWidth <= x.clientWidth), "the chat doesn't scroll sideways");
  });

  test(`${platform}: a table lines up numbers and gives its room to the text`, async t => {
    const page = await openSavedChat(t, device);
    await page.setViewportSize({ width: device === mac ? 1060 : 375, height: 800 });
    const samples = ["-3", "$1,200.50", "42%", "13px", "8 min", "—", "3 of 5", "v2"];
    const long = "The queue keeps the offset, and the client sends only the rest of the file";
    const table = (...rows) => rows.map(r => `| ${r.join(" | ")} |`).join("\n");
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: [
      table(samples.map((_, i) => `H${i}`), samples.map(() => "---"), samples, samples.map(() => "")),
      table(["Which upload state", "Time", "What happens"], ["---", "---", "---"], ["Waiting for a slot", "1,204", long], ["Done", "7", "Nothing"]),
      table(["a", "b", "c"], [":--", ":-:", "--:"], ["1", "x", "y"]),
      table(["One", "Two", "Three"], ["---", "---", "---"], [long, long, long]),
    ].join("\n\n") })] });
    const tables = page.locator("#chat .chat-table");
    await tables.last().waitFor();
    const aligns = n => tables.nth(n).locator("tr").evaluateAll(rows => rows.map(r => [...r.cells].map(c => getComputedStyle(c).textAlign)));
    const numbers = [...Array(5).fill("right"), ...Array(3).fill("start")];
    assert.deepEqual(await aligns(0), [numbers, numbers, numbers], "headers included");
    assert.match(await tables.first().locator("td").first().evaluate(c => getComputedStyle(c).fontVariantNumeric), /tabular-nums/);
    assert.deepEqual((await aligns(1))[1], ["start", "right", "start"]);
    assert.deepEqual((await aligns(2))[1], ["left", "center", "right"], "the Markdown's own alignment wins");
    // Short labels and numbers stay on one line; the text has the rest.
    const cells = await tables.nth(1).locator("tbody tr").first().locator("td").evaluateAll(all => all.map(c => {
      const range = document.createRange();
      range.selectNodeContents(c);
      return { lines: new Set([...range.getClientRects()].map(r => Math.round(r.top))).size, width: c.offsetWidth };
    }));
    assert.deepEqual(cells.slice(0, 2).map(c => c.lines), [1, 1]);
    assert.ok(cells[2].width >= 144 && cells[2].width > cells[1].width, JSON.stringify(cells));
    // Three columns of text fit a computer. On a phone the table scrolls, and its edge fades.
    await page.waitForFunction(more => document.querySelectorAll("#chat .chat-table")[3].classList.contains("more-right") === more, device !== mac, { timeout: 3000 });
    assert.equal(await tables.last().evaluate(x => getComputedStyle(x).maskImage !== "none"), device !== mac);
    assert.equal(await tables.last().getAttribute("aria-label"), device === mac ? null : "Table");
  });

  test(`${platform}: a table without headings starts with its first row`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: "| | |\n|---|---|\n| Cause | A gradient |\n| Fix | One color |\n\n| Part | |\n|---|---|\n| Cause | A gradient |" })] });
    const tables = page.locator("#chat .chat-table");
    await tables.last().waitFor();
    assert.deepEqual(await page.locator("#chat thead").evaluateAll(all => all.map(x => x.checkVisibility())), [false, true]);
    const gap = await tables.first().evaluate(x => x.querySelector("tbody tr").getBoundingClientRect().top - x.getBoundingClientRect().top);
    assert.ok(gap <= 1.5, `${gap}px over the first row`);
  });
}

// The work going on now is open under its line, and folds when it is over.
const did = (id, tool, summary, args = {}, ts) => item(id, "tool_call", { tool, summary, tool_id: id, text: JSON.stringify(args), ...(ts && { ts }) });
const result = (id, fields) => ({ ...item(`${id}-r`, "tool_result", { tool_id: id, text: "ok", ...fields }), role: "user" });
const live = (page, ...items) => push(page, { reset: false, more: false, items });
const words = page => page.locator("#chat .chat-row").evaluateAll(all => all.map(r => [...r.children].filter(c => c.localName === "span" && c.textContent).map(c => c.textContent.trim()).join(" ")));
const planned = "- ✓ Find the bug\n- ● Fix the upload\n- ○ Test a resume\n- ○ Run the suite";
const reads = n => Array.from({ length: n }, (_, i) => did(`c${i}`, "Read", `/w/${i}.ts`));
for (const [platform, device] of [["Mac", mac], ...phones]) {
  const last = device === mac ? 4 : 3;
  test(`${platform}: work opens as it happens, shows its last ${last} steps, and folds when the agent speaks or stops`, async t => {
    const page = await openSavedChat(t, device);
    const steps = page.locator("#chat .chat-steps");
    const open = () => steps.evaluateAll(all => all.map(d => d.open));
    await push(page, { reset: true, more: false, items: [{ ...item("u", "text", { text: "go" }), role: "user" }] });
    await live(page, ...reads(2));
    assert.deepEqual(await open(), [true]);
    assert.equal(await page.locator(".chat-earlier").count(), 0);
    const step = page.locator("#chat .chat-busy-step");
    assert.equal(await step.textContent(), "Read 1.ts");
    assert.ok((await step.boundingBox()).width <= 1, "the rows already show the step");
    await live(page, result("c0"), ...reads(9).slice(2).flatMap((read, i) => [result(`c${i + 1}`), read]));
    assert.deepEqual(await words(page), ["Read 5.ts", "Read 6.ts", "Read 7.ts", "Reading 8.ts"].slice(-last));
    assert.equal(await page.locator(".chat-earlier").textContent(), `${9 - last} earlier steps`);
    await press(page, page.locator(".chat-earlier"));
    assert.equal((await words(page)).length, 9);
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Read 0.ts", "the focus moves to the first step");
    // Work that nobody touched folds as the agent speaks, and at the end of a turn without words.
    await live(page, item("a0", "text", { text: "Found it." }), did("e1", "Edit", "/w/a.ts"));
    assert.deepEqual(await open(), [true, true], "the reader asked for the first one's steps");
    await live(page, item("a1", "text", { text: "Next." }), did("e2", "Edit", "/w/b.ts"));
    assert.deepEqual(await open(), [true, false, true]);
    await page.evaluate(() => window.publish("idle"));
    await page.waitForFunction(() => !document.querySelector("#chat .chat-steps:last-of-type[open]"));
    assert.deepEqual(await open(), [true, false, false]);
    // A chat opened later shows its history closed.
    await push(page, { reset: true, more: false, items: [did("z1", "Read", "/w/z.ts"), result("z1")] });
    assert.deepEqual(await open(), [false]);
  });

  test(`${platform}: work stays closed or open once you choose, also after a reconnect`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const steps = page.locator("#chat .chat-steps");
    const open = () => steps.last().evaluate(d => d.open);
    const line = steps.last().locator(":scope > summary");
    const start = [{ ...item("u", "text", { text: "go" }), role: "user" }, ...reads(3)];
    await push(page, { reset: true, more: false, items: start });
    await press(page, line);
    assert.equal(await open(), false);
    const shimmer = () => line.locator(".chat-steps-did").evaluate(s => getComputedStyle(s).animationName);
    assert.equal(await shimmer(), "chat-shimmer");
    assert.ok((await page.locator("#chat .chat-busy-step").boundingBox()).width > 10, "the closed work leaves the step beside the cow");
    const more = [result("c2"), did("c3", "Bash", "ls")];
    await live(page, ...more);
    assert.equal(await open(), false, "more work leaves it closed");
    // The window of a reconnect can start inside the work.
    await push(page, { reset: true, more: false, items: [...start, ...more].slice(2) });
    assert.equal(await open(), false, "a reconnect leaves it closed");
    await line.press("Enter");
    assert.equal(await open(), true);
    assert.equal(await shimmer(), "none");
    await live(page, item("a", "text", { text: "Done." }));
    await page.evaluate(() => window.publish("idle"));
    assert.equal(await open(), true, "the end of the turn leaves it open");
    await push(page, { reset: true, more: false, items: [...start, ...more, item("a", "text", { text: "Done." })] });
    assert.equal(await open(), true, "and so does a reconnect");
  });

  test(`${platform}: each step says what it does, then what it did`, async t => {
    const page = await openSavedChat(t, device);
    const rings = () => page.locator("#chat .chat-row-ring").count();
    const at = s => new Date(Date.parse("2026-12-04T10:00:00Z") + s * 1000).toISOString();
    await push(page, { reset: true, more: false, items: [{ ...item("u", "text", { text: "go" }), role: "user" }] });
    await live(page, did("b1", "Bash", "npm test", { command: "npm test" }, at(0)), did("b2", "Bash", "npm run lint", { command: "npm run lint", description: "Check the style" }, at(0)));
    assert.deepEqual(await words(page), ["Running npm test", "Running: Check the style"]);
    assert.ok((await page.locator(".chat-row-said").boundingBox()).width <= 1, "the ring says it on screen");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.locator(".chat-row-ring").first().evaluate(r => getComputedStyle(r).animationName), "chat-cow-breathe");
    assert.equal(await rings(), 2);
    await live(page, result("b2", { ts: at(4) }));
    assert.equal(await rings(), 1, "each call settles on its own result");
    await live(page, result("b1", { error: true, ts: at(9) }));
    assert.equal(await rings(), 0);
    assert.deepEqual(await words(page), ["Run npm test failed", "Check the style"]);
    await live(page, did("e", "Edit", "/w/a.ts", { file_path: "/w/a.ts", old_string: "a", new_string: "b\nc" }, at(10)));
    assert.equal((await words(page)).at(-1), "Editing a.ts +2 −1", "the input's own lines, until the patch comes");
    assert.ok(await page.locator("#chat .chat-diff").isHidden(), "a diff waits until its row is opened");
    await live(page, result("e", { ts: at(42), patch: [{ file: "/w/a.ts", hunks: [{ old_start: 1, new_start: 1, lines: ["-a", "+b", "+c", "+d"] }] }] }));
    assert.equal((await words(page)).at(-1), "Edited a.ts +3 −1");
    await press(page, page.locator('[data-tool-id="e"] > summary'));
    await page.locator("#chat .chat-diff").waitFor();
    await press(page, page.locator('[data-tool-id="e"] > summary'));
    await page.locator("#chat .chat-diff").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".chat-took").count(), 0, "no time while it runs");
    const thought = "Two callers reset it:\n\n- the queue\n- the client\n\nKeeping it on the job fixes both, without a new column.";
    await live(page, item("a", "text", { text: "Now the rest." }), item("t", "thinking", { text: thought, ts: at(50) }), did("f", "WebFetch", "https://example.com", {}, at(51)));
    assert.deepEqual(await page.locator("#chat .chat-steps > summary").allTextContents(), ["Edited 1 file · ran 2 commands1 failed42s", "Opened 1 page"]);
    const thinking = page.locator("#chat .chat-thinking");
    assert.deepEqual(await thinking.locator("li").allTextContents(), ["the queue", "the client"]);
    assert.ok(await thinking.locator(".chat-fold").evaluate(f => f.clientHeight === 80 && f.scrollHeight > 80));
    await press(page, thinking.getByRole("button", { name: "Show all" }));
    assert.equal(await thinking.locator(".chat-fold").count(), 0);
    await live(page, did("w", "Write", "/w/n.txt", { file_path: "/w/n.txt", content: "a\nb\n" }), result("w"));
    assert.equal((await words(page)).at(-1), "Edited n.txt +2", "the newline at its end is not a line");
    await push(page, { reset: true, more: false, items: [{ ...did("n", "Read", "/w/n.ts"), ts: undefined }, { ...result("n"), ts: undefined }, item("a", "text", { text: "ok" })] });
    assert.equal(await page.locator(".chat-took").count(), 0, "no times, no time taken");
  });

  test(`${platform}: folding work never moves what you scrolled up to read`, async t => {
    const page = await openSavedChat(t, device);
    const area = page.locator("#chat .chat-scroll");
    const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join("\n\n");
    const start = [{ ...item("u", "text", { text: "go" }), role: "user" }, item("a", "text", { text }), ...reads(6)];
    const steps = page.locator("#chat .chat-steps").last();
    const words = page.getByText("Paragraph 39").first();
    const top = locator => locator.evaluate(e => e.getBoundingClientRect().top);
    const scrollUp = async () => {
      await afterResize(page);
      await area.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight - 120; });
      await page.locator(".chat-jump:not([hidden])").waitFor();
    };
    // Enough text comes after the work to fill its place: it folds.
    await push(page, { reset: true, more: false, items: start });
    await scrollUp();
    assert.ok((await page.locator("#chat .chat-busy-step").boundingBox()).width > 10, "scrolled up, the step is beside the cow again");
    let before = await top(words);
    await live(page, item("b", "text", { text }));
    await afterResize(page);
    assert.equal(await steps.evaluate(d => d.open), false);
    assert.ok(Math.abs(await top(words) - before) <= 1);
    // The turn ends without words: the fold would pull the page down, so the work stays open.
    await push(page, { reset: true, more: false, transcript: "two", items: start });
    await scrollUp();
    before = await top(words);
    await page.evaluate(() => window.publish("idle"));
    await page.locator("#chat .chat-busy").waitFor({ state: "hidden" });
    await afterResize(page);
    assert.ok(Math.abs(await top(words) - before) <= 1);
    assert.equal(await steps.evaluate(d => d.open), true);
    assert.ok(await page.locator(".chat-jump").isVisible());
    // An open step keeps its place in the list and its work open. The row you press stays where it is.
    await page.evaluate(() => window.publish("working"));
    await push(page, { reset: true, more: false, transcript: "three", items: start });
    await live(page, { ...result("c5"), text: Array(30).fill("a line of output").join("\n") });
    await afterResize(page);
    const row = page.locator('[data-tool-id="c5"] > summary');
    before = await top(row);
    await press(page, row);
    await afterResize(page);
    assert.ok(Math.abs(await top(row) - before) <= 1, "the pressed row stays put");
    await live(page, ...reads(12).slice(6));
    assert.equal(await row.count(), 1, "the open step does not leave the list");
    await live(page, item("b", "text", { text: "Done." }));
    await afterResize(page);
    assert.ok(Math.abs(await top(row) - before) <= 1);
    assert.equal(await steps.evaluate(d => d.open), true);
  });

  test(`${platform}: words that arrive before the session says it works do not end the turn`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => window.publish("idle"));
    const mine = (id, text) => ({ ...item(id, "text", { text }), role: "user" });
    await push(page, { reset: true, more: false, transcript: "one", items: [mine("u0", "hi"), item("a0", "text", { text: "hello" })] });
    const footers = () => page.evaluate(() => [...document.querySelectorAll("#chat .chat-list > .chat-actions")].map(a => a.previousElementSibling.dataset.chatId));
    await page.getByRole("textbox", { name: "Message" }).fill("go");
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendPrompt"));
    await live(page, mine("u1", "go"));
    await live(page, item("a1", "text", { text: "On it." }));
    await live(page, did("b1", "Bash", "sleep 9", { command: "sleep 9" }));
    await page.evaluate(() => window.publish("working"));
    await afterResize(page);
    assert.deepEqual(await footers(), ["a0"]);
    const steps = page.locator("#chat .chat-steps");
    assert.equal(await steps.evaluate(d => d.open), true, "its work is live");
    assert.equal(await steps.locator(".chat-row-ring").count(), 1);
    await live(page, result("b1"), item("a2", "text", { text: "Done." }));
    await page.evaluate(() => window.publish("idle"));
    await page.waitForFunction(() => document.querySelectorAll("#chat .chat-list > .chat-actions").length === 2);
    assert.deepEqual(await footers(), ["a0", "a2"], "one footer for the turn");
  });

  test(`${platform}: the line you press stays put while its work slides, and reduced motion skips the slide`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join("\n\n");
    await push(page, { reset: true, more: false, items: [item("a", "text", { text }), ...reads(20), item("b", "text", { text: "Done." })] });
    await page.evaluate(() => window.publish("idle"));
    await page.locator("#chat .chat-busy").waitFor({ state: "hidden" });
    await afterResize(page);
    // Every frame until the slide is over: where `still` is, and whether the last work slid.
    const watch = (still, frame) => page.evaluate(async ([still, frame]) => {
      const steps = [...document.querySelectorAll("#chat .chat-steps")].at(-1), tops = new Set(), open = steps.open;
      if (frame) window.chat.frames.onmessage(frame);
      else steps.firstElementChild.click();
      // Vue has drawn the change, but no time has passed: a slide is still at its start.
      for (let i = 0; i < 50; i++) await null;
      const first = steps.offsetHeight;
      for (const end = performance.now() + 500; performance.now() < end;) {
        await new Promise(requestAnimationFrame);
        tops.add(Math.round([...document.querySelectorAll(still)].at(-1).getBoundingClientRect().top));
      }
      return { tops: [...tops], slid: steps.open !== open && Math.abs(steps.offsetHeight - first) > 20 };
    }, [still, frame]);
    const line = "#chat .chat-steps > summary";
    const opening = await watch(line);
    assert.equal(opening.tops.length, 1, JSON.stringify(opening));
    assert.ok(opening.slid, "it slides open");
    assert.ok((await watch(line)).slid, "it slides shut");
    assert.ok(await page.locator("#chat .chat-row").first().isHidden());
    // At the end of the chat what is above stays put, and the new words slide up as their work folds into its line.
    await page.evaluate(() => window.publish("working"));
    // Few enough to fit in the room that a phone keeps for the next words.
    await live(page, ...reads(24).slice(20));
    await atRest(page);
    await watchPaint(page, { above: line, words: '#chat [data-chat-id="d"]' });
    const folding = await watch(line, { items: [item("d", "text", { text: "And done." })] });
    const log = await painted(page), [above, words] = ["above", "words"].map(name => moves(log, name));
    assert.ok(folding.slid, "work that is over slides shut");
    assert.ok(above.up + above.down < 1.5 && words.up > 20 && words.down < 1.5, JSON.stringify([above, words]));
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal((await watch(line)).slid, false);
  });

  test(`${platform}: a reply and the work it ends move what is above them one way only`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const old = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}`).join("\n\n");
    for (const [size, text] of [["short", "Done."], ["plan", planned], ["long", old]]) {
      await push(page, { reset: true, more: false, transcript: size, items: [item("a", "text", { text: old }),
        { ...item("u", "text", { text: "go" }), role: "user" }, ...reads(4)] });
      await afterResize(page);
      await watchPaint(page, { you: "#chat .chat-msg.user", words: '#chat [data-chat-id="b"]' });
      await live(page, item("b", "text", { text }));
      await atRest(page);
      const log = await painted(page), [you, words] = ["you", "words"].map(name => moves(log, name));
      assert.ok(you.down < 1.5 && words.down < 1.5, `${size}: ${JSON.stringify([you, words, log])}`);
      // Short words fit in the room that the work leaves. The plan takes its line's room from the chat.
      if (size === "short") assert.ok(you.up < 1.5, `${you.up} up`);
      if (size === "long") assert.ok(you.up > 20 && you.steps > 4, "it glides");
      assert.equal(await page.locator("#chat .chat-steps").evaluate(d => d.open), false);
    }
  });

  test(`${platform}: a chat at its end still follows after words arrive while its work slides`, async t => {
    const page = await openSavedChat(t, device);
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}`).join("\n\n");
    const area = page.locator("#chat .chat-scroll");
    const fromEnd = () => area.evaluate(s => Math.round(s.scrollHeight - s.clientHeight - s.scrollTop));
    const during = frame => page.evaluate(async frame => {
      document.querySelector("#chat .chat-steps > summary").click();
      await new Promise(requestAnimationFrame);
      if (!document.querySelector("#chat .chat-steps[data-slide]")) throw Error("not sliding");
      window.chat.frames.onmessage(frame);
    }, frame);
    const slid = () => page.waitForFunction(() => !document.querySelector("#chat [data-slide]"));
    // A plan also takes room from the chat itself.
    for (const words of [planned, text.slice(0, text.indexOf("Paragraph 8"))]) {
      await push(page, { reset: true, more: false, transcript: words, items: [item("a", "text", { text }), ...reads(3)] });
      await afterResize(page);
      await during({ items: [item("b", "text", { text: words })] });
      await atRest(page);
      assert.ok(await fromEnd() <= 1, `${await fromEnd()} from the end`);
      assert.ok(await page.locator(".chat-jump").isHidden());
      await live(page, item("c", "text", { text: planned }));
      await atRest(page);
      assert.ok(await fromEnd() <= 1, "and the next words too");
    }
    // A reader further up stays there.
    await area.evaluate(s => { s.scrollTop = s.scrollHeight - s.clientHeight - 400; });
    await page.locator(".chat-jump:not([hidden])").waitFor();
    const before = await area.evaluate(s => s.scrollTop);
    await during({ items: [item("d", "text", { text })] });
    await slid();
    await afterResize(page);
    assert.ok(await fromEnd() > 400, `${before} moved to ${await area.evaluate(s => s.scrollTop)}`);
  });

  test(`${platform}: what you opened stays open and in place when the chat reconnects`, async t => {
    const page = await openSavedChat(t, device);
    const code = Array.from({ length: 120 }, (_, i) => `line(${i + 1});`).join("\n");
    const start = [{ ...item("u", "text", { text: Array(20).fill("a long brief").join("\n") }), role: "user" },
      item("t", "thinking", { text: Array(12).fill("a thought").join("\n\n") }), did("c0", "Bash", "ls", { command: "ls" }), result("c0", { text: Array(20).fill("out").join("\n") })];
    const done = item("a", "text", { text: `Here:\n\n\`\`\`js\n${code}\n\`\`\`\n\nEnd.` });
    const reconnect = async (...items) => {
      await page.evaluate(() => { window.chat = null; window.endChat("dropped"); });
      await page.waitForFunction(() => window.chat, null, { timeout: 8000 });
      await push(page, { reset: true, more: false, transcript: "one", items });
      await afterResize(page);
    };
    await push(page, { reset: true, more: false, transcript: "one", items: start });
    for (let i = 0; i < 2; i++) await press(page, page.locator("#chat").getByRole("button", { name: "Show all" }).first());
    await press(page, page.locator('[data-tool-id="c0"] > summary'));
    await page.locator("#chat .chat-result").waitFor();
    // The turn ends while the chat is away.
    await reconnect(...start, done);
    await page.evaluate(() => window.publish("idle"));
    await page.locator("#chat .chat-actions").waitFor();
    assert.ok(await page.locator("#chat .chat-result").isVisible(), "the step being read, and its work");
    assert.equal(await page.locator("#chat").getByRole("button", { name: "Show less" }).count(), 2, "your message and the thinking");
    const block = page.locator("#chat .chat-code"), top = () => block.evaluate(b => Math.round(b.getBoundingClientRect().top));
    await press(page, button(page, "Show all 120 lines"));
    await afterResize(page);
    await page.locator("#chat .chat-scroll").evaluate(s => { s.scrollTop += document.querySelector("#chat .chat-code").getBoundingClientRect().top + 900; });
    await page.locator(".chat-jump:not([hidden])").waitFor();
    await afterResize(page);
    const [before, height] = [await top(), await block.evaluate(b => b.offsetHeight)];
    await reconnect(...start, done);
    assert.equal(await block.evaluate(b => b.offsetHeight), height, "the code is still open");
    assert.ok(Math.abs(await top() - before) <= 1, `${before} moved to ${await top()}`);
    await push(page, { reset: true, more: false, transcript: "two", items: [...start, done] });
    assert.ok(await button(page, "Show all 120 lines").isVisible(), "another chat starts folded");
  });

  test(`${platform}: a question or a link does not end the work before it, and a step that still runs stays in view`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? new Promise(done => { window.capture = () => done({ screens: { 7: screen } }); }) : {}; }, screenAsk);
    await push(page, { reset: true, more: false, items: [{ ...item("u", "text", { text: "go" }), role: "user" }] });
    const pr = { command: "gh pr create" }, link = result("p", { text: "https://github.com/o/r/pull/42" });
    await live(page, did("slow", "Bash", "npm test", { command: "npm test" }), did("p", "Bash", "gh pr create", pr));
    await page.evaluate(() => {
      window.seen = [];
      const steps = document.querySelector("#chat .chat-steps");
      new MutationObserver(() => window.seen.push(steps.open)).observe(steps, { attributeFilter: ["open"] });
    });
    await live(page, link);
    assert.equal(await page.locator("#chat .chat-link").textContent(), "Pull request #42");
    assert.deepEqual(await words(page), ["Running npm test", "Ran gh pr create"]);
    await live(page, ...reads(6).flatMap((read, i) => [read, result(`c${i}`)]));
    assert.equal(await page.locator("#chat .chat-steps").count(), 1, "the work goes on in one line, with its link below");
    assert.equal((await words(page))[0], "Running npm test");
    await live(page, result("slow"));
    assert.equal((await words(page)).length, 8, "nothing leaves as a step ends");
    await live(page, did("next", "Read", "/w/next.ts"));
    assert.equal((await words(page)).length, last, "but as the next one starts");
    // The question's card leaves the list once its menu has been read.
    await live(page, result("next"), did("q", "AskUserQuestion", "", { questions: [{ question: "Pick a color", header: "Color", options: [{ label: "Red", description: "Red" }, { label: "Green", description: "Green" }] }] }));
    await page.evaluate(() => window.publish("needs-input"));
    await page.locator("#chat .chat-ask").waitFor();
    await page.waitForFunction(() => window.capture);
    await page.evaluate(() => window.capture());
    await page.locator("#chat .chat-ask").waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => window.seen), [], "one state for the whole wait");
    await live(page, result("q", { text: 'Your questions have been answered: "Pick a color"="Red"' }));
    await page.evaluate(() => window.publish("working"));
    await page.waitForFunction(() => window.seen.length === 1 && !window.seen[0], null, { timeout: 5000 });
  });

  test(`${platform}: a turn that starts elsewhere leaves the finished one as it is`, async t => {
    const page = await openSavedChat(t, device);
    const you = id => ({ ...item(id, "text", { text: "go" }), role: "user" });
    const footed = () => page.locator("#chat .chat-actions").evaluateAll(all => all.map(a => a.previousElementSibling.dataset.chatId));
    const open = () => page.locator("#chat .chat-steps").evaluateAll(all => all.map(d => d.open));
    const state = async name => { await page.evaluate(name => window.publish(name), name); await afterResize(page); };
    await state("idle");
    await push(page, { reset: true, more: false, transcript: "one", items: [you("u0"), item("a0", "text", { text: "Done." })] });
    await state("working");
    assert.deepEqual(await footed(), ["a0"]);
    await live(page, you("u1"), item("a1", "text", { text: "Looking." }), did("c0", "Bash", "npm test", { command: "npm test" }));
    assert.deepEqual([await footed(), await open()], [["a0"], [true]]);
    // Stopped, then the terminal starts a turn: the old command does not run again.
    await state("idle");
    await page.waitForFunction(() => !document.querySelector("#chat .chat-steps[open]"));
    await state("working");
    assert.deepEqual([await open(), await page.locator("#chat .chat-row-ring").count()], [[false], 0]);
    await live(page, did("c1", "Read", "/w/a.ts"));
    assert.deepEqual(await open(), [true], "new work in the same line is live");
    // Words that get here before the state are not a finished reply.
    await live(page, item("a2", "text", { text: "Done." }));
    await state("idle");
    await live(page, you("u2"), item("a3", "text", { text: "Looking." }));
    await state("working");
    assert.deepEqual(await footed(), ["a0", "a2"]);
  });

  test(`${platform}: a step keeps its state and its file name on a narrow screen`, async t => {
    const page = await openSavedChat(t, device);
    if (device !== mac) await page.setViewportSize({ width: 320, height: 640 });
    const file = "MessageList.vue";
    await push(page, { reset: true, more: false, items: [{ ...item("u", "text", { text: "go" }), role: "user" }] });
    await live(page, did("m", "mcp__plugin_playwright_playwright__browser_take_screenshot_of_the_whole_page", "example.com/a/long/address"), result("m", { error: true }),
      did("n", "mcp__claude_ai_Google_Calendar__suggest_time_for_everyone_in_the_whole_company", ""), result("n"),
      did("e", "Edit", `/w/ui/components/chat/transcript/and/more/folders/than/fit/on/a/small/screen/in/one/line/of/the/list/${file}`, { old_string: "a", new_string: "b" }), result("e"));
    await page.locator('[data-tool-id="e"]').waitFor();
    assert.deepEqual(await page.locator("#chat .chat-row").evaluateAll(all => all.map(r => r.scrollWidth <= r.clientWidth)), [true, true, true]);
    const inside = await page.locator(".chat-row-failed").evaluate(f => f.getBoundingClientRect().right <= f.parentElement.getBoundingClientRect().right);
    assert.ok(inside, "failed stays in the row");
    const [folder, name] = await page.locator(".chat-row-path > span").evaluateAll(all => all.map(p => ({ text: p.textContent, cut: p.scrollWidth > p.clientWidth })));
    assert.deepEqual([folder.cut, name], [true, { text: file, cut: false }]);
    const arrow = id => page.locator(`[data-tool-id="${id}"] > summary`).evaluate(r => getComputedStyle(r, "::after").opacity);
    assert.deepEqual([await arrow("m"), await arrow("e")], ["0.6", device === mac ? "0" : "0.6"], "touch sees that a step opens");
    // The words the reader opened the failed step for are readable on both themes.
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      const [output, label] = await page.evaluate(() => [".chat-result.error", ".chat-row-failed"].map(s => getComputedStyle(document.querySelector(`#chat ${s}`)).color));
      assert.equal(output, label);
    }
  });
}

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
    assert.deepEqual(await report.locator(".chat-code button").allTextContents(), ["Copy"], "a report's code stays plain");
    assert.equal(await page.locator("#chat .chat-steps .chat-steps-did").textContent(), "Started 2 agents");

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
    // Yours stands for itself in your message. (Moomux saves no file on a Windows path.)
    const own = chat.locator('[data-chat-id="u:0"] .chat-image-link');
    if (platform !== "Windows") await own.waitFor({ state: "hidden" });
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".chat-image-preview:not([hidden]) img")].filter(img => img.naturalWidth > 0).length === 4);
    // Several in one message sit side by side, so the edge is the row's.
    const aligned = await chat.locator(".chat-image-preview:not([hidden]):first-child").evaluateAll(previews => previews.map(preview => {
      const message = preview.closest(".chat-msg");
      const bubble = message.getBoundingClientRect();
      const image = preview.getBoundingClientRect();
      const inset = message.classList.contains("user") ? parseFloat(getComputedStyle(message).paddingLeft) : 0;
      return Math.abs(bubble.left + inset - image.left) < 1;
    }));
    assert.deepEqual(aligned, [true, true, true], "thumbnails start where the words do");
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
    await press(page, links.nth(1));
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

// A `!` command run in Claude's shell mode, then what it printed: one small terminal on your side.
for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a ! command and its output show as one terminal block`, async t => {
    const page = await openSavedChat(t, device);
    const note = (id, summary, text, extra) => ({ ...item(id, "note", { summary, text, ...extra }), role: "user" });
    const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    await push(page, { reset: true, more: false, items: [
      note("b:0", "bash-input", "<bash-input> git status</bash-input>"),
      note("b:1", "bash-stdout", "<bash-stdout>\x1b[32mM\x1b[0m a.ts\n</bash-stdout><bash-stderr>warning: CRLF</bash-stderr>"),
      note("c:0", "bash-input", "<bash-input>seq 20</bash-input>"),
      note("c:1", "bash-stdout", `<bash-stdout>${long}</bash-stdout><bash-stderr></bash-stderr>`),
      // A page can start after the command, and the core caps long output.
      note("d:0", "bash-stdout", "<bash-stdout>partial", { cut: true }),
    ] });
    const blocks = page.locator("#chat .chat-shell");
    assert.equal(await blocks.count(), 3);
    assert.equal(await page.locator("#chat .chat-card").count(), 0, "no raw bash-input or bash-stdout cards");
    const [first, second, third] = [blocks.nth(0), blocks.nth(1), blocks.nth(2)];
    assert.equal(await first.locator(".chat-shell-cmd").textContent(), "git status");
    assert.equal(await first.locator(".chat-shell-out").textContent(), "M a.ts", "color codes are stripped");
    assert.equal(await first.locator(".chat-shell-err").textContent(), "warning: CRLF");
    assert.notEqual(await first.locator(".chat-shell-err").evaluate(e => getComputedStyle(e).color),
      await first.locator(".chat-shell-out").evaluate(e => getComputedStyle(e).color), "errors stand out");
    assert.equal((await second.locator(".chat-shell-out").textContent()).split("\n").length, 12, "long output folds");
    await press(page, second.getByRole("button", { name: "Show all · 8 more lines" }));
    assert.equal((await second.locator(".chat-shell-out").textContent()).split("\n").length, 20);
    assert.equal(await second.getByRole("button").count(), 0);
    assert.equal(await third.locator(".chat-shell-cmd").count(), 0, "output without its command still shows");
    assert.equal(await third.locator(".chat-shell-out").textContent(), "partial");
    assert.match(await third.textContent(), /Shortened/);
    await press(page, button(page, "Find in chat"));
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("warning: CRLF");
    await page.locator(".chat-find .find-count").getByText("1 of 1").waitFor();
  });
}

// What a reply looks like: a labelled, colored code block, checkboxes, and a table that scrolls on its own.
for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a reply's code, tasks and wide table keep inside the chat`, async t => {
    const page = await openSavedChat(t, device);
    const code = 'const a = "<b>";\n';
    await push(page, { reset: true, more: false, items: [item("a:0", "text", { text: ["```ts", code + "```", "", "- [x] Keep `it`", "- [ ] Test", "- ✓ Built", "- ● Testing", "- ○ Ship", "- ✗ Broke", "- [link](https://example.com)", "",
      `|${" A long heading |".repeat(12)}`, `|${"---|".repeat(12)}`, `|${" some words here |".repeat(12)}`].join("\n") })] });
    const reply = page.locator("#chat .chat-list > .chat-msg.assistant");
    const box = reply.locator(".chat-code");
    assert.equal(await box.getAttribute("data-lang"), "ts");
    assert.equal(await box.locator("code").textContent(), code, "coloring keeps the text, and markup in it stays text");
    assert.equal(await box.locator("b").count(), 0);
    assert.equal(await box.locator(".syntax-keyword").textContent(), "const");
    assert.deepEqual(await reply.getByRole("img").evaluateAll(i => i.map(x => x.ariaLabel)), ["Done", "To do", "Done", "In progress", "To do", "Failed"]);
    assert.deepEqual(await reply.locator("li").allTextContents(), ["Keep it", "Test", "Built", "Testing", "Ship", "Broke", "link"]);
    const table = reply.locator(".chat-table");
    await page.waitForFunction(() => { const x = document.querySelector("#chat .chat-table"); return x.scrollWidth > x.clientWidth && x.tabIndex === 0; });
    assert.ok(await page.locator("#chat .chat-scroll").evaluate(x => x.scrollWidth <= x.clientWidth), "the chat doesn't scroll sideways");
  });

  test(`${platform}: a long message of yours folds, opens, and opens for Find`, async t => {
    const page = await openSavedChat(t, device);
    const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    await push(page, { reset: true, more: false, items: [{ ...item("u:0", "text", { text }), role: "user" }, { ...item("u:1", "text", { text: "short" }), role: "user" }] });
    const bubble = page.locator("#chat .chat-msg.user").first();
    const height = () => bubble.evaluate(b => b.offsetHeight);
    const folded = await height();
    assert.ok(folded < 300, `folded: ${folded}`);
    assert.equal(await button(page, "Show all").count(), 1, "a short message has no button");
    await press(page, button(page, "Show all"));
    assert.ok(await height() > 700);
    await press(page, button(page, "Show less"));
    assert.equal(await height(), folded);
    if (device.isMobile) await press(page, button(page, "Find in chat"));
    else await page.keyboard.press(platform === "Mac" ? "Meta+f" : "Control+f");
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("line 29");
    await page.waitForFunction(() => document.querySelector("#chat .chat-more")?.ariaExpanded === "true" || document.querySelector("#chat .chat-msg.user").offsetHeight > 700);
  });

  test(`${platform}: Find reaches what the agent said between its work`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, more: false, items: [
      item("a:0", "text", { text: "I'll check the **hash** first." }),
      item("a:1", "tool_call", { tool: "Bash", summary: "ls", tool_id: "f1" }),
      item("a:2", "text", { text: "Done." }),
    ] });
    await press(page, button(page, "Find in chat"));
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("hash first");
    await page.locator(".chat-find .find-count").getByText("1 of 1").waitFor({ timeout: 3000 });
  });
}
