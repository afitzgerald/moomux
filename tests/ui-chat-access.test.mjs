import assert from "node:assert/strict";
import { test } from "node:test";
import {
  desktops, phones, openApp, press, button, push, calls, setPageVisible, openSavedChat, item,
  openCodex, sent, afterResize, stopReady,
} from "./ui-chat-fixtures.mjs";

for (const [platform, device] of [...desktops, ...phones]) {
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
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    await chat.getByText(/Only the failed file/).waitFor();
    assert.deepEqual((await sent(page, "CodexMessages"))[0].args, { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop", "question", "steer"], work: true });
    assert.equal(await chat.getByText("Read only").count(), 0);
    assert.ok(await box.isVisible());
    await press(page, button(page, "Quote in your message"));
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

  test(platform + ": Codex sends a follow-up only with a verified active turn", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const send = button(page, "Send");
    const stop = button(page, "Stop");
    const addsToReply = chat.getByText("Adds to the current reply.", { exact: true });
    const prompt = "Check the original file sizes too.";
    const next = "Summarize the results.";
    const request = { id: "7", thread: "pin", token: "active-follow-up", prompt };
    await box.waitFor();
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "CodexMessages") {
          if (window.holdRead) {
            window.holdRead = false;
            return new Promise(resolve => { window.resumeRead = () => resolve(window.thread); });
          }
          return window.thread;
        }
        if (a.method === "SteerChatTurn") return new Promise(resolve => { window.finishFollowUp = resolve; });
        if (a.method === "StopChatTurn") return new Promise(resolve => { window.finishStop = resolve; });
        if (a.method === "SendCodexReply") return { ok: true };
        return {};
      };
    });
    async function read(label, fields) {
      await page.evaluate(({ label, fields }) => {
        delete window.thread.reply_token;
        delete window.thread.waiting_for;
        Object.assign(window.thread, { reply_busy: true, actions: {}, ...fields });
        window.thread.items.push({ id: label, role: "assistant", text: label });
      }, { label, fields });
      await setPageVisible(page, true);
      await chat.getByText(label, { exact: true }).waitFor();
    }

    await read("The active reply has no follow-up offer.", {});
    await chat.getByText("You can send this when the reply is ready.", { exact: true }).waitFor();
    assert.equal(await box.inputValue(), "");
    assert.ok(await send.isDisabled());
    await box.fill(prompt);
    const actions = { steer: { token: request.token }, stop: { token: "active-stop" } };
    for (const [label, fields] of [
      ["The turn also offered an idle reply.", { reply_token: "conflicting" }],
      ["The turn needs input.", { waiting_for: "input" }],
      ["The turn needs approval.", { waiting_for: "approval" }],
      ["The turn has an unfamiliar wait.", { waiting_for: "future wait" }],
      ["The turn has a malformed wait.", { waiting_for: { reason: "input" } }],
      ["The turn has a malformed follow-up token.", { actions: { steer: { token: {} } } }],
    ]) {
      await read(label, { actions, ...fields });
      assert.ok(await send.isDisabled(), label);
      assert.ok(await addsToReply.isHidden(), label);
    }
    // A press started on one offer must not land on a replacement turn.
    await read("The old reply accepts a follow-up.", { actions: { ...actions, steer: { token: "previous" } } });
    await addsToReply.waitFor();
    const old = await send.elementHandle();
    const at = await old.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await read("The active reply accepts a follow-up.", { actions });
    await page.mouse.up();
    assert.ok(!await old.evaluate(el => el.isConnected));
    assert.deepEqual(await sent(page, "SteerChatTurn"), []);
    await addsToReply.waitFor();
    await setPageVisible(page, false);
    await page.evaluate(() => { window.holdRead = true; });
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.resumeRead);
    assert.ok(await send.isDisabled());
    assert.ok(await stop.isHidden());
    assert.equal(await box.inputValue(), prompt);
    await page.evaluate(() => { window.resumeRead(); window.resumeRead = null; });
    await addsToReply.waitFor();
    assert.ok(await send.isEnabled());
    assert.equal(await send.evaluate(el => document.getElementById(el.getAttribute("aria-describedby"))?.textContent),
      "Adds to the current reply.");
    await send.evaluate(el => { el.click(); el.click(); });
    await page.waitForFunction(() => window.finishFollowUp);
    await box.fill(next);
    assert.ok(await send.isDisabled());
    await page.evaluate(() => {
      window.holdRead = true;
      window.finishFollowUp({ ok: true });
    });
    await page.waitForFunction(() => window.resumeRead);
    await chat.getByText("Adding to this reply", { exact: true }).waitFor();
    assert.equal(await button(page, "Dismiss unconfirmed message").count(), 0);
    assert.ok(await chat.getByText("You can send this when the reply is ready.", { exact: true }).isHidden());
    assert.ok(await send.isDisabled());
    await page.evaluate(prompt => {
      window.thread.items.push({ id: "follow-up", role: "user", text: prompt });
      window.thread.actions.steer.token = "next-follow-up";
      window.resumeRead();
    }, prompt);
    await chat.locator(".chat-list .user", { hasText: prompt }).waitFor();
    await addsToReply.waitFor();
    assert.ok(await send.isEnabled());
    assert.deepEqual((await sent(page, "SteerChatTurn")).map(a => a.args), [request]);

    await press(page, stop);
    await page.waitForFunction(() => window.finishStop);
    assert.ok(await send.isDisabled());
    assert.ok(await addsToReply.isHidden());
    assert.equal(await box.inputValue(), next);
    await page.evaluate(() => {
      delete window.thread.actions;
      window.finishStop({ ok: true });
    });
    await chat.getByText("Stop requested. Waiting for Codex.", { exact: true }).waitFor();
    assert.ok(await send.isDisabled());
    await read("The turn is finished.", { reply_busy: false, reply_token: "idle-reply" });
    assert.ok(await addsToReply.isHidden());
    assert.equal(await box.inputValue(), next);
    await press(page, send);
    assert.deepEqual((await sent(page, "SteerChatTurn")).map(a => a.args), [request]);
    assert.deepEqual((await sent(page, "SendCodexReply")).map(a => a.args), [
      { id: "7", thread: "pin", token: "idle-reply", prompt: next },
    ]);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
    for (const method of ["SendPrompt", "SendKeys", "SendText", "Interrupt", "Capture"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": Codex restores a refused follow-up and never retries an unknown receipt", async t => {
    const page = await openApp(t, { device, chatOn: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const send = button(page, "Send");
    const prompt = "Keep the local copy.";
    const addsToReply = chat.getByText("Adds to the current reply.", { exact: true });
    await box.waitFor();
    await page.evaluate(() => {
      delete window.thread.reply_token;
      Object.assign(window.thread, { reply_busy: true, actions: { steer: { token: "old-follow-up" } } });
      window.reply = a => {
        if (a.method === "CodexMessages") {
          if (window.holdRead) {
            window.holdRead = false;
            return new Promise(resolve => { window.resumeRead = () => resolve(window.thread); });
          }
          return window.thread;
        }
        if (a.method === "SteerChatTurn") {
          window.holdRead = true;
          if (a.args.token === "old-follow-up") throw "Codex declined the follow-up";
          return { unknown: true };
        }
        return {};
      };
    });
    await box.fill(prompt);
    await setPageVisible(page, true);
    await addsToReply.waitFor();
    await press(page, send);
    await chat.locator(".chat-sent .failed").waitFor();
    await page.waitForFunction(() => window.resumeRead);
    assert.equal(await box.inputValue(), prompt);
    assert.ok(await send.isDisabled());
    await page.evaluate(() => {
      window.thread.actions.steer.token = "fresh-follow-up";
      window.resumeRead();
      window.resumeRead = null;
    });
    await addsToReply.waitFor();
    await press(page, send);
    await chat.getByText("Connection lost. Check before sending again.", { exact: true }).waitFor();
    await page.waitForFunction(() => window.resumeRead);
    assert.equal(await box.inputValue(), "");
    await box.fill("Keep my next draft.");
    assert.ok(await send.isDisabled());
    await page.evaluate(prompt => {
      window.thread.items.push({ id: "follow-up", role: "user", text: prompt });
      window.thread.actions.steer.token = "another-follow-up";
      window.resumeRead();
    }, prompt);
    await chat.locator(".chat-list .user", { hasText: prompt }).waitFor();
    await addsToReply.waitFor();
    const reads = (await sent(page, "CodexMessages")).length;
    await page.clock.fastForward(3200);
    await page.waitForFunction(reads => window.actions.filter(a => a.method === "CodexMessages").length > reads, reads);
    assert.equal(await box.inputValue(), "Keep my next draft.");
    assert.deepEqual((await sent(page, "SteerChatTurn")).map(a => a.args), [
      { id: "7", thread: "pin", token: "old-follow-up", prompt },
      { id: "7", thread: "pin", token: "fresh-follow-up", prompt },
    ]);
    assert.deepEqual(await sent(page, "SendCodexReply"), []);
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
      { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop", "question", "steer"], work: true });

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
    // Codex must never read the pane. The idle Claude session that
    // replaces it can read a suggested reply after 300 ms.
    await page.clock.fastForward(400);
    assert.deepEqual(await sent(page, "Capture"), []);
    await page.evaluate(() => window.publish("done"));
    await page.waitForFunction(() => !!window.chat?.frames);
    await push(page, { reset: true, transcript: "new", items: [item("new", "text", { text: "Claude’s conversation" })] });
    await page.evaluate(() => window.stopRefusal("internal error details"));
    await chat.getByText("Claude’s conversation").waitFor();
    await page.clock.fastForward(400);
    assert.doesNotMatch(await chat.innerText(), /internal error|Couldn’t stop/);
    assert.equal((await stops()).length, 4);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
    for (const method of ["SendCodexReply", "OpenChatQuestion", "AnswerChatQuestion", "Interrupt", "SendKeys", "PendingPrompt"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": a verified Codex wait preserves the draft and keeps Stop available", async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const busy = chat.locator(".chat-busy");
    const status = busy.getByRole("status");
    const stop = button(page, "Stop");
    const send = button(page, "Send");
    const waitText = /Waiting for (input|approval)/;
    await box.waitFor();
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method === "StopChatTurn") {
          delete window.thread.actions;
          return { ok: true };
        }
        if (a.method !== "CodexMessages") return {};
        if (window.dropRead) throw "connection reset by peer";
        if (window.offerChoice && !a.args.choice) return { choices: [{ thread: "pin", title: "Review uploads" }] };
        return window.thread;
      };
    });
    const read = async (step, fields) => {
      await page.evaluate(({ step, fields }) => {
        Object.assign(window.thread, fields);
        window.thread.items.push({ id: step, role: "assistant", text: "Read " + step });
      }, { step, fields });
      await setPageVisible(page, true);
      await chat.getByText("Read " + step, { exact: true }).waitFor();
    };
    const expectWait = async (label, hint) => {
      await status.getByText(label, { exact: true }).waitFor({ timeout: 2500 });
      await status.getByText(hint, { exact: true }).waitFor();
      assert.equal(await busy.locator(".chat-cow").count(), 0);
      assert.ok(await send.isDisabled());
    };

    await read("input", { reply_token: "", reply_busy: true, waiting_for: "input" });
    await expectWait("Waiting for input", "Answer the question in Codex.");
    await box.fill("Keep my draft for later");
    await box.press("Enter");
    if (device.isMobile) await box.fill("Keep my draft for later");
    assert.ok(await send.isDisabled());
    assert.equal(await stop.count(), 0, "a wait does not grant Stop");
    assert.doesNotMatch(await chat.innerText(), /You can send this when/);
    await box.press("Escape");

    await read("approval", { waiting_for: "approval", actions: { stop: { token: "same-turn" } } });
    await expectWait("Waiting for approval", "Review the request in Codex.");
    await page.clock.fastForward(3400);
    await expectWait("Waiting for approval", "Review the request in Codex.");
    assert.equal(await box.inputValue(), "Keep my draft for later");
    const stopBox = await stop.boundingBox();
    const statusBox = await status.boundingBox();
    assert.ok(statusBox.x + statusBox.width <= stopBox.x, "the status wraps before Stop");
    if (device.isMobile) assert.ok(stopBox.height >= 44 && stopBox.width >= 44, JSON.stringify(stopBox));
    await box.press("Escape");
    await chat.getByText("Stop requested. Waiting for Codex.", { exact: true }).waitFor();
    await expectWait("Waiting for approval", "Review the request in Codex.");
    assert.equal(await stop.count(), 0);
    assert.deepEqual((await sent(page, "StopChatTurn")).map(a => a.args),
      [{ id: "7", thread: "pin", token: "same-turn" }]);

    await read("working again", { waiting_for: undefined });
    assert.match(await status.textContent(), /^Working$/);
    await read("unknown reason", { waiting_for: "future reason" });
    assert.doesNotMatch(await chat.innerText(), waitText);
    await read("malformed reason", { waiting_for: { reason: "input" } });
    assert.doesNotMatch(await chat.innerText(), waitText);
    await read("malformed token", { waiting_for: "input", reply_token: false });
    assert.doesNotMatch(await chat.innerText(), waitText);
    await read("conflicting token", { reply_token: "ready" });
    assert.doesNotMatch(await chat.innerText(), waitText);
    await read("ready", { reply_busy: false });
    assert.equal(await busy.isVisible(), false);
    assert.ok(await send.isEnabled());
    assert.equal(await box.inputValue(), "Keep my draft for later");

    await read("waiting again", { reply_busy: true, reply_token: "", waiting_for: "input" });
    await expectWait("Waiting for input", "Answer the question in Codex.");
    await page.evaluate(() => window.snapshot({ err: "Lost the status stream" }));
    await status.getByText("Waiting for input", { exact: true }).waitFor({ state: "hidden" });
    assert.ok(await send.isDisabled());
    await page.evaluate(() => {
      window.dropRead = true;
      window.publish("working", [{ id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" }],
        { chat: "read-only", check_chat_reply: true });
    });
    await setPageVisible(page, true);
    await chat.getByText("Reconnecting…", { exact: true }).waitFor();
    assert.doesNotMatch(await chat.innerText(), waitText);
    assert.equal(await box.inputValue(), "Keep my draft for later");

    await page.evaluate(() => { window.dropRead = false; window.thread.thread = "different"; });
    await setPageVisible(page, true);
    await chat.getByText("The conversation changed", { exact: true }).waitFor();
    assert.doesNotMatch(await chat.innerText(), waitText);
    assert.equal(await box.count(), 0);
    await page.evaluate(() => { window.thread.thread = "pin"; window.offerChoice = true; });
    await press(page, button(page, "Open conversation"));
    await press(page, button(page, "Review uploads"));
    await chat.getByText("Read only", { exact: true }).waitFor();
    assert.doesNotMatch(await chat.innerText(), waitText);
    assert.equal(await box.count(), 0);
    assert.equal(await stop.count(), 0);
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, choice: "pin", work: true });
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
    for (const method of ["SendCodexReply", "Interrupt", "SendKeys", "PendingPrompt", "Capture"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": Codex keeps Stop unavailable without live verified access", async t => {
    const page = await openApp(t, { device, chatOn: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const stop = button(page, "Stop");
    await box.fill("Keep this draft here");
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "CodexMessages") return {};
        if (window.offline) throw "connection reset by peer";
        if (window.changing && !a.args.choice) return { choices: [
          { thread: "pin", title: "Review uploads" }, { thread: "other", title: "Check receipts" },
        ] };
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
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, choice: "pin", work: true });
    assert.deepEqual(await sent(page, "StopChatTurn"), []);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex rechecks a single candidate on open without choosing it", async t => {
    const page = await openApp(t, { device, chatOn: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true, choices: [{ thread: "pin" }] });
    const box = chat.getByRole("textbox", { name: "Message" });
    await chat.getByText("Open this chat?").waitFor();
    assert.ok(await box.isHidden());
    await setPageVisible(page, false);
    await page.clock.fastForward(10000);
    assert.equal((await sent(page, "CodexMessages")).length, 1);
    await page.evaluate(() => { window.reply = () => { throw "connection reset by peer"; }; });
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.actions.filter(a => a.method === "CodexMessages").length === 2);
    assert.ok(await chat.getByText("Open this chat?").isVisible());
    await page.evaluate(() => { window.reply = a => a.method === "CodexMessages" ? window.thread : {}; });
    await page.clock.fastForward(8100);
    await box.waitFor({ timeout: 2500 });
    await box.fill("Keep the successful uploads.");
    assert.ok(await button(page, "Send").isEnabled());
    assert.ok((await sent(page, "CodexMessages")).every(a => a.args.check_reply && !("choice" in a.args)));
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex keeps the draft editable when the active chat briefly loses verification", async t => {
    const page = await openApp(t, { device, chatOn: true });
    await page.clock.install();
    const chat = await openCodex(page, { saved: true, reply: true });
    const box = chat.getByRole("textbox", { name: "Message" });
    const send = button(page, "Send");
    const stop = button(page, "Stop");
    const answer = button(page, "Answer here");
    const previousReply = chat.getByText(/Only the failed file/);
    await box.fill("Keep the originals.");
    await page.evaluate(() => {
      Object.assign(window.thread, { reply_token: "", reply_busy: true, waiting_for: "input",
        actions: { stop: { token: "old-stop" }, question: { token: "old-question" } } });
      window.reply = a => {
        if (a.method === "SendCodexReply") return { ok: true };
        if (a.method !== "CodexMessages") return {};
        if (!window.unverified) return window.thread;
        window.unverifiedReads = (window.unverifiedReads || 0) + 1;
        return { choices: [{ thread: "pin", title: "Review uploads" }] };
      };
    });
    await setPageVisible(page, true);
    await answer.waitFor();
    await stopReady(page);

    await page.evaluate(() => { window.unverified = true; });
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.unverifiedReads === 1);
    assert.ok(await previousReply.isVisible());
    assert.ok(await box.isEditable());
    assert.equal(await box.inputValue(), "Keep the originals.");
    assert.ok(await send.isDisabled());
    assert.ok(await stop.isHidden());
    assert.ok(await answer.isHidden());
    assert.equal(await button(page, "Review uploads").count(), 0);
    await box.fill("Keep the originals. Retry the failed upload.");
    await box.press("Escape");

    await page.clock.fastForward(8100);
    await page.waitForFunction(() => window.unverifiedReads >= 2);
    assert.ok(await previousReply.isVisible());
    assert.equal(await box.inputValue(), "Keep the originals. Retry the failed upload.");
    assert.ok(await send.isDisabled());

    await page.evaluate(() => {
      window.unverified = false;
      Object.assign(window.thread, { waiting_for: "", actions: { stop: { token: "fresh-stop" } } });
      window.thread.items.push({ id: "3", role: "assistant", text: "I am checking the upload." });
    });
    await page.clock.fastForward(8100);
    await chat.getByText("I am checking the upload.").waitFor({ timeout: 2000 });
    assert.ok(await send.isDisabled());
    await stopReady(page);
    assert.equal(await box.inputValue(), "Keep the originals. Retry the failed upload.");
    // Reading the transcript succeeded, but the core could not check the
    // live server. An old follow-up token must not survive that read.
    await page.evaluate(() => {
      delete window.thread.reply_busy;
      window.thread.actions.steer = { token: "expired" };
      window.thread.items.push({ id: "pause", role: "assistant", text: "The check is almost complete." });
    });
    await setPageVisible(page, true);
    await chat.getByText("The check is almost complete.").waitFor();
    assert.ok(await box.isEditable());
    assert.ok(await send.isDisabled());
    assert.ok(await stop.isHidden());
    assert.deepEqual(await sent(page, "SteerChatTurn"), []);
    const draft = "Keep the originals. Report the failed upload.";
    await box.fill(draft);

    await page.evaluate(() => {
      Object.assign(window.thread, { reply_busy: false, reply_token: "fresh-reply", actions: {} });
      window.thread.items.push({ id: "4", role: "assistant", text: "The upload check finished." });
    });
    await page.clock.fastForward(8100);
    await chat.getByText("The upload check finished.").waitFor({ timeout: 2000 });
    assert.equal(await box.inputValue(), draft);
    assert.ok(await send.isEnabled());
    assert.deepEqual(await sent(page, "SendCodexReply"), []);
    await press(page, send);
    assert.deepEqual((await sent(page, "SendCodexReply")).map(a => a.args),
      [{ id: "7", thread: "pin", token: "fresh-reply", prompt: draft }]);
    assert.ok((await sent(page, "CodexMessages")).every(a => a.args.check_reply && !("choice" in a.args)));
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "write"].includes(c)));
    for (const method of ["StopChatTurn", "OpenChatQuestion", "AnswerChatQuestion", "SendPrompt", "SendText", "SendKeys", "Interrupt"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
  });

  test(platform + ": Codex restores a refused draft and never retries uncertain delivery", async t => {
    const page = await openApp(t, { device, chatOn: true });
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
    const page = await openApp(t, { device, chatOn: true });
    await page.clock.install();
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
          // Hold the recheck until the user finishes typing, even on a slow device.
          return new Promise(resolve => {
            window.confirmChat = () => resolve({ thread: "pin", reply_token: "second", items: [...window.thread.items,
              { id: "3", role: "user", text: "Yes" },
              { id: "4", role: "assistant", text: "Only the missing file was retried." }] });
          });
        }
        return {};
      };
    });
    await press(page, button(page, "Send"));
    await chat.getByText("Checking this chat. You can keep typing.").waitFor();
    await page.clock.fastForward(1600);
    await page.waitForFunction(() => window.confirmChat);
    assert.equal(await chat.locator(".chat-choices").count(), 0);
    assert.ok(await box.isVisible());
    await box.fill("Keep my next draft");
    assert.ok(await button(page, "Send").isDisabled());
    await page.evaluate(() => window.confirmChat());
    await chat.getByText("Only the missing file was retried.").waitFor();
    assert.equal(await box.inputValue(), "Keep my next draft");
    assert.ok(await button(page, "Send").isEnabled());
    assert.equal(await chat.locator(".chat-sent .pending").count(), 0);
    assert.ok((await sent(page, "CodexMessages")).every(a => !a.args.choice));
    assert.equal((await sent(page, "SendCodexReply")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": Codex ignores a late read and locks the draft when the host withdraws reply access", async t => {
    const page = await openApp(t, { device, chatOn: true });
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
    assert.equal(await button(page, "Quote in your message").count(), 0);
    await page.evaluate(() => window.publish("working", [
      { id: "7", agent: "codex", name: "Lens", project: "Test", worktree_path: "/w" },
    ], { chat: "read-only", check_chat_reply: true }));
    await box.waitFor();
    assert.equal(await box.inputValue(), "Only in the verified chat");
    assert.equal((await sent(page, "SendCodexReply")).length, 1);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(platform + ": a Codex turn has one time, Copy and Quote, under its last message once it ends", async t => {
    const page = await openApp(t, { device, chatOn: true });
    const footed = () => page.locator("#chat .chat-actions").evaluateAll(rows => rows.map(r => r.previousElementSibling.dataset.chatId));
    const footers = ids => page.waitForFunction(ids =>
      JSON.stringify([...document.querySelectorAll("#chat .chat-actions")].map(r => r.previousElementSibling.dataset.chatId)) === ids, JSON.stringify(ids), { timeout: 5000 });
    const chat = await openCodex(page, { saved: true, reply: true });
    await chat.getByText(/Only the failed file/).waitFor();
    assert.deepEqual(await footed(), ["2"]);
    await page.evaluate(() => {
      Object.assign(window.thread, { reply_busy: true, reply_token: "" });
      window.thread.items.push({ id: "3", role: "user", text: "Retry it." }, { id: "4", role: "assistant", text: "Checking the queue." },
        { id: "5", role: "assistant", text: "The file is back in the queue." });
    });
    await setPageVisible(page, true);
    await chat.getByText("back in the queue").waitFor();
    assert.deepEqual(await footed(), ["2"], "Codex never marks its interim messages");

    // Back from the background mid-turn, the chat is checked before anyone knows whether the turn still runs.
    await page.evaluate(() => { window.reply = a => a.method === "CodexMessages" ? new Promise(resolve => { window.read = () => resolve(window.thread); }) : {}; });
    await setPageVisible(page, false);
    await setPageVisible(page, true);
    await page.waitForFunction(() => window.read);
    assert.deepEqual(await footed(), ["2"]);
    await page.evaluate(() => {
      Object.assign(window.thread, { reply_busy: false, reply_token: "next" });
      window.reply = a => a.method === "CodexMessages" ? window.thread : {};
      window.read();
    });
    await footers(["2", "5"]);
  });

  test(platform + ": Codex moves no draft across a change of thread or manual selection", async t => {
    const page = await openApp(t, { device, chatOn: true });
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
        ? a.args.choice ? window.thread : { choices: [
          { thread: "different", title: "Review uploads" }, { thread: "other", title: "Check receipts" },
        ] }
        : {};
    });
    await setPageVisible(page, true);
    await press(page, button(page, "Review uploads"));
    await chat.getByText(/Only the failed file/).waitFor();
    assert.equal(await box.count(), 0);
    assert.equal(await button(page, "Quote in your message").count(), 0);
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, choice: "different", work: true });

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
    assert.deepEqual((await sent(page, "CodexMessages")).at(-1).args, { id: "7", allow_choices: true, check_reply: true, check_actions: ["stop", "question", "steer"], work: true });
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
    assert.equal(await button(page, "Copy the reply").count(), 1);
    assert.equal(await button(page, "Quote in your message").count(), 0);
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
    assert.deepEqual((await sent(page, "CodexMessages")).map(a => a.args), [{ id: "7", allow_choices: true, work: true }]);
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
