import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mac, desktops, phones, openApp, press, button, push, calls, resizeVisualViewport, openChat,
  openSavedChat, item, sent, screenAsk, leaveChatAndComeBack, afterResize, stopReady,
} from "./ui-chat-fixtures.mjs";

test("the composer sends a message, and Shift+Enter starts a new line", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => window.publish("done"));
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
    assert.deepEqual(await chat.locator(".chat-sent > *").evaluateAll(b => b.map(x => x.className)), ["chat-msg user pending", "chat-receipt"], "the retry replaces it");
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
    assert.equal(await status.innerText(), "Up next", "Claude is busy, so it waits its turn");
    await send("read a.png");
    const b = user("other2", "read b.png");
    await push(page, { reset: true, items: [old, user("other", "from another device"), b] });
    assert.deepEqual(await pending.allTextContents(), ["please review", "read a.png"]);
    await push(page, { reset: false, items: [user("second", "read a.png")] });
    assert.deepEqual(await pending.allTextContents(), ["please review"]);
    await push(page, { reset: true, items: [old, b, user("second", "read a.png"), user("first", "please review")] });
    assert.equal(await pending.count(), 0);
    await send("/clear");
    await page.evaluate(() => window.publish("done"));
    await press(page, button(page, "Dismiss unconfirmed message"));
    assert.equal(await pending.count(), 0);
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["please review", "read a.png", "/clear"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
  });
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
    const first = "Check the first build ";
    await field.fill(first);
    await press(page, button(page, "Send"));
    await page.getByText("Connection lost. Check before sending again.", { exact: true }).waitFor();
    assert.equal((await sent(page, "SendPrompt")).length, 1);
    await field.fill("Keep the second draft");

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
    // Claude Code saves it without the trailing space.
    await push(page, { items: [item("first", "text", { role: "user", text: first.trim() })] });
    await warning.waitFor({ state: "hidden", timeout: 2200 });
    assert.ok(!await page.evaluate(text => Object.values(localStorage).some(value => value.includes(text)), first), "nothing keeps it once it arrived");
    assert.equal(await page.getByText(first.trim(), { exact: true }).count(), 1);
    assert.equal(await field.inputValue(), "Keep the second draft");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a restart in the middle of a send offers the words and files back", async t => {
    const page = await openSavedChat(t, device);
    const field = page.getByRole("textbox", { name: "Message" });
    const start = { reset: true, transcript: "one", items: [item("ready", "text", { text: "Ready" })] };
    const restart = async () => {
      await page.reload();
      await press(page, button(page, "Lens: working"));
      await page.waitForFunction(() => window.chat);
      await push(page, start);
    };
    await push(page, start);
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-images/" + a.args.name } : new Promise(() => {}); });
    const send = async () => {
      await field.fill("Look at this");
      await page.locator("#chat input[type=file]").setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }]);
      await page.locator("#chat .chat-file[data-path]").waitFor();
      await press(page, button(page, "Send"));
      await page.waitForFunction(() => window.actions.some(a => a.method === "SendPrompt"));
      await field.fill("next");
      await restart();
    };
    await send();
    const warning = page.getByText("A previous message may not have arrived.", { exact: true });
    await warning.waitFor();
    assert.equal(await field.inputValue(), "next");
    await press(page, button(page, "Restore unconfirmed message"));
    await warning.waitFor({ state: "hidden" });
    assert.equal(await field.inputValue(), "next\n\nLook at this");
    assert.equal(await page.locator('#chat .chat-file[data-path="/tmp/moomux-images/notes.txt"]').count(), 1);
    assert.deepEqual(await sent(page, "SendPrompt"), [], "it goes only when you send it");
    await restart();
    assert.ok(await warning.isHidden(), "it is offered once");
    assert.equal(await field.inputValue(), "next\n\nLook at this");
    await press(page, button(page, "Remove notes.txt"));
    await page.locator("#chat .chat-file").waitFor({ state: "detached" });
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-images/" + a.args.name } : new Promise(() => {}); });
    await send();
    await press(page, button(page, "Dismiss delivery warning"));
    await restart();
    assert.ok(await warning.isHidden());
    assert.equal(await field.inputValue(), "next");
    assert.ok(!await page.evaluate(() => Object.values(localStorage).some(value => value.includes("Look at this"))));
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
    await page.getByText("Up next", { exact: true }).waitFor({ timeout: 3000 });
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
  test(platform + ": delivery accepts a message saved without its trailing space", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "photos", items: [] });
    const field = page.getByRole("textbox", { name: "Message" });
    const photo = "Review this\n/tmp/moomux-images/screen-marked.png";
    const echo = (id, text) => push(page, { items: [item(id, "text", { role: "user", text })] });
    for (const prompt of ["tldr ", photo + " "]) {
      await field.fill(prompt);
      await press(page, button(page, "Send"));
    }
    await echo("wrong", photo.replace("-marked", ""));
    const pending = page.locator(".chat-sent .pending");
    assert.equal(await pending.count(), 2);
    await echo("tldr", "tldr");
    assert.equal(await pending.count(), 1);
    assert.equal(await pending.innerText(), "Review this\nscreen-marked.png");
    await echo("photo", photo);
    assert.equal(await pending.count(), 0);
    assert.equal((await sent(page, "SendPrompt")).length, 2);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": delivery accepts a multi-line message recorded as a paste", async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "paste", items: [] });
    const field = page.getByRole("textbox", { name: "Message" });
    const prompt = "1 - done \n2 - next\n\nsee https://example.com/a";
    await field.fill(prompt);
    await press(page, button(page, "Send"));
    const pending = page.locator(".chat-sent .pending");
    await push(page, { items: [item("other", "text", { role: "user", text: '<pasted_content id="b">\n1 - done\n</pasted_content id="b">' })] });
    assert.equal(await pending.count(), 1);
    await push(page, { items: [item("echo", "text", { role: "user", text: `\n\n<pasted_content id="a">\n${prompt}\n</pasted_content id="a">\n` })] });
    assert.equal(await pending.count(), 0);
    assert.equal(await page.locator(".chat-receipt").count(), 0);
    assert.equal((await sent(page, "SendPrompt")).length, 1);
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

