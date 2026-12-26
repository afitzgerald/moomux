import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mac, desktops, phones, openApp, press, button, push, calls, resizeVisualViewport, openChat,
  openSavedChat, item, openCodex, sent, setPageVisible, screenAsk, many, afterResize,
} from "./ui-chat-fixtures.mjs";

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
  for (const reading of [false, true]) {
    const where = reading ? "the reader’s place" : "the latest message in view";
    test(`${platform}: a delivery receipt keeps ${where} when a scroll event arrives before ResizeObserver`, async t => {
      const page = await openApp(t, { device, chatOn: true });
      const chat = await openCodex(page, { saved: true, reply: true });
      await chat.getByRole("textbox", { name: "Message" }).waitFor();
      await page.evaluate(items => { Object.assign(window.thread, { transcript: "uploads", items }); }, many(30));
      await setPageVisible(page, true);
      await chat.getByText("message 29").waitFor();
      await page.setViewportSize({ width: device.viewport.width, height: 480 });
      await page.evaluate(() => {
        window.reply = request => {
          if (request.method === "SendCodexReply") return new Promise(resolve => { window.accept = resolve; });
          if (request.method === "CodexMessages") return new Promise(resolve => { window.refresh = resolve; });
          return {};
        };
      });
      await page.getByRole("textbox", { name: "Message" }).fill("Recheck");
      await press(page, button(page, "Send"));
      await page.locator(".chat-sent .pending").waitFor();
      await afterResize(page);

      const scroll = page.locator("#chat .chat-scroll");
      const jump = page.getByRole("button", { name: "Scroll to latest" });
      if (reading) {
        await page.getByText("message 15", { exact: true }).evaluate(el => el.scrollIntoView({ block: "center" }));
        await jump.waitFor();
      }
      const top = await scroll.evaluate(el => el.scrollTop);
      // Chromium 134 delivered a queued scroll from Send after the receipt
      // appeared, before ResizeObserver measured the taller message list.
      await scroll.evaluate(el => {
        const height = el.clientHeight, content = el.scrollHeight;
        const observer = new MutationObserver(() => {
          if (!el.querySelector(".chat-receipt")) return;
          observer.disconnect();
          window.receipt = { sameHeight: height === el.clientHeight, growth: el.scrollHeight - content };
          el.dispatchEvent(new Event("scroll"));
        });
        observer.observe(el.querySelector(".chat-sent"), { childList: true });
        window.accept({ ok: true });
      });
      await page.getByText("Awaiting confirmation", { exact: true }).waitFor();
      await afterResize(page);
      const receipt = await page.evaluate(() => window.receipt);
      assert.ok(receipt.sameHeight && receipt.growth >= 40, JSON.stringify(receipt));
      async function checkPosition() {
        const [offset, gap] = await scroll.evaluate(el => [el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop]);
        if (reading) assert.ok(Math.abs(offset - top) < 2, `reading position moved from ${top} to ${offset}`);
        else assert.ok(Math.abs(gap) < 2, `the latest message is ${gap}px below the visible transcript`);
        assert.equal(await jump.isVisible(), reading);
      }
      await checkPosition();
      await page.evaluate(() => {
        window.thread.items.push({ id: "sent", role: "user", text: "Recheck" },
          { id: "answer", role: "assistant", text: "Both files checked." });
        window.refresh({ ...window.thread, reply_busy: true, waiting_for: "approval", reply_token: "" });
      });
      await page.getByText("Both files checked.").waitFor();
      await afterResize(page);
      await checkPosition();
    });
  }

  test(`${platform}: an incoming reply keeps the selected search result when the whole chat briefly fits`, async t => {
    const page = await openSavedChat(t, device);
    const scroll = page.locator("#chat .chat-scroll");
    const jump = button(page, "Scroll to latest");
    const small = { width: device.viewport.width, height: 335 };
    const top = () => scroll.evaluate(el => el.scrollTop);
    const fits = () => scroll.evaluate(el => el.scrollHeight === el.clientHeight);
    async function resize(size) {
      await page.setViewportSize(size);
      await afterResize(page);
    }
    async function find(text, action = "Go to message") {
      await press(page, button(page, "Find in chat"));
      await page.getByRole("searchbox").fill(text);
      await press(page, button(page, action));
      await afterResize(page);
    }
    // Two paragraphs each, so a short view has room to scroll on both sides of a middle message.
    const two = n => many(n).map(message => ({ ...message, text: `${message.text}\n\nSecond paragraph.` }));
    await push(page, { reset: true, transcript: "one", items: two(5) });
    await page.getByText("message 4", { exact: true }).waitFor();
    await resize(small);
    await find("message 0");
    assert.ok(await jump.isVisible() && await top() < 2);

    // The keyboard closes as a reply arrives. The reader hasn't sent
    // anything or asked to follow the latest message again.
    await resize(device.viewport);
    assert.ok(await fits(), "all messages fit before the reply");
    await push(page, { items: [item("answer", "text", { text: "Both files checked." })] });
    await page.getByText("Both files checked.").waitFor();
    await afterResize(page);
    assert.ok(await fits(), "all messages fit after the reply");
    assert.equal(await jump.isVisible(), false);
    await resize(small);
    assert.ok(await jump.isVisible() && await top() < 2, "the first match stays in view");

    // A result in the middle has a nonzero offset that the browser clamps
    // to zero while everything fits. Cancelling a preview keeps that offset.
    await find("message 2");
    const start = await top();
    assert.ok(start > 2 && await jump.isVisible());
    await resize(device.viewport);
    await find("message 4", "Cancel");
    await resize(small);
    assert.ok(Math.abs(await top() - start) < 2, "the middle match stays where the reader left it");

    // After a manual scroll, reconnect can move the same message to an earlier row.
    const middle = page.getByText("message 2", { exact: true });
    const position = () => middle.evaluate(el => el.getBoundingClientRect().top);
    await middle.evaluate(el => el.scrollIntoView({ block: "center" }));
    await afterResize(page);
    const before = await position();
    const replay = { reset: true, transcript: "one", items: two(6).slice(1) };
    await resize(device.viewport);
    await push(page, replay);
    await page.getByText("message 5", { exact: true }).waitFor();
    await resize(small);
    assert.ok(Math.abs(await position() - before) < 2, "replaying a shifted page keeps the middle match");

    // A choice made while every message fits also survives a replay.
    await resize(device.viewport);
    await find("message 1");
    assert.ok(await fits());
    await push(page, replay);
    await afterResize(page);
    await resize(small);
    assert.ok(await jump.isVisible() && await top() < 2, "the new selection replaces the previous one");
    await press(page, jump);
    await page.waitForFunction(() => {
      const el = document.querySelector("#chat .chat-scroll");
      return el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    });
    await jump.waitFor({ state: "hidden" });
  });

  test(`${platform}: sending from an earlier message keeps the reply above the keyboard`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    const scroll = chat.locator(".chat-scroll");
    const field = chat.getByRole("textbox", { name: "Message" });
    await field.waitFor();
    await page.evaluate(() => {
      Object.assign(window.thread, { transcript: "uploads", items: [
        { id: "1", role: "assistant", text: "Archive checksum." },
        { id: "2", role: "assistant", text: "The first file arrived." },
        { id: "3", role: "assistant", text: "The second file arrived." },
        { id: "4", role: "assistant", text: "Both files uploaded." },
        { id: "5", role: "assistant", text: "Both files checked." },
      ] });
      window.reply = request => {
        if (request.method === "CodexMessages") return window.thread;
        if (request.method !== "SendCodexReply") return {};
        window.thread.items.push({ id: "6", role: "user", text: request.args.prompt },
          { id: "7", role: "assistant", text: "I’ll compare the file sizes and checksums." });
        Object.assign(window.thread, { reply_token: "", reply_busy: true, waiting_for: "approval" });
        return { ok: true };
      };
    });
    await setPageVisible(page, true);
    await chat.getByText("Both files checked.").waitFor();
    const small = { width: device.viewport.width, height: 335 };
    await page.setViewportSize(small);
    await afterResize(page);
    await press(page, button(page, "Find in chat"));
    await chat.getByRole("searchbox").fill("checksum");
    await press(page, button(page, "Go to message"));
    await afterResize(page);
    assert.ok(await button(page, "Scroll to latest").isVisible(), "the earlier match is above the latest reply");

    // Hiding the keyboard lets the entire transcript fit. Sending from
    // here cannot fire a scroll event to announce the jump to the bottom.
    await page.setViewportSize(device.viewport);
    await afterResize(page);
    assert.ok(await scroll.evaluate(el => el.scrollHeight === el.clientHeight), "all messages fit before Send");
    await field.fill("Recheck");
    await press(page, button(page, "Send"));
    await chat.getByText("Waiting for approval").waitFor();
    await chat.getByText("I’ll compare the file sizes and checksums.").waitFor();
    await afterResize(page);
    await field.fill("Summarize");
    await page.setViewportSize(small);
    await afterResize(page);
    const gap = await scroll.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
    assert.ok(Math.abs(gap) < 2, `the newest reply is ${gap}px below the visible transcript`);
    assert.equal(await button(page, "Scroll to latest").isVisible(), false);
    assert.equal(await field.inputValue(), "Summarize");
    assert.equal((await sent(page, "SendCodexReply")).length, 1);
  });

  test(`${platform}: resizing wraps and unwraps a draft while keeping the transcript at the bottom`, async t => {
    const page = await openSavedChat(t, device);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await push(page, { reset: true, transcript: "one", items: many(60) });
    const field = page.getByRole("textbox", { name: "Message" });
    const draft = device.isMobile ? "Keep the preview private."
      : "Keep the preview private until I have checked every photo.";
    const row = await field.evaluate(el => el.form.offsetHeight);
    const pinned = () => page.locator("#chat .chat-scroll").evaluate(el =>
      el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop < 2);
    const waitForFit = async wrapped => {
      // Words that don't fit beside the buttons get a row of their own, where they can fit on one line again.
      await page.waitForFunction(({ row, wrapped }) => {
        const field = document.getElementById("chat-message");
        return field.scrollHeight <= field.clientHeight + 1 && field.form.hasAttribute("data-tall") === wrapped &&
          (wrapped ? field.form.offsetHeight > row : field.form.offsetHeight === row);
      }, { row, wrapped }, { timeout: 5000 });
      await afterResize(page);
    };
    await field.fill(draft);
    await waitForFit(false);
    assert.ok(await pinned());

    await page.setViewportSize({ width: device.isMobile ? 320 : 700, height: 640 });
    if (device.isMobile) {
      await resizeVisualViewport(page, 328);
      await page.locator("html.docked-keyboard").waitFor({ state: "attached" });
    }
    await waitForFit(true);
    assert.ok(await pinned(), "the last message stays in view when the draft wraps");

    await page.setViewportSize(device.viewport);
    if (device.isMobile) await resizeVisualViewport(page);
    await waitForFit(false);
    assert.ok(await pinned(), "the last message stays in view when the draft unwraps");
    assert.equal(await field.inputValue(), draft);
    assert.deepEqual(errors, []);
  });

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
    assert.equal(await button(page, "Load earlier messages").count(), 0);
    await press(page, button(page, "Search earlier"));
    await count("1 of 5");
    await expectVisible("Ship v2.0");
    await press(page, button(page, "Next match"));
    await press(page, button(page, "Next match"));
    await count("3 of 5");
    await expectVisible("ship v2.0");
    await input.fill("Wednesday");
    await count("No matches");
    assert.equal(await button(page, "Load earlier messages").count(), 0);
    assert.equal((await sent(page, "ConversationHistory")).length, 1);
    await press(page, button(page, "Search earlier"));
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
    assert.ok(await button(page, "New reply, scroll to latest").isVisible());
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
    assert.equal(await button(page, "Search earlier").count(), 0);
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

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: Find searches earlier pages only on request`, async t => {
    const page = await openSavedChat(t, device);
    if (device.isMobile) await page.setViewportSize({ width: 320, height: 680 });
    await push(page, { reset: true, transcript: "one", more: true, before: "p1", items: [
      ...many(35), item("current", "text", { text: "Review 東京" }),
    ] });
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("Keep this draft");
    await press(page, button(page, "Find in chat"));
    const bar = page.locator(".chat-find");
    const input = bar.getByRole("searchbox");
    const earlier = button(page, "Search earlier");
    await input.fill("Review 東京");
    await bar.getByText("1 of 1", { exact: true }).waitFor();
    assert.equal((await sent(page, "ConversationHistory")).length, 0);
    assert.ok(await button(page, "Go to message").isEnabled());
    await earlier.waitFor({ timeout: 2000 });
    if (device.isMobile) {
      assert.ok(await page.locator("#chat-find-open").isHidden());
      const start = await page.locator("#pane-changes").evaluate(el => {
        const s = getComputedStyle(el);
        return [s.borderTopLeftRadius, s.borderBottomLeftRadius, s.borderLeftWidth];
      });
      assert.deepEqual(start, ["24px", "24px", "1px"], "The first visible header action needs both left corners");
    }
    assert.equal(await button(page, "Load earlier messages").count(), 0, "Show one history action during Find");
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "ConversationHistory") return {};
        const cursor = Number(a.args.before.slice(1));
        if (window.failHistory) {
          window.failHistory = false;
          throw Error("Disconnected");
        }
        if (cursor === 1 || cursor === window.delayHistory) {
          return new Promise(resolve => { window.finishHistory = resolve; });
        }
        return { more: true, before: `p${cursor + 1}`, items: [{
          id: `old-${cursor}`, role: "assistant", kind: "text", text: cursor === 2 ? "Review **東京**" : `Page ${cursor}`,
        }] };
      };
    });
    await press(page, earlier);
    await page.waitForFunction(() => window.finishHistory);
    await push(page, { items: [item("live", "text", { text: "Review 東京 again" })] });
    await page.evaluate(() => {
      window.finishHistory({ more: true, before: "p2", items: [{ id: "old-1", role: "user", kind: "text", text: "First page" }] });
      window.finishHistory = null;
    });
    await bar.getByText("1 of 3", { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const match = CSS.highlights?.get("chat-current")?.values().next().value;
      return match?.startContainer.parentElement.closest("[data-chat-id]")?.dataset.chatId === "old-2"
        || document.querySelector(".chat-find-current")?.dataset.chatId === "old-2";
    });
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["p1", "p2"]);
    assert.equal(await page.locator('[data-chat-id="live"]').count(), 1);
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await input.evaluate(el => el === document.activeElement));
    if (device.isMobile) {
      await resizeVisualViewport(page, 332);
      await page.locator("html.docked-keyboard").waitFor({ state: "attached" });
      assert.ok(await page.locator(".chat-scroll").evaluate(el => el.clientHeight > 110));
      assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await resizeVisualViewport(page);
      await page.locator("html.docked-keyboard").waitFor({ state: "detached" });
    }

    // A changed query discards the outstanding result, and the next click
    // can try the same cursor with a fresh three-page budget.
    await input.fill("missing");
    await page.evaluate(() => { window.delayHistory = 3; });
    await press(page, earlier);
    await page.waitForFunction(() => window.finishHistory);
    await input.fill("different");
    await page.evaluate(() => {
      window.delayHistory = null;
      window.finishHistory({ more: true, before: "p4", items: [{ id: "stale", role: "user", kind: "text", text: "different" }] });
      window.finishHistory = null;
    });
    await earlier.waitFor();
    assert.equal(await page.locator('[data-chat-id="stale"]').count(), 0);
    await press(page, earlier);
    await bar.getByText("No matches in 3 earlier pages", { exact: true }).waitFor();
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["p1", "p2", "p3", "p3", "p4", "p5"]);
    assert.ok(await earlier.isEnabled());

    await input.fill("Review 東京");
    await page.evaluate(() => { window.failHistory = true; });
    await press(page, earlier);
    await bar.getByText("Couldn’t load earlier messages", { exact: true }).waitFor({ timeout: 2500 });
    assert.equal(await page.getByText(/Couldn’t load earlier messages/).count(), 1);
    assert.ok(await button(page, "Go to message").isEnabled());
    await page.evaluate(() => { window.delayHistory = 6; });
    await press(page, earlier);
    await page.waitForFunction(() => window.finishHistory);
    await press(page, button(page, "Cancel"));
    await page.evaluate(() => {
      window.finishHistory({ more: false, items: [{ id: "closed", role: "user", kind: "text", text: "Different" }] });
      window.finishHistory = null;
    });
    await afterResize(page);
    assert.equal(await page.locator('[data-chat-id="closed"]').count(), 0);
    assert.equal(await draft.inputValue(), "Keep this draft");

    await press(page, button(page, "Find in chat"));
    await input.fill("different");
    await press(page, earlier);
    await page.waitForFunction(() => window.finishHistory);
    await push(page, { reset: true, transcript: "two", items: [item("new", "text", { text: "New conversation" })] });
    await page.evaluate(() => window.finishHistory({ more: false, items: [{ id: "other", role: "user", kind: "text", text: "Different" }] }));
    await bar.waitFor({ state: "hidden" });
    assert.equal(await page.locator('[data-chat-id="other"]').count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

for (const [platform, device] of [...desktops, ...phones]) for (const highlights of [true, false]) {
  test(`${platform}: Find reaches far into code and a table, then puts them back${highlights ? "" : ", without custom highlights"}`, async t => {
    const page = await openSavedChat(t, device);
    // Phones wrap code until the reader turns it off.
    const code = Array.from({ length: 60 }, (_, i) => i === 49 ? "start(" + "'padding', ".repeat(40) + "needle)" : `list(${i})[0]`).join("\n");
    const row = Array.from({ length: 14 }, (_, i) => i === 13 ? "last cell" : "some words here");
    const table = [row.map((_, i) => `Heading ${i}`), row.map(() => "---"), row].map(r => `| ${r.join(" | ")} |`).join("\n");
    await push(page, { reset: true, items: [item("code", "text", { text: "```\n" + code + "\n```\n\n" + table })] });
    if (!highlights) await page.evaluate(() => Object.defineProperty(CSS, "highlights", { value: undefined }));
    if (device.isMobile) await press(page, button(page, "Wrap lines"));
    const block = page.locator(".chat-code pre"), cells = page.locator(".chat-table");
    await block.evaluate(el => { el.scrollLeft = 120; });
    const height = () => page.locator(".chat-code").evaluate(el => el.offsetHeight);
    const folded = await height();
    // Clear of the fades at the edges, and inside the chat.
    const inside = (selector, text) => page.waitForFunction(([selector, text]) => {
      const walk = document.createTreeWalker(document.querySelector(selector), NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const at = walk.currentNode.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(walk.currentNode, at);
        range.setEnd(walk.currentNode, at + text.length);
        const match = range.getBoundingClientRect(), box = document.querySelector(selector).getBoundingClientRect(), chat = document.querySelector(".chat-scroll").getBoundingClientRect();
        return match.left >= box.left + 16 && match.right <= box.right - 16 && match.top >= chat.top && match.bottom <= chat.bottom;
      }
    }, [selector, text], { timeout: 3000 });
    await press(page, button(page, "Find in chat"));
    const input = page.getByRole("searchbox", { name: "Find in chat" });
    await input.fill("needle");
    await inside(".chat-code pre", "needle");
    if (!highlights) assert.equal(await page.locator(".chat-find-current").count(), 1);
    await input.fill("last cell");
    await inside(".chat-table", "last cell");
    await input.press("Escape");
    assert.deepEqual(await Promise.all([block, cells].map(b => b.evaluate(el => el.scrollLeft))), [120, 0]);
    assert.equal(await height(), folded, "folded again");
    assert.equal(await page.locator(".chat-find-match, .chat-find-current").count(), 0);
    assert.equal((await block.textContent()).trim(), code);

    // Going to the match keeps the block open.
    await press(page, button(page, "Find in chat"));
    await input.fill("needle");
    await inside(".chat-code pre", "needle");
    await press(page, button(page, "Go to message"));
    await button(page, "Show less").waitFor();
    await inside(".chat-code pre", "needle");
  });
}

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

  test(`${platform}: First new reply takes precedence over a previous Find selection`, async t => {
    const page = await openSavedChat(t, device);
    const start = { reset: true, transcript: "one", items: many(3) };
    await push(page, start);
    await afterResize(page);
    await returnToChat(page, { ...start, items: [...start.items, item("first", "text", { text: "The retries passed." })] });
    const scroll = page.locator("#chat .chat-scroll");
    const small = { width: device.viewport.width, height: 335 };
    await page.setViewportSize(small);
    await afterResize(page);
    await press(page, button(page, "Find in chat"));
    await page.getByRole("searchbox").fill("message 0");
    await press(page, button(page, "Go to message"));
    await afterResize(page);
    const before = await scroll.evaluate(el => el.scrollTop);
    assert.ok(before < 2, `the first search result starts at ${before}px`);

    await page.setViewportSize(device.viewport);
    await afterResize(page);
    assert.ok(await scroll.evaluate(el => el.scrollHeight === el.clientHeight), "all messages fit");
    await press(page, page.getByText("Since you left", { exact: true }));
    await press(page, button(page, "First new reply"));
    await page.setViewportSize(small);
    await afterResize(page);

    const offset = await scroll.evaluate(el => el.scrollTop);
    const view = await box(page, ".chat-scroll");
    const reply = await box(page, '[data-chat-id="first"]');
    assert.ok(offset > before + 2 && reply.top >= view.top - 1 && reply.bottom <= view.bottom + 1,
      `the first new reply must stay visible instead of returning to the search result (${before}px to ${offset}px)`);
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

const readingOffset = message => message.evaluate(el =>
  el.getBoundingClientRect().top - el.closest(".chat-scroll").getBoundingClientRect().top);

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: Codex without a transcript key keeps focus only within the same page`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    await chat.getByRole("textbox", { name: "Message" }).waitFor();
    const update = async (items, more = false) => {
      await page.evaluate(({ items, more }) => Object.assign(window.thread, { items, more }), { items, more });
      await setPageVisible(page, true);
      await chat.getByText(items.at(-1).text, { exact: true }).waitFor();
      await afterResize(page);
    };
    await update(many(25));
    await press(page, button(page, "Find in chat"));
    await chat.getByRole("searchbox").fill("message 10");
    await press(page, button(page, "Go to message"));
    const focused = () => page.evaluate(() => document.activeElement.dataset.chatId);
    assert.equal(await focused(), "a:10");
    await update(many(26));
    assert.equal(await focused(), "a:10", "the same page can append without replacing the focused message");

    // The next page can have identical text and offsets in a different file.
    await update(many(27).slice(1), true);
    assert.equal(await chat.getByText("message 0", { exact: true }).count(), 0);
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), 26);
  });

  test(`${platform}: Chat keeps a search result while answering a question on a moving page`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    const draft = chat.getByRole("textbox", { name: "Message" });
    const send = button(page, "Send");
    await draft.waitFor();
    const update = async (start, fields = {}) => {
      const items = many(start + 100).slice(start);
      await page.evaluate(({ start, items, fields }) => Object.assign(window.thread, {
        items, more: true, before: `cursor-${start}`, transcript: "same-rollout", ...fields,
      }), { start, items, fields });
      await setPageVisible(page, true);
      await chat.getByText(`message ${start + 99}`, { exact: true }).waitFor();
      await afterResize(page);
    };
    await update(100, { reply_busy: false });
    await draft.fill("Keep this draft");
    await press(page, button(page, "Find in chat"));
    await chat.getByRole("searchbox").fill("message 100");
    await press(page, button(page, "Go to message"));
    await afterResize(page);
    const chosen = chat.getByText("message 100", { exact: true });
    const later = chat.getByText("message 102", { exact: true });
    const before = await readingOffset(chosen);
    assert.ok(await later.evaluate(el => {
      const rect = el.getBoundingClientRect(), scroll = el.closest(".chat-scroll").getBoundingClientRect();
      return rect.top >= scroll.top && rect.bottom <= scroll.bottom;
    }), "a surviving reply is also in view");

    async function checkReadingPosition(step) {
      await afterResize(page);
      assert.equal(await draft.inputValue(), "Keep this draft", step);
      assert.equal(await chosen.count(), 1, step);
      const offset = await readingOffset(chosen);
      assert.ok(Math.abs(offset - before) < 2, `${step}: the reading offset moved from ${before}px to ${offset}px`);
    }
    await page.evaluate(() => {
      const reply = window.reply;
      window.reply = action => {
        if (action.method === "OpenChatQuestion") return {
          header: "Photos", question: "Which album?",
          options: [{ label: "Trips", token: "album-trips" }, { label: "Family", token: "album-family" }],
        };
        if (action.method === "AnswerChatQuestion") {
          delete window.thread.actions.question;
          window.thread.waiting_for = "approval";
          return { resolved: true };
        }
        return reply(action);
      };
    });
    const answer = button(page, "Answer here");
    const choices = chat.getByRole("group", { name: "Which album?" });
    const trips = choices.getByRole("button", { name: "Trips" });
    await update(101, {
      reply_busy: true, waiting_for: "input", reply_token: "",
      actions: { question: { token: "question-album" }, stop: { token: "turn-stop" } },
    });
    await checkReadingPosition("after the selected reply leaves the page");
    await press(page, answer);
    await trips.waitFor();
    await checkReadingPosition("after opening the question");
    await update(102);
    assert.ok(await trips.isVisible());
    await checkReadingPosition("after the page shifts with the question open");
    await press(page, chat.getByRole("button", { name: "Back", exact: true }));
    await choices.waitFor({ state: "hidden" });
    await checkReadingPosition("after Back");
    assert.deepEqual(await sent(page, "AnswerChatQuestion"), []);

    await press(page, answer);
    await trips.waitFor();
    await checkReadingPosition("after reopening the question");
    await press(page, trips);
    await chat.getByText("Waiting for approval", { exact: true }).waitFor();
    await checkReadingPosition("after answering the question");
    assert.ok(await choices.isHidden());
    assert.equal(await answer.count(), 0);
    assert.ok(await send.isDisabled());

    await update(103, { reply_busy: false, waiting_for: null, reply_token: "ready" });
    assert.equal(await chat.getByText("Waiting for approval", { exact: true }).count(), 0);
    assert.ok(await send.isEnabled());
    await checkReadingPosition("after the approval wait ends");
    const jump = page.getByRole("button", { name: "Scroll to latest" });
    await press(page, jump);
    await jump.waitFor({ state: "hidden" });
    await update(103, { reply_busy: true, waiting_for: "input", reply_token: "" });
    await chat.getByText("Waiting for input", { exact: true }).waitFor();
    await afterResize(page);
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), 103, "a page that moves on takes nothing off the screen");
    const question = { id: "7", thread: "pin", token: "question-album" };
    assert.deepEqual((await sent(page, "OpenChatQuestion")).map(a => a.args), [question, question]);
    assert.deepEqual((await sent(page, "AnswerChatQuestion")).map(a => a.args), [
      { id: "7", thread: "pin", token: "album-trips" },
    ]);
    for (const method of ["ConversationHistory", "SendCodexReply", "StopChatTurn", "Interrupt", "SendKeys", "SendText", "Capture"]) {
      assert.deepEqual(await sent(page, method), [], method);
    }
    assert.ok(!(await calls(page)).some(call => ["attach", "detach", "write"].includes(call)));
  });

  test(`${platform}: an expired Codex history cursor refreshes only the open conversation`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    const chat = await openCodex(page, { saved: true, reply: true, choices: [{ thread: "saved", title: "Saved review" }] });
    await page.evaluate(items => {
      Object.assign(window.thread, { items, transcript: "rollout", more: true, before: "expired" });
      const reply = window.reply;
      window.reply = a => {
        if (a.method !== "ConversationHistory") return reply(a);
        if (a.args.before === "expired") {
          window.thread.before = "fresh";
          throw "invalid conversation cursor";
        }
        return { reset: false, more: false, items: [{ id: "old", role: "assistant", text: "From this chat" }] };
      };
    }, many(26));
    await press(page, button(page, "Saved review"));
    const load = button(page, "Load earlier messages");
    await press(page, load);
    await page.waitForFunction(() => window.actions.filter(a => a.method === "CodexMessages").length >= 3, null, { timeout: 2500 });
    await afterResize(page);
    await press(page, load);
    await chat.getByText("From this chat", { exact: true }).waitFor({ timeout: 2500 });
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["expired", "fresh"]);
    assert.deepEqual((await sent(page, "CodexMessages")).slice(1).map(a => a.args.choice), ["saved", "saved"]);
    assert.equal(await chat.getByRole("textbox", { name: "Message" }).count(), 0);
  });

  test(`${platform}: Codex keeps earlier messages and Find across rolling snapshots`, async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    await chat.getByText(/Only the failed file/).waitFor();
    const draft = chat.getByRole("textbox", { name: "Message" });
    await draft.fill("Keep the draft");
    const messages = number => Array.from({ length: 100 }, (_, i) => ({
      id: String(number + i), role: "assistant", text: `Recent reply ${number + i}`,
    }));
    await page.evaluate(items => {
      Object.assign(window.thread, { items, more: true, before: "cursor-100", transcript: "source-one" });
      window.reply = a => {
        if (a.method === "CodexMessages") return window.thread;
        if (a.method !== "ConversationHistory") return {};
        if (a.args.before === "cursor-100") return { reset: false, more: true, before: "cursor-90", items: [
          { id: "90", role: "assistant", kind: "text", text: "Read this earlier reply." },
          { id: "91", role: "tool", kind: "tool_result", text: "Unexpected tool result" },
          { id: "92", role: "assistant", kind: "tool_call", tool: "ExitPlanMode", tool_id: "p", text: JSON.stringify({ plan: "Unexpected approval" }) },
          { id: "93", role: "user", kind: "tool_result", tool_id: "p", text: "Unexpected tool result" },
        ] };
        return new Promise(resolve => { window.resolveHistory = resolve; });
      };
    }, messages(100));
    await setPageVisible(page, true);
    await chat.getByText("Recent reply 199", { exact: true }).waitFor();
    const load = button(page, "Load earlier messages");
    assert.equal(await load.count(), 1);
    // The newest window rolls on. What is on screen stays, and so does the place where history starts.
    await page.evaluate(items => Object.assign(window.thread, { items, before: "cursor-105" }), messages(105));
    await setPageVisible(page, true);
    await chat.getByText("Recent reply 204", { exact: true }).waitFor();
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), 105);
    const scroll = chat.locator(".chat-scroll");
    await afterResize(page);
    await scroll.evaluate(el => el.scrollTop = 0);
    const boundary = chat.getByText("Recent reply 100", { exact: true });
    const top = async () => (await boundary.boundingBox()).y;
    const beforeLoad = await top();
    await press(page, load);
    await chat.getByText("Read this earlier reply.").waitFor();
    assert.ok(Math.abs(await top() - beforeLoad) < 2);
    assert.doesNotMatch(await chat.innerText(), /Unexpected approval|Unexpected tool result/);
    const beforeFind = await top();
    await press(page, button(page, "Find in chat"));
    const find = chat.getByRole("searchbox", { name: "Find in chat" });
    await find.fill("archive keyword");
    assert.equal((await sent(page, "ConversationHistory")).length, 1);
    await press(page, button(page, "Search earlier"));
    await page.waitForFunction(() => !!window.resolveHistory);
    await page.evaluate(items => Object.assign(window.thread, { items, before: "cursor-110" }), messages(110));
    await setPageVisible(page, true);
    await chat.getByText("Recent reply 209", { exact: true }).waitFor();
    await page.evaluate(() => window.resolveHistory({ reset: false, more: true, before: "cursor-80", items: [
      { id: "80", role: "user", kind: "text", text: "The archive keyword is here." },
    ] }));
    const search = chat.getByRole("search");
    await search.getByText("1 of 1").waitFor();
    assert.equal(await find.inputValue(), "archive keyword");
    assert.ok(await search.getByText("Loaded messages only").isVisible());
    await press(page, button(page, "Cancel"));
    assert.ok(Math.abs(await top() - beforeFind) < 2);
    assert.equal(await draft.inputValue(), "Keep the draft");
    assert.deepEqual(await chat.locator(".chat-list > [data-chat-id]").evaluateAll(rows => rows.map(row => row.dataset.chatId)),
      ["80", "90", ...Array.from({ length: 110 }, (_, i) => String(100 + i))]);
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args), [
      { id: "7", before: "cursor-100", work: true }, { id: "7", before: "cursor-90", work: true },
    ]);
    await page.evaluate(() => { window.resolveHistory = null; });
    await press(page, load);
    await page.waitForFunction(() => !!window.resolveHistory);
    // The new rollout can reuse message offsets and text from the old one.
    await page.evaluate(items => Object.assign(window.thread,
      { items, before: "replacement-115", transcript: "source-two" }), messages(115));
    await setPageVisible(page, true);
    await chat.getByText("Recent reply 214", { exact: true }).waitFor();
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), 100);
    assert.equal(await chat.getByText("Read this earlier reply.").count(), 0);
    assert.equal(await draft.inputValue(), "Keep the draft");
    await page.evaluate(() => window.resolveHistory({ reset: false, more: false, items: [
      { id: "70", role: "assistant", text: "A reply from the previous rollout" },
    ] }));
    await afterResize(page);
    assert.equal(await chat.getByText("A reply from the previous rollout").count(), 0);
    await page.evaluate(() => { window.resolveHistory = null; });
    await press(page, load);
    await page.waitForFunction(() => !!window.resolveHistory);
    assert.equal((await sent(page, "ConversationHistory")).at(-1).args.before, "replacement-115");
    await page.evaluate(() => window.resolveHistory({ reset: false, more: false, items: [
      { id: "114", role: "assistant", text: "The earlier reply for this rollout" },
    ] }));
    await chat.getByText("The earlier reply for this rollout").waitFor();
    await page.evaluate(items => {
      Object.assign(window.thread, { items, before: undefined });
      delete window.thread.transcript;
    }, messages(120));
    await setPageVisible(page, true);
    await chat.getByText("Recent reply 219", { exact: true }).waitFor();
    assert.equal(await chat.getByText("The earlier reply for this rollout").count(), 0);
    assert.equal(await load.count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(`${platform}: Codex history stays read-only and reports incomplete search scope`, async t => {
    const page = await openApp(t, { device, chatOn: true, csp: true });
    const chat = await openCodex(page, { saved: true, reply: true, choices: [{ thread: "saved", title: "Saved review" }] });
    const choice = button(page, "Saved review");
    await choice.waitFor();
    await page.evaluate(() => { window.thread.more = true; });
    await press(page, choice);
    await chat.getByText(/Only the failed file/).waitFor();
    const find = button(page, "Find in chat");
    const search = chat.getByRole("search");
    const input = chat.getByRole("searchbox", { name: "Find in chat" });
    await press(page, find);
    await input.fill("missing match");
    assert.ok(await search.getByText("Recent messages only").isVisible());
    assert.equal(await button(page, "Search earlier").count(), 0);
    assert.deepEqual(await sent(page, "ConversationHistory"), []);
    await press(page, button(page, "Cancel"));
    await page.evaluate(() => {
      Object.assign(window.thread, { thread: "saved", before: "paged-saved", transcript: "saved-source" });
      window.reply = a => {
        if (a.method === "CodexMessages") return a.args.choice ? window.thread : {
          choices: [{ thread: "saved", title: "Saved review" }],
        };
        if (a.method === "ConversationHistory") return { reset: false, more: true, reply_token: "ignored", items: [
          { id: "0", role: "assistant", kind: "text", text: "An older reply." },
        ] };
        return {};
      };
    });
    await press(page, button(page, "Refresh messages"));
    const load = button(page, "Load earlier messages");
    await load.waitFor();
    await press(page, find);
    await input.fill("missing match");
    assert.ok(await search.getByText("Loaded messages only").isVisible());
    await press(page, button(page, "Search earlier"));
    await chat.getByText("An older reply.").waitFor();
    await search.getByText("No matches in 1 earlier page").waitFor();
    assert.ok(await search.getByText("Loaded messages only").isVisible());
    assert.equal(await button(page, "Search earlier").count(), 0);
    await input.fill("older reply");
    await search.getByText("1 of 1").waitFor();
    await press(page, button(page, "Cancel"));
    assert.equal(await load.count(), 0);
    assert.equal(await chat.getByRole("textbox", { name: "Message" }).count(), 0);
    assert.equal(await button(page, "Quote in your message").count(), 0);
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args), [{ id: "7", before: "paged-saved", work: true }]);
    await page.evaluate(() => {
      window.thread.before = "pending-saved";
      const reply = window.reply;
      window.reply = a => a.method === "ConversationHistory"
        ? new Promise(resolve => { window.resolveHistory = resolve; }) : reply(a);
    });
    await press(page, button(page, "Refresh messages"));
    // A core restart can replace the cursor without changing any recent item.
    await load.waitFor({ timeout: 2000 });
    assert.equal(await chat.getByText("An older reply.").count(), 0);
    await press(page, load);
    await page.waitForFunction(() => !!window.resolveHistory);
    assert.equal((await sent(page, "ConversationHistory")).at(-1).args.before, "pending-saved");
    await page.evaluate(() => { delete window.thread.before; });
    await press(page, button(page, "Refresh messages"));
    await chat.locator(".chat-history button").waitFor({ state: "detached", timeout: 2000 });
    await page.evaluate(() => window.resolveHistory({ reset: false, more: false, items: [
      { id: "stale", role: "assistant", text: "Page from the invalidated cursor" },
    ] }));
    await afterResize(page);
    assert.equal(await chat.getByText("Page from the invalidated cursor").count(), 0);
    await page.evaluate(() => {
      window.thread.before = "pinned-saved";
      window.resolveHistory = null;
    });
    await press(page, button(page, "Refresh messages"));
    await press(page, load);
    await page.waitForFunction(() => !!window.resolveHistory);
    await press(page, button(page, "Choose another conversation"));
    await choice.waitFor();
    await page.evaluate(() => window.resolveHistory({ reset: false, more: false, items: [
      { id: "stale", role: "assistant", text: "Page from the closed conversation" },
    ] }));
    await press(page, choice);
    await chat.getByText(/Only the failed file/).waitFor();
    assert.doesNotMatch(await chat.innerText(), /Page from the closed conversation|An older reply/);
    assert.deepEqual(await sent(page, "SendCodexReply"), []);
    assert.ok(!(await calls(page)).some(c => ["attach", "detach", "conversation", "write"].includes(c)));
  });
}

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

