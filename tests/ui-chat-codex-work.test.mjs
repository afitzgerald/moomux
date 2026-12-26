import assert from "node:assert/strict";
import { test } from "node:test";
import { afterResize, button, desktops, openApp, openCodex, phones, press, sent, setPageVisible } from "./ui-chat-fixtures.mjs";

// What Codex did between its messages, as the core sends it: a finished step is a call and its result, and a thought is one item.
const at = s => new Date(Date.parse("2026-12-04T10:00:00Z") + s * 1000).toISOString();
const user = (id, text, s = 0) => ({ id: String(id), ts: at(s), role: "user", kind: "text", text });
const says = (id, text, s = 0) => ({ ...user(id, text, s), role: "assistant" });
const step = (id, tool, input, summary, result = {}, s = 0) => [
  { id: `${id}:0`, ts: at(s), role: "assistant", kind: "tool_call", tool, tool_id: `t${id}`, summary, text: JSON.stringify(input) },
  { id: `${id}:1`, ts: at(s + 4), role: "user", kind: "tool_result", tool_id: `t${id}`, ...result }];
const run = (id, command, result = { text: "ok" }, s) => step(id, "shell", { command }, command, result, s);
const patch = (file, lines) => ({ file, hunks: [{ old_start: 4, new_start: 4, lines }] });
const thought = (id, text) => ({ id: `${id}:0`, ts: at(1), role: "assistant", kind: "thinking", text });

