import assert from "node:assert/strict";
import { test } from "node:test";
import { engine } from "./ui-browser.mjs";
import { afterResize, button, calls, desktops, openApp, openCodex, phones, press, resizeVisualViewport, sent, setPageVisible, stopReady } from "./ui-chat-fixtures.mjs";

const question = {
  header: "Album",
  question: "Which album?",
  options: [
    { label: "Trips", description: "Keep travel photos together.", token: "option-one" },
    { label: "Family", description: "Add photos to the family album.", token: "option-two" },
  ],
};
const answerName = "Answer here";

async function capture(page, platform, state) {
  const screenshots = process.env.MOOMUX_CHAT_QUESTION_SCREENSHOTS;
  if (!screenshots) return;
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: `${screenshots}/${platform.toLowerCase()}-${engine}-${state}-${colorScheme}.png` });
  }
}

async function waitingChat(t, device) {
  const page = await openApp(t, { device, chatOn: true, csp: true });
  const chat = await openCodex(page, { saved: true, reply: true });
  await chat.getByRole("textbox", { name: "Message" }).waitFor();
  await page.evaluate(question => {
    window.question = question;
    window.choiceResult = { resolved: true };
    window.reply = a => {
      if (a.method === "CodexMessages") return structuredClone(window.thread);
      if (a.method === "OpenChatQuestion") return typeof window.question === "function" ? window.question() : window.question;
      if (a.method === "AnswerChatQuestion") return typeof window.choiceResult === "function" ? window.choiceResult() : window.choiceResult;
      return {};
    };
  }, question);
  return { page, chat };
}

async function read(page, chat, step, fields, message = "Read " + step) {
  await page.evaluate(({ step, fields, message }) => {
    Object.assign(window.thread, { reply_busy: true, reply_token: "", waiting_for: "input",
      actions: { question: { token: step }, stop: { token: "turn-stop" } }, ...fields });
    window.thread.items = [
      { id: "request", role: "user", text: "Please retry the photos that failed to upload." },
      { id: "read-" + step, role: "assistant", text: message },
    ];
  }, { step, fields, message });
  await setPageVisible(page, true);
  await chat.getByText(message, { exact: true }).waitFor({ timeout: 3000 });
}

async function readDifferentThread(page, chat) {
  await page.evaluate(() => {
    Object.assign(window.thread, { thread: "another", reply_busy: false, reply_token: "ready", actions: {} });
  });
  await setPageVisible(page, true);
  await chat.getByText("The conversation changed", { exact: true }).waitFor();
  await page.evaluate(() => window.finishAfterChange());
  await press(page, button(page, "Open conversation"));
  await chat.getByRole("textbox", { name: "Message" }).waitFor();
  assert.equal(await chat.getByRole("textbox", { name: "Message" }).inputValue(), "");
}

async function noTerminalInput(page) {
  assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
  for (const method of ["SendCodexReply", "SteerChatTurn", "StopChatTurn", "Interrupt", "SendKeys", "SendText", "Capture"]) {
    assert.deepEqual(await sent(page, method), [], method);
  }
}