async function reconnect(page, frame) {
  await page.evaluate(() => {
    window.oldChat = window.chat;
    window.endChat("connection lost");
  });
  await press(page, button(page, "Retry"));
  await page.waitForFunction(() => window.chat.frames !== window.oldChat.frames);
  await push(page, frame);
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a live Claude chat keeps the first message when it grows past one page`, async t => {
    const page = await openSavedChat(t, device);
    const chat = page.locator("#chat");
    const items = many(306);
    const opening = { reset: true, transcript: "growing", more: false, items: items.slice(0, 295) };
    await push(page, opening);
    const first = chat.getByText("message 0", { exact: true });
    await first.waitFor();
    await afterResize(page);
    await chat.locator(".chat-scroll").evaluate(el => el.scrollTop = 0);
    await button(page, "Scroll to latest").waitFor();
    const before = await readingOffset(first);
    await push(page, { items: items.slice(295, 305) });
    await chat.getByText("message 304", { exact: true }).waitFor();

    const pageTwo = { ...opening, more: true, before: "cursor-6", items: items.slice(6) };
    await reconnect(page, pageTwo);
    await chat.getByText("message 305", { exact: true }).waitFor();
    await afterResize(page);
    assert.equal(await first.count(), 1, "the reader can still see the start of the conversation");
    assert.ok(Math.abs(await readingOffset(first) - before) < 2);
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), items.length);
    assert.equal(await button(page, "Load earlier messages").count(), 0);

    // Reused IDs alone do not prove the two pages contain the same messages.
    pageTwo.items[100].text = "Revised message";
    await reconnect(page, pageTwo);
    await chat.getByText("Revised message", { exact: true }).waitFor();
    assert.equal(await first.count(), 0);
    assert.equal(await chat.locator(".chat-list > .chat-msg").count(), 300);
    assert.deepEqual(await sent(page, "ConversationHistory"), []);
  });

  test(`${platform}: an expired Claude history cursor refreshes the page and keeps the draft`, async t => {
    const page = await openSavedChat(t, device);
    const chat = page.locator("#chat");
    const draft = chat.getByRole("textbox", { name: "Message" });
    const load = button(page, "Load earlier messages");
    const opening = { reset: true, transcript: "same", more: true, before: "expired", items: many(60) };
    const latest = { ...opening, before: "fresh", items: many(62).slice(2) };
    await push(page, opening);
    await page.evaluate(() => {
      window.reply = a => a.method === "ConversationHistory" ? new Promise(resolve => { window.older = resolve; }) : {};
    });
    await draft.fill("Keep this draft");
    await afterResize(page);
    await chat.locator(".chat-scroll").evaluate(el => el.scrollTop = 0);
    await button(page, "Scroll to latest").waitFor();
    await press(page, load);
    await page.waitForFunction(() => window.older);
    await reconnect(page, latest);
    await chat.getByText("message 61", { exact: true }).waitFor();
    await page.evaluate(() => {
      window.older({ reset: false, more: false, items: [{ id: "late", role: "assistant", kind: "text", text: "Stale" }] });
      window.oldChat = window.chat;
      window.reply = a => {
        if (a.method !== "ConversationHistory") return {};
        if (a.args.before === "expired") throw "conversation changed, reopen chat to load earlier messages";
        return { reset: false, more: false, items: [{ id: "earlier", role: "assistant", kind: "text", text: "Recovered" }] };
      };
    });
    await afterResize(page);
    assert.equal(await chat.getByText("Stale", { exact: true }).count(), 0);
    assert.ok(await load.isEnabled());
    await press(page, load);
    await page.waitForFunction(() => window.chat.frames !== window.oldChat.frames, null, { timeout: 2500 });
    await push(page, latest);
    await page.evaluate(() => window.oldChat.frames.onmessage({ reset: true, items: [] }));
    await afterResize(page);
    await press(page, load);
    await chat.getByText("Recovered", { exact: true }).waitFor({ timeout: 2500 });
    assert.equal(await draft.inputValue(), "Keep this draft");
    assert.equal(await chat.getByText("message 0", { exact: true }).count(), 0);
    assert.equal(await chat.getByText("message 61", { exact: true }).count(), 1);
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["expired", "expired", "fresh"]);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });

  test(`${platform}: a Claude reconnect keeps the selected reply from earlier history`, async t => {
    const page = await openSavedChat(t, device);
    const chat = page.locator("#chat");
    const draft = chat.getByRole("textbox", { name: "Message" });
    const earlier = many(40).map(item => ({ ...item, id: `old-${item.id}`, text: `Earlier ${item.text}` }));
    await page.evaluate(items => {
      window.reply = a => a.method === "ConversationHistory" ? { reset: false, more: false, items } : {};
    }, earlier);
    const opening = { reset: true, transcript: "same-file", more: true, before: "cursor-40", items: many(60) };
    await push(page, opening);
    await draft.fill("Keep this draft");
    await press(page, button(page, "Find in chat"));
    await chat.getByRole("searchbox").fill("Earlier message 15");
    await press(page, button(page, "Search earlier"));
    await chat.getByText("1 of 1", { exact: true }).waitFor();
    await press(page, button(page, "Go to message"));
    await afterResize(page);
    const chosen = chat.getByText("Earlier message 15", { exact: true });
    const before = await readingOffset(chosen);

    const replay = { ...opening, before: "cursor-42", items: many(62).slice(2) };
    await reconnect(page, replay);
    const newest = chat.getByText("message 61", { exact: true });
    await newest.waitFor();
    await afterResize(page);
    assert.equal(await chosen.count(), 1, "the selected reply remains after replaying the recent window");
    assert.ok(Math.abs(await readingOffset(chosen) - before) < 2, "the selected reply stays at its reading position");
    assert.equal(await newest.count(), 1);
    assert.equal(await draft.inputValue(), "Keep this draft");
    assert.deepEqual((await sent(page, "ConversationHistory")).map(a => a.args.before), ["cursor-40"]);

    // A shrink on the open stream is a reset, even for the same transcript.
    await push(page, { ...replay, items: replay.items.slice(0, -1) });
    await newest.waitFor({ state: "detached" });
    assert.equal(await chosen.count(), 0);
    assert.ok(!(await calls(page)).includes("attach"));
  });

  test(`${platform}: a chat reconnect keeps the message being read in place`, async t => {
    const page = await openSavedChat(t, device);
    const scroll = page.locator("#chat .chat-scroll");
    const message = page.locator("#chat").getByText("message 20", { exact: true });
    const top = () => message.evaluate(el => el.getBoundingClientRect().top);
    const latest = button(page, "Scroll to latest");
    await push(page, { reset: true, transcript: "original", more: true, items: many(60) });
    await message.waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await message.evaluate(el => el.scrollIntoView({ block: "start" }));
    await latest.waitFor();
    const before = await top();

    // Reconnecting replays a moving window. Even when older messages have fallen
    // out of it, a message still in the window should stay under the reader's eye.
    await push(page, { reset: true, transcript: "original", more: true, items: many(65).slice(5) });
    await page.locator("#chat").getByText("message 64", { exact: true }).waitFor();
    assert.ok(Math.abs(await top() - before) < 2, "the same message stays put");
    assert.equal(await latest.isVisible(), true);

    // A fork can reuse all the same IDs. Open a new transcript at the latest reply.
    await push(page, { reset: true, transcript: "fork", more: false, items: many(40) });
    await afterResize(page);
    assert.equal(await latest.isVisible(), false);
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
