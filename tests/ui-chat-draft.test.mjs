import assert from "node:assert/strict";
import { test } from "node:test";
import { desktops, phones, press, button, push, openSavedChat, leaveChatAndComeBack, item, sent, stopReady, afterResize, atRest } from "./ui-chat-fixtures.mjs";

// The reply while the agent writes it: a frame's `draft` is all of its text so far, beside the items.
const user = (id, text) => ({ ...item(id, "text", { text }), role: "user" });
const says = (id, text, fields) => item(id, "text", { text, ...fields });
const call = id => item(id, "tool_call", { tool: "Read", summary: `/w/${id}.ts`, tool_id: id, text: "{}" });
const result = id => ({ ...item(`${id}:r`, "tool_result", { tool_id: id, text: "ok" }), role: "user" });
const start = (page, items = [], fields) => push(page, { reset: true, more: false, transcript: "one", items: [user("u0", "Go"), ...items], ...fields });
const write = (page, text, fields) => push(page, { items: [], draft: { id: "d1", text, ...fields } });
const draft = page => page.locator("#chat .chat-list > [data-draft]");
const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
const gone = async (page, why) => { await settle(page); assert.equal(await draft(page).count(), 0, why); };
const said = page => page.locator("#chat .chat-list > .chat-msg.assistant").allInnerTexts().then(all => all.map(text => text.trim()));
const fence = "```";

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a reply shows while it is written, and the finished message takes its place`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await start(page);
    await page.evaluate(() => {
      window.washed = [];
      document.addEventListener("animationstart", e => { if (e.animationName === "chat-wash") window.washed.push(e.target.textContent); });
    });
    await write(page, "The upload resumes.\n");
    await draft(page).waitFor();
    assert.equal(await draft(page).getAttribute("aria-hidden"), "true");
    await write(page, "The upload resumes. It keeps its offset.\n\n- One\n- Two\n");
    await write(page, "The upload resumes. It keeps its offset.\n\n- One\n- Two\n\nThat is all.\n");
    assert.equal(await draft(page).locator(".chat-caret").count(), 1);
    const place = () => page.evaluate(() => {
      const message = document.querySelector("#chat .chat-list > .chat-msg.assistant");
      window.message ??= message;
      return { same: window.message === message, tops: [message, ...message.children].map(el => el.getBoundingClientRect().top), height: message.getBoundingClientRect().height };
    });
    await page.waitForFunction(() => window.washed.length === 3 && !document.getAnimations().some(a => a.animationName === "chat-wash"));
    const before = await place();
    await push(page, { draft: null, items: [says("a0", "The upload resumes. It keeps its offset.\n\n- One\n- Two\n\nThat is all.")] });
    await page.locator('#chat [data-chat-id="a0"]').waitFor();
    const after = await place();
    assert.ok(after.same);
    assert.equal(after.tops.length, before.tops.length);
    after.tops.forEach((top, i) => assert.ok(Math.abs(top - before.tops[i]) < 1, `block ${i} moved from ${before.tops[i]} to ${top}`));
    assert.ok(Math.abs(after.height - before.height) < 1);
    assert.equal((await said(page)).length, 1);
    await gone(page);
    assert.equal(await page.locator("#chat .chat-caret").count(), 0);
    assert.equal(await page.locator('#chat [data-chat-id="a0"]').getAttribute("aria-hidden"), null);
    // Each block eased in once, as it started.
    await page.waitForTimeout(350);
    assert.deepEqual(await page.evaluate(() => window.washed.length), 3);
    // Its time, Copy and Quote come by the same rule as always: with the end of the turn.
    assert.equal(await page.locator("#chat .chat-actions").count(), 0);
    await page.evaluate(() => window.publish("idle"));
    await page.locator("#chat .chat-actions").waitFor();

    // What was not in the draft yet eases in with the finished message, and what it says otherwise wins.
    await page.evaluate(() => { window.publish("working"); window.washed = []; });
    await write(page, "First.\n\nSecnd.\n");
    await push(page, { draft: null, items: [says("a1", "First.\n\nSecond.\n\nThird."), call("c1")] });
    await page.locator('#chat [data-chat-id="a1"]').waitFor();
    assert.deepEqual(await page.locator('#chat [data-chat-id="a1"] > p').allTextContents(), ["First.", "Second.", "Third."]);
    await page.waitForFunction(() => window.washed.includes("Third."));
    assert.equal(await page.locator("#chat .chat-steps").count(), 1);
  });

  test(`${platform}: a reply being written goes when the core drops it, and only then`, async t => {
    const page = await openSavedChat(t, device);
    await start(page);
    const text = "Half of it.\n";
    await write(page, text);
    await draft(page).waitFor();
    await push(page, { items: [] });
    await push(page, { items: [call("c0"), result("c0")] });
    await settle(page);
    assert.equal(await draft(page).count(), 1, "a frame that does not name it changes nothing");
    assert.equal(await draft(page).evaluate(el => !el.nextElementSibling), true, "it stays last");
    // Stop: the core drops it without a message.
    await stopReady(page);
    await press(page, button(page, "Stop"));
    await page.waitForFunction(() => (window.actions || []).some(a => a.method === "Interrupt"));
    assert.equal((await sent(page, "Interrupt")).length, 1);
    await push(page, { items: [], draft: null });
    await gone(page, "null without a message");
    assert.deepEqual(await said(page), []);

    await write(page, text);
    await start(page);
    await gone(page, "a reset without one");
    await write(page, text);
    await start(page, [says("a0", "Earlier.")], { draft: { id: "d1", text: "Half of it.\n\nMore.\n" } });
    await settle(page);
    assert.deepEqual(await draft(page).locator("p").allTextContents(), ["Half of it.", "More."]);
    // One ends and the next one starts in the same frame.
    await push(page, { items: [says("a1", "Half of it.\n\nMore."), call("c1"), result("c1")], draft: { id: "d2", text: "Next.\n" } });
    await page.locator('#chat [data-chat-id="a1"]').waitFor();
    await settle(page);
    assert.deepEqual(await page.locator("#chat .chat-list > *").evaluateAll(all => all.map(el => el.dataset.chatId || (el.dataset.draft && "draft"))), ["u0", "a0", "a1", "c1", "draft"]);
    assert.equal(await draft(page).innerText(), "Next.");

    await page.evaluate(() => { const end = window.endChat; window.chat = null; end("connection closed"); });
    await draft(page).waitFor({ state: "detached" });
    await page.waitForFunction(() => window.chat);
    await start(page, [], { draft: { id: "d2", text: "Next.\n" } });
    await draft(page).waitFor();
    await leaveChatAndComeBack(page, device.isMobile ? device : desktops[0][1]);
    await gone(page, "another visit");
  });

  test(`${platform}: a reply being written keeps what did not change, and shows no more than words, code and tables`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(() => { window.reply = a => { if (a.method === "ReadFile") window.read = (window.read || 0) + 1; return {}; }; });
    await start(page);
    const lead = "Look at `/w/shot.png`: <img src=x onerror=\"window.hacked = true\"> <b>not bold</b>\n\n";
    const rest = `![the page](/w/page.png)\n\n${fence}mermaid\ngraph TD; A-->B\n${fence}\n\nhttps://github.com/acme/app/pull/12\n\n`;
    const code = n => `${fence}ts\n${Array.from({ length: n }, (_, i) => `const line${i} = ${i}; // ${"wide ".repeat(40)}\n`).join("")}`;
    await write(page, `${lead}${fence}ts\n`);
    await draft(page).locator(".chat-code pre").waitFor();
    await write(page, lead + code(2));
    const box = draft(page).locator(".chat-code");
    assert.equal(await box.getAttribute("data-lang"), "ts");
    assert.equal(await box.locator("pre").textContent(), code(2).slice(6));
    assert.ok(await box.locator("pre span:not(.chat-caret)").count(), "an open fence has its colors");
    await page.evaluate(() => {
      const [p, box] = document.querySelector("#chat [data-draft]").children;
      Object.assign(window, { kept: [p, p.firstChild, box] });
      getSelection().selectAllChildren(p);
    });
    // A long block folds as it will in the finished message, and what the reader opened stays open.
    await write(page, lead + code(30));
    await draft(page).locator(".chat-more").waitFor();
    assert.match(await page.evaluate(() => getSelection().toString()), /not bold/);
    await press(page, draft(page).getByRole("button", { name: "Show all 30 lines", includeHidden: true }));
    await write(page, `${lead}${code(40)}${fence}\n\n${rest}| a | b |\n| --- | --- |\n| 1 | 2 |\n`);
    assert.ok(await page.evaluate(() => {
      const [p, box] = document.querySelector("#chat [data-draft]").children;
      return [p, p.firstChild, box].every((node, i) => node === window.kept[i]);
    }));
    assert.equal(await draft(page).locator(".chat-more").getAttribute("aria-expanded"), "true");
    assert.equal(await draft(page).locator("img, iframe, b, .chat-pr, .chat-image-link").count(), 0);
    assert.equal(await draft(page).locator("td").count(), 2);
    assert.equal(await page.evaluate(() => window.read), undefined);
    // The keyboard passes it by, as screen readers do.
    await afterResize(page);
    assert.deepEqual(await draft(page).locator("a[href], button, pre[role], .chat-table[role]").evaluateAll(all => [...new Set(all.map(el => el.tabIndex))]), [-1]);

    await push(page, { draft: null, items: [says("a0", `${lead}${code(40)}${fence}\n\n${rest}| a | b |\n| --- | --- |\n| 1 | 2 |`)] });
    const done = page.locator('#chat [data-chat-id="a0"]');
    await done.locator(".chat-pr").waitFor();
    assert.ok(await done.evaluate(message => window.kept.every(node => message.contains(node))));
    assert.equal(await done.locator(".chat-more").getAttribute("aria-expanded"), "true");
    assert.equal(await done.locator(".chat-image-link").count(), 2);
    // Its pictures load as they come into view.
    await done.locator(".chat-image-link").first().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.read);
    assert.equal(await done.locator("button[tabindex], a[tabindex]").count(), 0);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    // A reset builds it again. It stays open, so it has the message's own name now.
    await start(page, [says("a0", lead + code(40) + fence)]);
    await page.waitForFunction(() => !window.kept[2].isConnected);
    assert.equal(await done.locator(".chat-more").getAttribute("aria-expanded"), "true");
  });

  test(`${platform}: a table shows once it is known to be one`, async t => {
    const page = await openSavedChat(t, device);
    await start(page);
    const rows = ["The numbers:", "", "| Drop at | Now |", "|---|---|", "| 10% | 90% |"];
    const shows = async (n, blocks) => {
      await write(page, `${rows.slice(0, n).join("\n")}\n`);
      await settle(page);
      assert.deepEqual(await draft(page).locator("> *").evaluateAll(all => all.map(el => el.querySelector("table") ? `table of ${el.querySelectorAll("tr").length}` : el.textContent)), blocks, `${n} lines`);
    };
    await shows(1, ["The numbers:"]);
    await shows(3, ["The numbers:"]);
    await shows(4, ["The numbers:", "table of 1"]);
    await shows(5, ["The numbers:", "table of 2"]);
    // A line after it, or the end of the reply, says that it was none.
    rows.splice(3, 2, "");
    await shows(4, ["The numbers:", "| Drop at | Now |"]);
    await push(page, { draft: null, items: [says("a0", rows.slice(0, 3).join("\n"))] });
    await page.locator('#chat [data-chat-id="a0"]').getByText("| Drop at | Now |").waitFor();
  });

  test(`${platform}: a reply being written is not a message yet`, async t => {
    const page = await openSavedChat(t, device);
    await start(page, [says("a0", "An earlier marmot.")]);
    await write(page, "A marmot.\n\n- [x] One\n- [ ] Two\n- [ ] Three\n");
    await draft(page).waitFor();
    await settle(page);
    assert.equal(await page.getByRole("region", { name: "Plan", exact: true }).count(), 0);
    assert.equal(await page.locator("#chat .chat-actions").count(), 0);
    await press(page, page.locator("#chat-find-open"));
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("marmot");
    const count = page.locator("#chat .find-count > span");
    assert.equal(await count.textContent(), "1 of 1");
    // The finished one is found, though nothing in its words changed.
    await push(page, { draft: null, items: [says("a1", "A marmot.\n\n- [x] One\n- [ ] Two\n- [ ] Three")] });
    await page.waitForFunction(() => document.querySelector("#chat .find-count > span").textContent === "1 of 2");
    await press(page, button(page, "Cancel"));
    await page.getByRole("region", { name: "Plan", exact: true }).waitFor();

    // What was read up to is a message, so the finished reply is new when you come back.
    await write(page, "Another one.\n");
    await settle(page);
    assert.equal(await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([key]) => key.startsWith("chatRead:"))[1]).item), "a1");
    await leaveChatAndComeBack(page, device.isMobile ? device : desktops[0][1]);
    await start(page, [says("a0", "An earlier marmot."), says("a1", "A marmot."), says("a2", "Another one.")]);
    await page.locator("#chat .chat-unread + [data-chat-id=a2]").waitFor();
  });

  test(`${platform}: the chat follows a reply being written, but not away from a reader`, async t => {
    const page = await openSavedChat(t, device);
    const area = page.locator("#chat .chat-scroll");
    const long = n => Array.from({ length: n }, (_, i) => `Paragraph ${i} of the reply.\n`).join("\n");
    await start(page, [...Array.from({ length: 30 }, (_, i) => says(`m${i}`, `message ${i}`)), call("c0"), result("c0")]);
    const steps = page.locator('#chat [data-chat-id="c0"]');
    assert.equal(await steps.evaluate(el => el.open), true);
    // The agent speaks, so the work above is over, even if these words come to nothing.
    await write(page, long(1));
    await page.waitForFunction(() => !document.querySelector('[data-chat-id="c0"]').open);
    await push(page, { items: [], draft: null });
    await gone(page);
    assert.equal(await steps.evaluate(el => el.open), false);
    await push(page, { items: [call("c1")] });
    await page.waitForFunction(() => document.querySelector('[data-chat-id="c0"]').open);
    const end = () => area.evaluate(el => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
    for (const n of [1, 8]) {
      await write(page, long(n));
      await atRest(page);
      assert.ok(await end() < 2, `at the end after ${n}`);
    }
    // One that no longer fits stops at its first line, until the reader goes on.
    await write(page, long(30));
    await press(page, button(page, "New reply, scroll to latest"));
    await atRest(page);
    for (const n of [30, 32]) {
      await write(page, long(n));
      await atRest(page);
      assert.ok(await end() < 2, `at the end after ${n}`);
    }
    // Scrolled up, in the reply itself.
    await area.evaluate(el => { el.scrollTop -= 300; });
    await button(page, "Scroll to latest").waitFor();
    const at = () => page.locator("#chat .chat-list > .chat-msg:last-of-type > p").nth(20).evaluate(el => el.getBoundingClientRect().top);
    const was = await at(), stays = async why => { await afterResize(page); assert.ok(Math.abs(await at() - was) < 1, why); };
    await write(page, long(40));
    await stays("it grew");
    // A reconnect has the words again, but it is no message to find the place by.
    await start(page, [says("m29", "message 29"), call("c0"), result("c0"), call("c1")], { more: true, draft: { id: "d1", text: long(41) } });
    await stays("the same chat came again");
    await push(page, { draft: null, items: [says("a0", `${long(41)}\nThe end.`)] });
    await page.locator('#chat [data-chat-id="a0"]').waitFor();
    await stays("it is finished");
    assert.equal(await button(page, "Scroll to latest").isVisible(), true);
  });
}