for (const [platform, device] of phones) {
  test(platform + ": a long Codex question leaves the draft and Back above the keyboard", async t => {
    const { page, chat } = await waitingChat(t, { ...device, viewport: { width: 320, height: 568 } });
    const draft = chat.getByRole("textbox", { name: "Message" });
    await read(page, chat, "long");
    await page.evaluate(() => {
      window.question.question = "Which album should I use? " + "Photo details. ".repeat(60);
    });
    await press(page, button(page, answerName));
    const panel = chat.locator(".chat-live-question");
    const back = chat.getByRole("button", { name: "Back" });
    const family = panel.getByRole("button", { name: "Family" });
    await family.waitFor();
    // Too long for one row in any font: the choices still keep their room.
    const words = "Keep the originals, and add the new photos.";
    await draft.fill(words);
    const visible = 304;
    await resizeVisualViewport(page, visible);
    await afterResize(page);
    await capture(page, platform, "keyboard");
    const available = await panel.evaluate(el => {
      const style = getComputedStyle(el);
      return el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    });
    assert.ok(available >= 44, "room for a choice");
    for (const control of [draft, back, button(page, "Stop")]) {
      const shown = await control.evaluate((el, visible) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= visible && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }, visible);
      assert.ok(shown, control + " is in sight");
    }
    await resizeVisualViewport(page);
    await afterResize(page);
    await family.scrollIntoViewIfNeeded();
    await press(page, family);
    await panel.waitFor({ state: "hidden" });
    assert.deepEqual((await sent(page, "AnswerChatQuestion")).map(a => a.args.token), ["option-two"]);
    assert.equal(await draft.inputValue(), words);
    await noTerminalInput(page);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Codex opens and answers one verified choice in Chat", async t => {
    const pageDevice = device.isMobile ? { ...device, viewport: { width: 320, height: 568 } } : device;
    const { page, chat } = await waitingChat(t, pageDevice);
    const draft = chat.getByRole("textbox", { name: "Message" });
    const opener = button(page, answerName);
    const stop = button(page, "Stop");
    const send = button(page, "Send");
    const choices = chat.getByRole("group", { name: "Which album?" });
    const trips = choices.getByRole("button", { name: "Trips" });

    await read(page, chat, "approval", { waiting_for: "approval" });
    assert.equal(await opener.count(), 0);
    await read(page, chat, "conflict", { reply_token: "reply-token" });
    assert.equal(await opener.count(), 0);
    await read(page, chat, "malformed", { actions: { question: { token: {} } } });
    assert.equal(await opener.count(), 0);
    await read(page, chat, "question-key", {}, "All three photos uploaded. I can sort them into an album now.");
    await opener.waitFor({ timeout: 2000 });
    await draft.fill("Keep the originals.");
    assert.ok(await send.isDisabled());
    await stopReady(page);
    assert.deepEqual(await sent(page, "OpenChatQuestion"), []);
    assert.ok(await choices.isHidden());
    const check = (await sent(page, "CodexMessages")).at(-1).args;
    assert.deepEqual(check, { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop", "question", "steer"], work: true });

    await capture(page, platform, "waiting");
    await press(page, opener);
    await trips.waitFor();
    assert.equal(await trips.locator("strong").textContent(), "Trips");
    assert.equal(await trips.locator(".chat-ask-d").textContent(), question.options[0].description);
    assert.equal(await choices.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.ok((await trips.boundingBox()).height >= 44);
    assert.equal(await draft.inputValue(), "Keep the originals.");
    assert.ok(await draft.isVisible());
    await stopReady(page);
    assert.equal(await stop.count(), 1);
    await capture(page, platform, "choices");

    // Find keeps the choices and gives Escape first priority.
    await press(page, button(page, "Find in chat"));
    const find = chat.getByRole("searchbox", { name: "Find in chat" });
    await find.fill("failed");
    await chat.locator(".chat-find").getByText(/1 of [12]/).waitFor({ timeout: 2000 });
    await find.press("Escape");
    await trips.waitFor();
    await trips.press("Escape");
    await choices.waitFor({ state: "hidden" });
    await opener.waitFor();
    assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    assert.deepEqual(await sent(page, "AnswerChatQuestion"), []);

    await press(page, opener);
    await trips.waitFor();
    // The same token remains readable across polls, and nothing reopens the card.
    const reads = (await sent(page, "CodexMessages")).length;
    await page.waitForFunction(reads => window.actions.filter(a => a.method === "CodexMessages").length > reads, reads);
    assert.ok(await trips.isVisible());
    assert.deepEqual((await sent(page, "OpenChatQuestion")).map(a => a.args), [
      { id: "7", thread: "pin", token: "question-key" },
      { id: "7", thread: "pin", token: "question-key" },
    ]);
    await page.evaluate(() => {
      window.choiceResult = () => {
        delete window.thread.actions.question;
        return { resolved: true };
      };
    });
    await trips.evaluate(el => { el.click(); el.click(); });
    await chat.getByText("Question closed.", { exact: true }).waitFor();
    assert.ok(await choices.isHidden());
    assert.equal(await opener.count(), 0);
    assert.doesNotMatch(await chat.innerText(), /Question for you|Waiting for input|Answer the question in Codex/);
    assert.deepEqual((await sent(page, "AnswerChatQuestion")).map(a => a.args), [
      { id: "7", thread: "pin", token: "option-one" },
    ]);
    await stopReady(page);
    assert.ok(await send.isDisabled());
    assert.equal(await draft.inputValue(), "Keep the originals.");
    // Another question on the same turn can have the same offer token.
    await read(page, chat, "question-key");
    await opener.waitFor();
    assert.equal(await chat.getByText("Question closed.", { exact: true }).count(), 0);
    assert.ok(await choices.isHidden());
    await read(page, chat, "review", { waiting_for: "approval" });
    await chat.getByText("Waiting for approval", { exact: true }).waitFor();
    assert.equal(await chat.getByText("Question closed.", { exact: true }).count(), 0);
    assert.equal(await opener.count(), 0, "a separate approval has no question action");
    await noTerminalInput(page);
  });

  test(platform + ": Codex can check a replacement question after another device answers", async t => {
    const { page, chat } = await waitingChat(t, device);
    const draft = chat.getByRole("textbox", { name: "Message" });
    await draft.fill("Keep this draft");
    await read(page, chat, "same-turn");
    await press(page, button(page, answerName));
    const trips = button(page, "Trips");
    await trips.waitFor();
    await page.evaluate(() => {
      window.question = { question: "Keep a backup?", options: [{ label: "Keep a copy", token: "new-option" }] };
      window.choiceResult = () => { throw "Question changed"; };
    });
    await press(page, trips);
    const retry = button(page, "Check again");
    await retry.waitFor({ timeout: 2500 });
    const status = chat.locator(".chat-busy");
    assert.match(await status.innerText(), /Choice unavailable/);
    assert.doesNotMatch(await chat.innerText(), /Checking Codex|Question for you|Keep a backup/);
    assert.equal((await sent(page, "OpenChatQuestion")).length, 1);
    await capture(page, platform, "declined");
    await press(page, retry);
    await button(page, "Keep a copy").waitFor();
    assert.ok(await trips.isHidden());
    assert.equal(await draft.inputValue(), "Keep this draft");
    assert.deepEqual((await sent(page, "AnswerChatQuestion")).map(a => a.args.token), ["option-one"]);
    await noTerminalInput(page);
  });

  test(platform + ": Codex discards stale choices and never retries an uncertain answer", async t => {
    const { page, chat } = await waitingChat(t, device);
    const opener = button(page, answerName);
    const trips = button(page, "Trips");
    const draft = chat.getByRole("textbox", { name: "Message" });
    await draft.fill("Keep this draft");
    await read(page, chat, "first");
    await page.evaluate(() => {
      const question = window.question;
      window.question = () => new Promise(resolve => {
        window.finishQuestion = () => resolve(question);
      });
    });
    await press(page, opener);
    await page.waitForFunction(() => window.finishQuestion);
    await setPageVisible(page, false);
    await setPageVisible(page, true);
    await page.evaluate(() => window.finishQuestion());
    await afterResize(page);
    assert.ok(await trips.isHidden());
    assert.equal((await sent(page, "OpenChatQuestion")).length, 1);

    await read(page, chat, "new");
    await page.evaluate(question => { window.question = { ...question, options: [...question.options, question.options[0]] }; }, question);
    await press(page, opener);
    await chat.getByText("Chat can’t show these choices. Answer in Codex.", { exact: true }).waitFor({ timeout: 2000 });
    await button(page, "Check again").waitFor({ timeout: 2000 });
    assert.equal(await opener.count(), 0);
    assert.equal(await draft.inputValue(), "Keep this draft");
    assert.ok(await trips.isHidden());
    assert.deepEqual(await sent(page, "AnswerChatQuestion"), []);

    await read(page, chat, "answer");
    await page.evaluate(question => { window.question = question; }, question);
    const uncertain = chat.getByText("Couldn’t confirm the answer.", { exact: true });
    const retry = button(page, "Check again");
    // A refreshed turn may still carry the same open token. It can only
    // produce fresh options after another deliberate open.
    const outcomes = ["lost", { unconfirmed: true }, { ok: true }, null, { resolved: true, ok: false }];
    for (const [i, outcome] of outcomes.entries()) {
      await page.evaluate(outcome => {
        window.choiceResult = outcome === "lost" ? () => { throw "connection lost"; } : outcome;
      }, outcome);
      await press(page, i ? retry : opener);
      await press(page, trips);
      await uncertain.waitFor({ timeout: 2500 });
      assert.ok(await trips.isHidden());
      await retry.waitFor({ timeout: 2500 });
      assert.equal((await sent(page, "OpenChatQuestion")).length, i + 3);
      assert.equal((await sent(page, "AnswerChatQuestion")).length, i + 1);
    }

    // A changed token in the same turn offers a new explicit open.
    await read(page, chat, "next");
    await opener.waitFor();
    assert.ok(await trips.isHidden());
    assert.equal((await sent(page, "OpenChatQuestion")).length, outcomes.length + 2);
    await press(page, opener);
    await trips.waitFor();
    await press(page, chat.getByRole("button", { name: "Back" }));
    await trips.waitFor({ state: "hidden" });
    assert.equal(await draft.inputValue(), "Keep this draft");
    await press(page, opener);
    await trips.waitFor();
    await read(page, chat, "became-working", { waiting_for: undefined });
    await trips.waitFor({ state: "hidden" });

    await read(page, chat, "before-disconnect");
    await press(page, opener);
    await trips.waitFor();
    await page.evaluate(() => window.snapshot({ err: "Lost the status stream" }));
    await trips.waitFor({ state: "hidden" });
    await page.evaluate(() => window.publish("working", [
      { id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" },
    ], { chat: "read-only", check_chat_reply: true }));
    await setPageVisible(page, true);
    await opener.waitFor();
    assert.ok(await trips.isHidden());
    assert.equal(await draft.inputValue(), "Keep this draft");
    await page.evaluate(() => {
      const question = window.question;
      window.question = () => new Promise(resolve => {
        window.finishAfterChange = () => resolve(question);
      });
    });
    await press(page, opener);
    await page.waitForFunction(() => window.finishAfterChange);
    await readDifferentThread(page, chat);
    assert.ok(await trips.isHidden());
    assert.equal((await sent(page, "AnswerChatQuestion")).length, outcomes.length);
    await noTerminalInput(page);
  });
}