test("while Claude works, the chat says so and counts the time", async t => {
  const page = await openApp(t);
  await openChat(page);
  const busy = page.locator("#chat .chat-busy");
  await page.evaluate(() => window.publish("done"));
  await busy.waitFor({ state: "hidden" });
  await page.clock.install();
  await page.evaluate(() => window.publish("working"));
  await busy.waitFor();
  assert.match(await busy.getByRole("status").textContent(), /^Working$/, "said once, not every second");
  // The eye gets a cow word for the turn instead, kept while the time ticks.
  const shown = busy.locator(".chat-busy-text");
  assert.equal(await shown.getAttribute("aria-hidden"), "true");
  const [, word] = /^(.+)… · \ds$/.exec(await shown.textContent());
  assert.match(word, /^(Mooing|Grazing|Ruminating|Chewing the cud|Moo-ving along|Udderly busy|Churning|Milking it|Herding tokens|Pasteurizing|Mooditating|Cowculating|Moosing|Hoofing it|Bovinating|Cud-crunching)$/);
  await page.clock.runFor(1000);
  assert.equal(await busy.getByRole("status").textContent(), "Working");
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
          window.uploads[a.args.name] = () => resolve({ path: "/tmp/moomux-images/" + a.args.name });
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
    await page.waitForFunction(() => document.querySelector("#chat .chat-file[data-path$='photo.png']"));
    await blocked();
    await page.evaluate(() => window.uploads["notes.txt"]());
    await page.waitForFunction(() => document.querySelector("#chat .chat-file[data-path$='notes.txt']"));
    assert.ok(await send.isEnabled());
    assert.equal(await field.inputValue(), "Compare ");
    await page.evaluate(() => window.publish("needs-input"));
    await button(page, "2. Green").waitFor();
    await field.fill("Compare after the change");
    await blocked();
    await press(page, button(page, "2. Green"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    // The session can still need free-form input after the menu closes.
    await page.evaluate(() => { window.reply = a => a.method === "Capture" ? { screens: { 7: "Ready" } } : {}; });
    await button(page, "2. Green").waitFor({ state: "hidden" });
    assert.ok(await send.isEnabled());
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await press(page, send);
    assert.deepEqual(await sent(page, "SendPrompt"), [{ method: "SendPrompt", args: { id: "7", prompt: "Compare after the change /tmp/moomux-images/photo.png /tmp/moomux-images/notes.txt " } }]);
    assert.equal(await field.inputValue(), "");
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

// One round button sends and stops. Nothing but a press meant for Stop may stop a turn.
const slotOf = page => page.locator("#chat .chat-go").evaluate(el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
const tapAt = (page, device, at) => device.isMobile ? page.touchscreen.tap(...at) : page.mouse.click(...at);
const stillClock = async page => {
  // The still clock can't clear a timer that the real one has set.
  await stopReady(page);
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
};
const user = (id, text) => item(id, "text", { role: "user", text });
for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: the round button stops an empty box's turn and sends a draft, with one Stop always in view`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [user("u", "Go")] });
    const box = page.getByRole("textbox", { name: "Message" });
    const stop = button(page, "Stop"), send = button(page, "Send");
    const tops = () => page.evaluate(() => [".chat-busy", ".chat-compose"].map(s => document.querySelector("#chat " + s).getBoundingClientRect().top));
    const at = async where => {
      await page.locator(`#chat ${where} .chat-stop:visible`).waitFor();
      assert.equal(await stop.count(), 1, "one Stop, " + where);
      assert.equal(await send.count(), where === ".chat-go" ? 0 : 1);
    };
    await at(".chat-go");
    const size = await stop.boundingBox();
    if (device.isMobile) assert.ok(size.width >= 44 && size.height >= 44, JSON.stringify(size));
    assert.equal(await stop.getAttribute("title"), device.isMobile ? null : "Stop (Esc)");
    const still = await tops();
    await box.pressSequentially("a");
    await at(".chat-busy");
    assert.ok(await send.isEnabled());
    assert.deepEqual(await tops(), still, "the first letter moves nothing");
    if (device.isMobile) assert.ok((await stop.boundingBox()).height >= 44);
    await box.press("Backspace");
    await at(".chat-go");
    if (device.isMobile) {
      // Find hides the message box on a phone.
      await press(page, button(page, "Find in chat"));
      await page.locator("#chat .chat-compose").waitFor({ state: "hidden" });
      await page.locator("#chat .chat-busy > .chat-stop").waitFor();
      assert.equal(await stop.count(), 1);
      await press(page, button(page, "Cancel"));
      await at(".chat-go");
    }
    // Enter in an empty box, held or not, is not Stop. A form sent another way isn't either.
    await stopReady(page);
    await box.press("Enter");
    await box.fill("");
    await box.evaluate(el => el.form.requestSubmit());
    assert.deepEqual(await sent(page, "Interrupt"), []);
    // A file on its way up has no words yet.
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? new Promise(() => {}) : {}; });
    await page.locator("#chat input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("example") });
    await at(".chat-busy");
    await box.press("Escape");
    assert.equal((await sent(page, "Interrupt")).length, 1);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });

  test(`${platform}: a double tap on Send sends once and never stops the turn`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [user("u", "Go")] });
    const box = page.getByRole("textbox", { name: "Message" });
    const stop = page.locator("#chat .chat-go .chat-stop");
    const at = await slotOf(page);
    const stops = async () => (await sent(page, "Interrupt")).length;
    // Keep the interval between taps below Stop's 400ms guard even when the test runner is busy.
    await stillClock(page);
    for (const state of ["done", "working"]) {
      await page.evaluate(state => window.publish(state), state);
      await box.fill("While " + state);
      await tapAt(page, device, at);
      await tapAt(page, device, at);
      await stop.waitFor();
      await tapAt(page, device, at);
    }
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["While done", "While working"]);
    assert.equal(await stops(), 0);

    await page.clock.runFor(1000);
    await box.fill("Again");
    await tapAt(page, device, at);
    await stop.waitFor();
    assert.equal(await stop.getAttribute("aria-disabled"), "true");
    // The frame that shows Stop may come late. The 400ms start there.
    await tapAt(page, device, at);
    await page.clock.runFor(16);
    await page.clock.runFor(380);
    await tapAt(page, device, at);
    // A press that starts too early stays too early, however long it is held.
    await page.mouse.move(...at);
    await page.mouse.down();
    await page.clock.runFor(1000);
    await page.mouse.up();
    assert.equal(await stop.getAttribute("aria-disabled"), null);
    assert.equal(await stops(), 0);
    // One that starts on Send and ends on Stop belongs to neither. Android sends its click to what is there at the end.
    await box.fill("Once more");
    await page.mouse.down();
    await box.fill("");
    await stop.waitFor();
    await page.clock.runFor(1000);
    await page.mouse.up();
    await box.fill("Once more");
    await page.mouse.down();
    await box.fill("");
    await page.clock.runFor(1000);
    await stop.evaluate(el => el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    await page.mouse.up();
    assert.equal(await stops(), 0);
    // Then a press on Stop does stop, once.
    await tapAt(page, device, at);
    assert.equal(await stops(), 1);
    assert.equal((await sent(page, "SendPrompt")).length, 3);
  });

  test(`${platform}: Stop stays in place while its request is out, and a button that goes gives the focus back`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [user("u", "Go")] });
    const box = page.getByRole("textbox", { name: "Message" });
    const stop = page.locator("#chat .chat-go .chat-stop");
    await page.evaluate(() => { window.reply = a => a.method === "Interrupt" ? new Promise(resolve => { window.stopped = resolve; }) : {}; });
    const inBox = () => box.evaluate(el => el === document.activeElement);
    await stopReady(page);
    await stop.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.stopped);
    assert.ok(await stop.isVisible());
    assert.ok(await stop.isDisabled());
    assert.equal(await stop.evaluate(el => getComputedStyle(el).opacity), "0.5");
    assert.equal(await inBox(), !device.isMobile, "a phone's keyboard stays down");
    await page.evaluate(() => { window.publish("done"); window.stopped({}); });
    await stop.waitFor({ state: "hidden" });
    await page.evaluate(() => window.publish("working"));
    if (device.isMobile) return;
    // Send from the keyboard, with the key held down.
    await box.fill("Next");
    await button(page, "Send").focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await stopReady(page);
    assert.ok(await inBox());
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.equal(await box.inputValue(), "");
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["Next"]);
    assert.equal((await sent(page, "Interrupt")).length, 1);
  });

  test(`${platform}: a message sent during a turn is up next, and only one that went missing warns`, async t => {
    const page = await openSavedChat(t, device);
    await push(page, { reset: true, transcript: "one", items: [user("u", "Go")] });
    const box = page.getByRole("textbox", { name: "Message" });
    const receipt = page.locator("#chat .chat-sent .chat-receipt");
    const send = async text => {
      await box.fill(text);
      await press(page, button(page, "Send"));
      await page.locator("#chat .chat-sent .pending", { hasText: text }).waitFor();
    };
    await stillClock(page);
    await send("Then lint");
    assert.equal(await receipt.innerText(), "Up next");
    assert.equal(await receipt.getByRole("status").count(), 1);
    assert.equal(await receipt.locator("svg").count(), 1);
    assert.equal(await receipt.getByRole("button").count(), 0);
    assert.equal(await page.locator("#chat .chat-sent .pending").evaluate(el => getComputedStyle(el).opacity === "0.75" || el.getAnimations().length > 0), true);
    await page.clock.runFor(60000);
    assert.equal(await receipt.innerText(), "Up next", "a long turn is no reason to worry");
    // The end of one turn can be the start of the next.
    await page.evaluate(() => window.publish("done"));
    await page.clock.runFor(3900);
    assert.equal(await receipt.innerText(), "Up next");
    await page.evaluate(() => window.publish("working"));
    await page.clock.runFor(10000);
    assert.equal(await receipt.innerText(), "Up next");
    await page.evaluate(() => window.publish("done"));
    await page.clock.runFor(4100);
    assert.match(await receipt.innerText(), /^Awaiting confirmation/);
    assert.equal(await receipt.getByRole("button").count(), 2);
    assert.equal(await receipt.locator("svg").count(), 0);
    await push(page, { items: [user("lint", "Then lint")] });
    assert.equal(await receipt.count(), 0);
    assert.equal(await page.locator("#chat .chat-list > [data-recorded]").innerText(), "Then lint");

    // An idle agent has it at once. No note, unless it takes too long.
    await send("Ship it");
    await page.clock.runFor(3900);
    assert.equal(await receipt.count(), 0);
    await page.clock.runFor(200);
    assert.match(await receipt.innerText(), /^Awaiting confirmation/);
    await push(page, { items: [user("ship", "Ship it")] });
    assert.equal(await receipt.count(), 0);

    // A lost connection is never "Up next".
    await page.evaluate(() => { window.publish("working"); window.reply = a => { if (a.method === "SendPrompt") throw "connection reset by peer"; return {}; }; });
    await send("And tag it");
    await receipt.getByText("Connection lost. Check before sending again.").waitFor();
    assert.equal(await receipt.getByRole("button").count(), 2);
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
    assert.match(await busy.getByRole("status").textContent(), /^Working$/, "the step is not part of the status");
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
    assert.match(await search.locator("summary").textContent(), /Searched tauri tray icon/);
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
    await page.evaluate(() => window.publish("idle"));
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
    // What it said before more work is not the reply: no time, no Copy, no Quote.
    assert.equal(await page.locator("#chat .chat-actions").count(), 1);
    const copy = actions.getByRole("button", { name: "Copy the reply" });
    if (device === mac) {
      assert.equal(await copy.evaluate(b => getComputedStyle(b).opacity), "0", "faint until hover");
      await reply.hover();
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#chat .chat-list > .chat-msg.assistant + .chat-actions .chat-action")).opacity === "1");
    }
    await press(page, copy);
    await actions.getByRole("status").getByText("Copied").waitFor({ state: "attached" });
    assert.deepEqual(await page.evaluate(() => window.copied), [answer], "the reply as Claude wrote it");
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("about this:");
    await press(page, actions.getByRole("button", { name: "Quote in your message" }));
    assert.equal(await box.inputValue(),
      "about this:\n\n> The check used **<** where it needed **<=**.\n> Fixed in `src/auth.ts`.\n\n");
  });
}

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