async function open(t, device, items, fields = {}) {
  const page = await openApp(t, { device, chatOn: true, csp: true });
  const chat = await openCodex(page, { saved: true, reply: true });
  await chat.getByText(/Only the failed file/).waitFor();
  // Every page is a new object, as from the wire.
  await page.evaluate(() => { window.reply = a => a.method === "CodexMessages" ? structuredClone(window.thread) : {}; });
  await read(page, { transcript: "rollout", more: false, items, ...fields });
  return { page, chat };
}
// One more read, and what it changes on screen.
async function read(page, fields) {
  const reads = await page.evaluate(fields => {
    Object.assign(window.thread, fields);
    return window.actions.filter(a => a.method === "CodexMessages").length;
  }, fields);
  await setPageVisible(page, true);
  await page.waitForFunction(reads => window.actions.filter(a => a.method === "CodexMessages").length > reads, reads);
  await afterResize(page);
}
const busy = { reply_busy: true, reply_token: "", actions: { stop: { token: "turn" } } };
const idle = { reply_busy: false, reply_token: "next", actions: {} };
const work = page => page.locator("#chat .chat-steps");
const row = (page, name) => page.locator("#chat .chat-row", { hasText: name });
const list = page => page.locator("#chat .chat-list > :not(.chat-actions)").evaluateAll(els => els.map(el => el.dataset.chatId || el.textContent.trim()));
const lastArgs = page => sent(page, "CodexMessages").then(all => all.at(-1).args);

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a Codex chat shows its work, diffs and reply time like a Claude chat`, async t => {
    const { page, chat } = await open(t, device, [
      user(1, "Resume the upload."), says(2, "I’ll read the queue first.", 1), thought(3, "The offset is lost on an error."),
      ...run(4, "sed -n 1,80p src/queue.ts", { text: "export class Queue {}" }, 2),
      ...step(5, "view_image", { path: "/w/shots/queue.png" }, "/w/shots/queue.png"), ...step(6, "web_search", { query: "resumable upload" }, "resumable upload"),
      ...step(7, "mcp__docs__find", { query: "offset" }, "offset", { text: "found", images: 1 }),
      ...step(8, "apply_patch", { files: ["/w/src/client.ts", "/w/src/old.ts", "/w/src/queue.ts"] }, "/w/src/client.ts and 2 more",
        { patch: [patch("/w/src/client.ts", [" keep", "-send(file)", "+send(rest)", "+done()"]), patch("/w/src/new.ts", ["+moved"])], cut: true }),
      ...step(9, "apply_patch", { files: ["/w/src/queue.ts"] }, "/w/src/queue.ts", { patch: [patch("/w/src/queue.ts", ["-job.offset = 0;", "+job.offset = sent;", "+save(job);"])] }),
      ...step(10, "apply_patch", { files: ["/w/src/gone.ts"] }, "/w/src/gone.ts", { error: true, text: "no match" }),
      ...run(11, "npm test", { error: true, text: "1 failing" }, 60), says(12, "Uploads resume where they stopped.", 72),
    ]);
    assert.equal(await work(page).count(), 1);
    assert.equal((await work(page).locator("> summary").innerText()).replace(/\s+/g, " ").trim(),
      "Edited 3 files · ran 2 commands · read 1 file · searched once · used 1 other tool · 2 failed · 1m 3s".replace(" · 2 failed · 1m 3s", "2 failed1m 3s"));
    await press(page, work(page).locator("> summary"));
    await afterResize(page);
    const rows = await chat.locator(".chat-row").evaluateAll(els => els.map(el => el.innerText.replace(/\s+/g, " ").trim()));
    assert.deepEqual(rows, ["Ran sed -n 1,80p src/queue.ts", "Read shots/ queue.png", "Searched resumable upload", "docs: find offset",
      "Edited src/ client.ts and 2 more", "Edited src/ queue.ts +2 −1", "Edit src/ gone.ts failed", "Run npm test failed"]);
    assert.equal(await chat.locator(".chat-row-ring").count(), 0);
    assert.match(await chat.locator(".chat-thinking").innerText(), /The offset is lost on an error/);
    const diffs = chat.locator(".chat-change");
    assert.match(await diffs.nth(1).locator(".chat-diff").innerText(), /4 -job\.offset = 0;\s+4 \+job\.offset = sent;\s+5 \+save\(job\);/);
    assert.deepEqual(await diffs.first().locator(".chat-diff-file").allInnerTexts(), ["src/client.ts", "src/new.ts"]);
    await press(page, row(page, "client.ts and 2 more"));
    assert.match(await diffs.first().locator("pre").first().innerText(), /^src\/client\.ts\nsrc\/old\.ts\nsrc\/queue\.ts$/);
    await press(page, row(page, "gone.ts"));
    assert.match(await chat.locator(".chat-card[open]", { hasText: "gone.ts" }).innerText(), /no match/);
    assert.doesNotMatch(await chat.innerText(), /no output/i, "a patch, a search and a picture give none");

    // The words before the work are not the reply. The reply has the time since the message it answers.
    assert.equal(await chat.locator('[data-chat-id="2"]').getAttribute("data-narration"), "true");
    assert.equal(await chat.locator(".chat-actions").count(), 1);
    assert.match(await chat.locator(".chat-actions").innerText(), /Replied in 1m 12s · /);
    assert.equal(await page.locator("#chat").evaluate(el => el.scrollWidth > el.clientWidth), false);
  });

  test(`${platform}: Codex work grows in place, and an opened step and the reader’s place survive`, async t => {
    const talk = Array.from({ length: 24 }, (_, i) => (i % 2 ? says : user)(i + 1, `Message ${i}`));
    const first = [...talk, user(30, "Run the checks."), ...run(31, "npm run lint", { text: "lint is clean" }), ...run(32, "npm test", { text: "24 passing" })];
    const { page, chat } = await open(t, device, first, busy);
    await work(page).waitFor();
    assert.ok(await work(page).evaluate(el => el.open), "work going on now is open");
    await press(page, row(page, "npm run lint"));
    await chat.getByText("lint is clean").waitFor();
    await page.evaluate(() => { window.row = document.querySelector("#chat .chat-steps"); });
    const same = () => page.evaluate(() => window.row.isConnected && window.row.querySelector(".chat-card").open);

    await read(page, { items: [...first, ...run(33, "npm run build")] });
    await row(page, "npm run build").waitFor();
    assert.ok(await same(), "the same line of work, with its step still open");
    assert.equal(await work(page).count(), 1);
    assert.equal(await chat.locator(".chat-row-ring").count(), 0, "a step comes when it has ended");

    const scroll = chat.locator(".chat-scroll"), place = chat.getByText("Message 9", { exact: true });
    await place.evaluate(el => el.scrollIntoView({ block: "center" }));
    await button(page, "Scroll to latest").waitFor();
    await afterResize(page);
    const top = (await place.boundingBox()).y;
    // The turn ends and its last words come together. In two frames the chat would jump up and back.
    await page.evaluate(() => {
      window.early = 0;
      new MutationObserver(() => {
        const el = document.getElementById("chat");
        if (!el.querySelector('[aria-label="Stop"]') && !el.textContent.includes("All checks pass.")) window.early++;
      }).observe(document.getElementById("chat"), { subtree: true, childList: true, attributes: true });
    });
    await read(page, { items: [...first, ...run(33, "npm run build"), ...run(34, "git diff"), says(35, "All checks pass.")], ...idle });
    await chat.getByText("All checks pass.").waitFor({ state: "attached" });
    assert.equal(await page.evaluate(() => window.early), 0);
    await afterResize(page);
    const now = (await place.boundingBox()).y;
    assert.ok(Math.abs(now - top) < 1.5, `the message being read moved from ${top} to ${now}`);
    assert.ok(await same(), "a step that is open keeps its work open");
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    assert.equal(await chat.locator('[data-chat-id="30"] ~ .chat-msg.assistant').count(), 1);
  });

  test(`${platform}: a full Codex page that leaves out steps takes none off the screen`, async t => {
    const steps = n => run(100 + n, `check ${n}`);
    const words = [user(1, "Check it all."), says(2, "Starting.")];
    const { page, chat } = await open(t, device, [...words, ...steps(1), ...steps(2), ...steps(3)], { more: true, before: "c1", ...busy });
    await work(page).waitFor();
    await page.evaluate(() => { window.row = document.querySelector("#chat .chat-steps"); });
    const held = () => page.evaluate(() => window.row.isConnected && window.row.querySelector("summary").textContent);
    const missing = chat.getByText("Earlier steps not shown", { exact: true });

    await read(page, { items: [...words, ...steps(2), ...steps(3), ...steps(4)], work_cut: true });
    assert.match(await held(), /Ran 4 commands/);
    assert.equal(await missing.count(), 0, "what the page left out is on screen");
    // Even the words around them can leave the page.
    await read(page, { items: [words[1], ...steps(4), ...steps(5)], before: "c2" });
    assert.match(await held(), /Ran 5 commands/);
    assert.deepEqual(await list(page), ["1", "2", "101:0"]);

    // It looks further back again: nothing on screen moves, and older steps don't go below newer ones.
    await read(page, { items: [says(0, "Before all that."), user(1, "Check it all."), says(2, "Starting."), ...steps(1), ...steps(5), ...steps(6)], more: false, before: undefined, work_cut: false });
    assert.match(await held(), /Ran 6 commands/);
    assert.deepEqual(await list(page), ["1", "2", "101:0"]);

    // So many steps since the last read that some were never here.
    await read(page, { items: [...words, ...steps(9), says(200, "All good.")], more: true, before: "c1", work_cut: true });
    assert.deepEqual(await list(page), ["1", "2", "101:0", "Earlier steps not shown", "109:0", "200"]);
    assert.match(await held(), /Ran 6 commands/);
    await read(page, { ...idle });
    assert.equal(await missing.count(), 1);

    // A chat that opens on such a page says so once, before the first step it has.
    await read(page, { transcript: "another", items: [user(1, "Go"), says(2, "One."), ...steps(1), says(210, "Two."), ...steps(4), says(300, "Done.")] });
    assert.deepEqual(await list(page), ["1", "2", "Earlier steps not shown", "101:0", "210", "104:0", "300"]);
    // The words before it led to work, so they are not the reply.
    assert.deepEqual(await chat.locator(".chat-actions").evaluateAll(els => els.map(el => el.previousElementSibling.dataset.chatId)), ["300"]);
  });

  test(`${platform}: Codex history brings its steps too, each once and in order`, async t => {
    const { page, chat } = await open(t, device, [user(50, "And now?"), ...run(51, "npm test"), says(60, "Passing.")], { more: true, before: "c50" });
    await page.evaluate(items => {
      window.reply = a => a.method === "CodexMessages" ? structuredClone(window.thread)
        : a.method === "ConversationHistory" ? { reset: false, more: false, work_cut: true, items } : {};
    }, [user(10, "Fix the test."), ...run(20, "git status"), says(30, "Fixed."), ...run(51, "npm test")]);
    await press(page, button(page, "Load earlier messages"));
    await chat.getByText("Fix the test.").waitFor();
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args), [{ id: "7", before: "c50", work: true }]);
    assert.deepEqual(await list(page), ["10", "Earlier steps not shown", "20:0", "30", "50", "51:0", "60"]);
    await read(page, { items: [user(50, "And now?"), ...run(51, "npm test"), says(60, "Passing."), user(70, "Thanks.")] });
    assert.deepEqual(await list(page), ["10", "Earlier steps not shown", "20:0", "30", "50", "51:0", "60", "70"]);
  });

  test(`${platform}: an unchanged Codex page keeps the chat and still says what the turn does`, async t => {
    const items = [user(1, "Go."), ...run(2, "npm test"), says(3, "Still checking.")];
    const { page, chat } = await open(t, device, items, { revision: "r1", work_cut: true, ...busy });
    await button(page, "Stop").waitFor();
    assert.deepEqual(await lastArgs(page), { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop", "question", "steer"], work: true });
    await page.evaluate(() => { window.row = document.querySelector("#chat .chat-steps"); });
    const draft = chat.getByRole("textbox", { name: "Message" });
    await draft.fill("Then ship it.");

    await read(page, { items: [], unchanged: true, ...idle });
    assert.equal((await lastArgs(page)).revision, "r1");
    assert.deepEqual(await list(page), ["1", "Earlier steps not shown", "2:0", "3"]);
    assert.ok(await page.evaluate(() => window.row.isConnected));
    assert.equal(await chat.getByText("No messages yet").count(), 0);
    assert.equal(await button(page, "Stop").count(), 0);
    await chat.locator(".chat-actions").waitFor();

    // A message on its way waits for the transcript. A page without changes doesn't have it.
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages" ? structuredClone(window.thread) : { ok: true };
    });
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .pending").waitFor();
    assert.deepEqual((await sent(page, "SendCodexReply")).map(a => a.args.token), ["next"]);
    await read(page, { ...busy });
    assert.equal(await chat.locator(".chat-sent .pending").count(), 1);
    // Steps come first, and they are no answer either.
    const more = [...items, ...run(4, "git push", { text: "Then ship it." })];
    await read(page, { items: more, unchanged: false, revision: "r2" });
    assert.equal(await chat.locator(".chat-sent .pending").count(), 1);
    await read(page, { items: [...more, user(5, "Then ship it.")], revision: "r3" });
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.deepEqual(await list(page), ["1", "Earlier steps not shown", "2:0", "3", "4:0", "5"]);
    assert.equal((await lastArgs(page)).revision, "r2");

    // The revision belongs to these messages. Another conversation starts without it.
    await read(page, { thread: "other" });
    await chat.getByText("The conversation changed").waitFor();
    assert.equal((await lastArgs(page)).revision, "r3");
    await page.evaluate(() => {
      window.reply = a => a.method !== "CodexMessages" ? {} : a.args.choice ? { ...structuredClone(window.thread), thread: a.args.choice }
        : { choices: [{ thread: "a", title: "First" }, { thread: "b", title: "Second" }] };
    });
    await press(page, button(page, "Open conversation"));
    await press(page, button(page, "First"));
    await chat.getByText("Still checking.").waitFor();
    assert.deepEqual(await lastArgs(page), { id: "7", allow_choices: true, choice: "a", work: true });
    await press(page, button(page, "Choose another conversation"));
    await press(page, button(page, "Second"));
    await chat.getByText("Still checking.").waitFor();
    assert.deepEqual(await lastArgs(page), { id: "7", allow_choices: true, choice: "b", work: true });
    await press(page, button(page, "Refresh messages"));
    await page.waitForFunction(() => window.actions.at(-1).args.revision === "r3");
  });

  test(`${platform}: a message to Codex counts as sent and as read by the messages alone`, async t => {
    const items = [user(1, "Go."), says(2, "On it."), ...run(3, "npm test")];
    const { page, chat } = await open(t, device, items, idle);
    // It goes out after a step, and the marker for a restart names the message before that.
    await page.evaluate(() => {
      window.reply = a => a.method === "CodexMessages" ? structuredClone(window.thread) : { ok: true };
    });
    await chat.getByRole("textbox", { name: "Message" }).fill("Ship it.");
    await press(page, button(page, "Send"));
    await chat.locator(".chat-sent .pending").waitFor();
    const markers = () => page.evaluate(() => Object.keys(localStorage).filter(key => /deliver/i.test(key)).map(key => JSON.parse(localStorage.getItem(key)).after));
    assert.deepEqual(await markers(), ["2"]);
    // The step it followed has left the page, and the transcript starts over.
    await read(page, { before: "c9", more: true, work_cut: true, items: [user(1, "Go."), says(2, "On it."), user(4, "Ship it."), ...run(5, "git push")] });
    await chat.locator(".chat-list .user", { hasText: "Ship it." }).waitFor();
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.deepEqual(await markers(), []);

    // Only messages mark how far you read, so work that came while you were away is no news.
    const seen = () => page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([key]) => key.startsWith("chatRead:"))[1]).item);
    assert.equal(await seen(), "4");
    const leave = async fields => {
      await press(page, button(page, "Terminal"));
      await page.evaluate(fields => Object.assign(window.thread, fields), fields);
      await press(page, button(page, "Chat"));
      await chat.getByText("On it.").waitFor();
      await afterResize(page);
    };
    const later = [user(1, "Go."), says(2, "On it."), user(4, "Ship it."),
      ...step(6, "apply_patch", { files: ["/w/a.ts"] }, "/w/a.ts", { patch: [patch("/w/a.ts", ["+one"])] })];
    await leave({ items: later });
    assert.equal(await page.getByText("Since you left").count(), 0);
    await leave({ items: [...later, says(7, "Shipped.")] });
    assert.match(await page.locator(".chat-since").innerText(), /1 reply/);
    assert.doesNotMatch(await page.locator(".chat-since").innerText(), /a\.ts|file/);
  });

  test(`${platform}: Codex sends nothing that Chat does not know, and an older core is text as before`, async t => {
    const bad = [
      ...step(10, "AskUserQuestion", { questions: [{ question: "Unexpected question?", options: [{ label: "Yes" }] }] }, "x"),
      ...step(11, "ExitPlanMode", { plan: "Unexpected plan" }, "x"), ...step(12, "Agent", { description: "Unexpected agent" }, "x"),
      ...step(13, "update_plan", { plan: [{ step: "Unexpected step", status: "pending" }] }, "x"), ...step(14, "future_tool", {}, "Unexpected tool"),
      run(15, "never ended")[0], run(16, "never began")[1], { ...run(17, "wrong role")[0], role: "user" }, run(17, "wrong role")[1],
      ...step(18, "apply_patch", { files: ["/w/bad.ts"] }, "/w/bad.ts", { patch: [{ file: "/w/bad.ts", hunks: [{ old_start: "1", lines: null }] }] }),
      ...step(19, "shell", { command: "bad output" }, "bad output", { text: { nested: true } }),
      { id: "20:0", role: "assistant", kind: "note", summary: "image" }, { id: "21", role: "system", text: "Unexpected message" }, null, 7,
    ];
    const long = "python3 - <<'PY'\nprint(\"" + "x".repeat(40);
    const cut = run(22, long, { text: "Command running in background with ID: bx1" });
    // Cut in the middle of an escape.
    Object.assign(cut[0], { cut: true, text: JSON.stringify({ command: long }).slice(0, 29) });
    assert.ok(cut[0].text.endsWith("\\"), cut[0].text);
    const { page, chat } = await open(t, device, [user(1, "Go."), ...bad, ...cut, says(30, "Done.")], idle);
    assert.deepEqual(await list(page), ["1", "22:0", "30"]);
    assert.doesNotMatch(await chat.innerText(), /Unexpected|bad|never|wrong|shell running/);
    assert.equal(await chat.locator(".chat-ask, .chat-todo, .chat-agent").count(), 0);
    await press(page, work(page).locator("> summary"));
    await press(page, page.locator("#chat .chat-row"));
    assert.equal(await chat.locator(".chat-card[open] > pre").first().innerText(), "python3 - <<'PY'");

    // An older core ignores what it is asked, and has no times for its messages.
    await read(page, { transcript: undefined, items: [{ id: "1", role: "user", text: "Can it wait?" }, { id: "2", role: "assistant", text: "Yes." }] });
    await chat.getByText("Yes.").waitFor();
    assert.deepEqual(await list(page), ["1", "2"]);
    assert.equal(await work(page).count(), 0);
    assert.doesNotMatch(await chat.locator(".chat-actions").innerText(), /Replied|\d/);
    assert.equal(await chat.getByText("Earlier steps not shown").count(), 0);
  });
}