// A message that starts with `!` runs as a shell command, as in Claude's terminal.
for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a ! message runs as a shell command and its transcript copy settles it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise(r => { window.sent = r; }) : {}; });
    const chat = page.locator("#chat");
    const box = page.getByRole("textbox", { name: "Message" });
    const form = chat.locator(".chat-compose");
    const look = () => form.evaluate(f => [f.classList.contains("shell"), getComputedStyle(f).backgroundColor, getComputedStyle(f.querySelector("textarea")).fontFamily]);
    const normal = await look();
    await box.fill("! git status");
    assert.match(await chat.locator(".chat-shell-hint").textContent(), /Shell command/);
    const shell = await look();
    assert.equal(shell[0], true, "the box turns into a terminal");
    assert.notEqual(shell[1], normal[1]);
    assert.match(shell[2], /monospace/);
    await box.fill(" git status");
    assert.deepEqual(await look(), normal, "deleting the ! brings the normal box back");
    assert.equal(await chat.locator(".chat-shell-hint").count(), 0);
    await box.fill("! git status");
    await press(page, button(page, "Send"));
    const mine = chat.locator(".chat-sent .chat-shell.pending");
    await mine.waitFor();
    assert.equal(await mine.locator(".chat-shell-cmd").textContent(), "git status");
    assert.equal(await chat.locator(".chat-msg.user").count(), 0, "a command is not a chat bubble");
    await page.evaluate(() => window.sent({}));
    assert.deepEqual(await sent(page, "SendPrompt"), [{ method: "SendPrompt", args: { id: "7", prompt: "! git status" } }]);
    await push(page, { reset: true, more: false, items: [{ ...item("u:0", "text", { text: "older" }), role: "user" }] });
    assert.equal(await mine.count(), 1, "history doesn't take its place");
    // Claude Code keeps the space after the "!".
    await push(page, { reset: false, more: false, items: [{ ...item("b:0", "note", { summary: "bash-input", text: "<bash-input> git status</bash-input>" }), role: "user" }] });
    assert.equal(await chat.locator(".chat-sent .chat-shell").count(), 0, "the transcript's copy takes its place");
    const block = chat.locator(".chat-list .chat-shell");
    assert.match(await block.textContent(), /Running…/);
    await push(page, { reset: false, more: false, items: [{ ...item("b:1", "note", { summary: "bash-stdout", text: "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>" }), role: "user" }] });
    assert.equal(await block.locator(".chat-shell-out").textContent(), "clean");
    assert.doesNotMatch(await block.textContent(), /Running…/);
  });
}
