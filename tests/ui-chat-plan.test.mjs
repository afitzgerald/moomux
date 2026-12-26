import assert from "node:assert/strict";
import { test } from "node:test";
import { desktops, phones, press, button, push, openChat, openSavedChat, openApp, openCodex, item, setPageVisible, resizeVisualViewport, afterResize, screenAsk, atRest } from "./ui-chat-fixtures.mjs";

const user = (id, text) => ({ ...item(id, "text", { text }), role: "user" });
const says = (id, text) => item(id, "text", { text });
const list = marks => marks.map(([mark, text]) => `- ${mark} ${text}`).join("\n");
const steps = ["Find the bug", "Fix the upload", "Test a resume", "Update the docs", "Run the suite"];
// The first `at` steps are done, and the next one is going on.
const upTo = (at, texts = steps) => list(texts.map((text, i) => [i < at ? "✓" : i === at ? "●" : "○", text]));
const todos = (id, input, tool = "TodoWrite") => item(id, "tool_call", { tool, tool_id: id, text: typeof input === "string" ? input : JSON.stringify(input) });
const plan = page => page.getByRole("region", { name: "Plan", exact: true });
const line = page => plan(page).locator("button[aria-expanded]");
const named = (page, name) => plan(page).getByRole("button", { name, exact: true });
const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
let transcripts = 0;
const start = (page, items, fields) => push(page, { reset: true, more: false, transcript: `t${++transcripts}`, items: [user("u0", "Go"), ...items], ...fields });
const none = async (page, why) => { await settle(page); assert.equal(await plan(page).count(), 0, why); };
const atEnd = page => page.locator("#chat .chat-scroll").evaluate(area => Math.abs(area.scrollHeight - area.scrollTop - area.clientHeight) < 2);

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: the plan an agent writes shows over the message box, and the newest one counts`, async t => {
    const page = await openSavedChat(t, device);
    await start(page, [says("a0", `Here is the plan.\n\n${upTo(1)}`)]);
    await named(page, "Plan, 1 of 5 done, now: Fix the upload").waitFor();
    await push(page, { items: [says("a1", "Still at it."), says("a2", "1. [x] Find the bug\n2. [X] Fix the upload\n3. [ ] Test a **big** `resume`\n4. ❌ Update the docs")] });
    await named(page, "Plan, 2 of 4 done, next: Test a big resume").waitFor();
    await press(page, line(page));
    const rows = plan(page).getByRole("list").getByRole("listitem");
    assert.deepEqual(await rows.evaluateAll(all => all.map(li => [li.querySelector("[role=img]").ariaLabel, li.innerText.trim()])),
      [["Done", "Find the bug"], ["Done", "Fix the upload"], ["To do", "Test a big resume"], ["Failed", "Update the docs"]]);

    // It says what was done so far, not that the plan is over.
    await push(page, { items: [says("a3", list([["✓", "Found the bug"], ["✓", "Fixed the upload"], ["✓", "Cleaned up"]]))] });
    await settle(page);
    assert.match(await line(page).getAttribute("aria-label"), /^Plan, 2 of 4 done/);
    // This one has what was still open, in other words.
    await push(page, { items: [says("a4", list([["✅", "Found the bug"], ["✅", "Fixed the upload"], ["✅", "Tested a big resume in both engines"]]))] });
    await named(page, "Plan, all done").waitFor();
    // A step that failed is what a plan with nothing left to do ended on.
    await push(page, { items: [says("a5", upTo(4)), says("a6", list([...steps.slice(0, 4).map(text => ["✓", text]), ["✗", steps[4]]]))] });
    await named(page, "Plan, 4 of 5 done, failed: Run the suite").waitFor();
    // Your next message ends it.
    await push(page, { items: [user("u1", "Thanks")] });
    await plan(page).waitFor({ state: "detached" });
  });

  test(`${platform}: a list that is not a plan shows none`, async t => {
    const page = await openSavedChat(t, device);
    const report = list([["✓", "Mac"], ["✓", "Windows"], ["✓", "Ubuntu"]]);
    for (const [why, text, fields] of [
      ["ticks alone are a report", report],
      ["so are ticks and crosses", list([["✅", "Mac"], ["✅", "Windows"], ["❌", "Ubuntu"]])],
      ["code", "```\n" + upTo(1) + "\n```"],
      ["indented code", "Like this:\n\n" + upTo(1).replace(/^/gm, "    ")],
      ["a quote", upTo(1).replace(/^/gm, "> ")],
      ["a list in a list", "- Uploads\n" + upTo(1).replace(/^/gm, "  ")],
      ["two steps", upTo(1, steps.slice(0, 2))],
      ["a bullet without a state", `${upTo(1)}\n- Anything else?`],
      ["plain bullets", steps.map(text => `- ${text}`).join("\n")],
      ["a list that the core cut short", upTo(1), { cut: true }],
    ]) {
      await start(page, [{ ...says("a0", text), ...fields }]);
      await page.locator("#chat .chat-msg.assistant").waitFor();
      await none(page, why);
    }
    // The report after a plan in one message is not the plan either.
    await start(page, [says("a0", `${upTo(1)}\n\nTested on:\n\n${report}`)]);
    await named(page, "Plan, 1 of 5 done, now: Fix the upload").waitFor();
  });

  test(`${platform}: the to-do list an agent keeps with a tool shows, moves on and clears`, async t => {
    const page = await openSavedChat(t, device);
    const input = (...states) => ({ todos: states.map((status, i) => ({ content: steps[i], status, activeForm: "Working" })) });
    await start(page, [says("a0", upTo(0)), todos("c0", input("completed", "in_progress"))]);
    await named(page, "Plan, 1 of 2 done, now: Fix the upload").waitFor();
    await push(page, { items: [todos("c1", input("completed", "completed", "pending"))] });
    await named(page, "Plan, 2 of 3 done, next: Test a resume").waitFor();
    const bad = ["{\"todos\":[{\"content\":\"Cut", { todos: "soon" }, { todos: [{ content: "Odd", status: "maybe" }] }, { todos: [null] }, { todos: [{ status: "pending" }] }, {}];
    await push(page, { items: bad.map((input, i) => todos(`b${i}`, input)) });
    await settle(page);
    assert.equal(await line(page).getAttribute("aria-label"), "Plan, 2 of 3 done, next: Test a resume", "a list it can't read changes nothing");
    await push(page, { items: [todos("c2", { todos: [] })] });
    await plan(page).waitFor({ state: "detached" });
    await push(page, { items: [todos("c3", { plan: [{ step: "Read <b>it</b>", status: "completed" }, { step: "Fix it", status: "in_progress" }] }, "update_plan")] });
    await named(page, "Plan, 1 of 2 done, now: Fix it").waitFor();
    await press(page, line(page));
    await plan(page).getByText("Read <b>it</b>", { exact: true }).waitFor();
    // A list in a subagent's report is not this agent's plan.
    await push(page, { items: [item("g0", "tool_call", { tool: "Agent", tool_id: "g", text: "{}" }), { ...item("g1", "tool_result", { tool_id: "g", text: upTo(3) }), role: "user" }] });
    await settle(page);
    assert.equal(await line(page).getAttribute("aria-label"), "Plan, 1 of 2 done, now: Fix it");
  });

  test(`${platform}: the plan outlives a reconnect, not another conversation or two more messages`, async t => {
    const page = await openSavedChat(t, device);
    const name = "Plan, 2 of 5 done, now: Test a resume";
    await start(page, [says("a0", upTo(2))], { transcript: "one" });
    await named(page, name).waitFor();
    const later = Array.from({ length: 5 }, (_, i) => says(`b${i}`, `Note ${i}`));
    // The messages a reconnect brings can start after the plan. A whole transcript without it has lost it.
    await push(page, { reset: true, more: true, before: "p1", transcript: "one", items: later });
    await page.getByText("Note 4").waitFor();
    await named(page, name).waitFor();
    // An earlier page with an older plan changes nothing.
    await page.evaluate(items => { window.reply = a => a.method === "ConversationHistory" ? { items, more: true, before: "p0" } : {}; }, [user("u-", "Old"), says("a-", upTo(4))]);
    await push(page, { items: [says("a1", upTo(3))] });
    await named(page, "Plan, 3 of 5 done, now: Update the docs").waitFor();
    await press(page, button(page, "Load earlier messages"));
    await page.locator("#chat").getByText("Old", { exact: true }).waitFor();
    await named(page, "Plan, 3 of 5 done, now: Update the docs").waitFor();

    await push(page, { items: [user("u1", "And the icon?")] });
    await settle(page);
    assert.equal(await plan(page).count(), 1, "an open plan waits for one answer");
    await push(page, { items: [{ ...user("u2", "[Request interrupted by user]") }] });
    await settle(page);
    assert.equal(await plan(page).count(), 1, "a Stop is not an answer");
    await push(page, { items: [says("a2", "Done."), user("u3", "Something else")] });
    await plan(page).waitFor({ state: "detached" });

    // A reconnect in between does not start the count again, and brings no message twice.
    await push(page, { items: [says("a3", upTo(2))] });
    await named(page, name).waitFor();
    await push(page, { items: [user("u4", "First")] });
    await push(page, { reset: true, more: true, before: "p1", transcript: "one", items: [user("u4", "First"), ...later] });
    await settle(page);
    assert.equal(await plan(page).count(), 1);
    await push(page, { items: [user("u5", "Second")] });
    await plan(page).waitFor({ state: "detached" });

    await start(page, [says("a0", upTo(2))], { transcript: "one" });
    await named(page, name).waitFor();
    await push(page, { reset: true, more: true, before: "p1", transcript: "two", items: later });
    await plan(page).waitFor({ state: "detached" });
    await start(page, [says("a0", upTo(2))], { transcript: "one" });
    await named(page, name).waitFor();
    await push(page, { reset: true, more: false, transcript: "one", items: later });
    await plan(page).waitFor({ state: "detached" });
  });

  test(`${platform}: the plan opens to its steps, by hand and by keyboard, and leads back to its message`, async t => {
    const page = await openSavedChat(t, device);
    const long = Array.from({ length: 12 }, (_, i) => `Step number ${i + 1}`);
    await start(page, [says("a0", upTo(5, long)), ...Array.from({ length: 30 }, (_, i) => says(`b${i}`, `Note ${i}`))]);
    const phone = !!device.isMobile, rows = plan(page).getByRole("listitem");
    await named(page, "Plan, 5 of 12 done, now: Step number 6").waitFor();
    assert.equal(await line(page).getAttribute("aria-expanded"), "false", "it is one line until you open it");
    assert.equal((await line(page).boundingBox()).height + 2, phone ? 44 : 36);
    await press(page, line(page));
    assert.deepEqual(await rows.allInnerTexts().then(all => all.map(text => text.trim())), ["Step number 5", "Step number 6", "Step number 7"]);
    assert.equal(await plan(page).locator("[aria-current=step]").innerText(), "Step number 6");
    await press(page, button(page, "4 earlier"));
    assert.equal(await rows.count(), 7);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Step number 1", "the first step it brings takes the focus");
    await press(page, button(page, "5 later"));
    assert.equal(await rows.count(), 12);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Step number 8");
    assert.ok((await plan(page).boundingBox()).height <= device.viewport.height * .3 + 3, "it takes at most 30% of the view, then it scrolls");
    assert.equal(await plan(page).locator("li > button[tabindex='0']").count(), 1, "the steps are one keyboard stop");

    // The rest stays as the reader left it, on the next plan too.
    await line(page).focus();
    await page.keyboard.press("Enter");
    assert.equal(await line(page).getAttribute("aria-expanded"), "false");
    await push(page, { items: [says("a1", upTo(6, long))] });
    await named(page, "Plan, 6 of 12 done, now: Step number 7").waitFor();
    assert.equal(await line(page).getAttribute("aria-expanded"), "false");
    await page.keyboard.press("Space");
    assert.equal(await line(page).getAttribute("aria-expanded"), "true");

    await push(page, { items: Array.from({ length: 30 }, (_, i) => says(`c${i}`, `More ${i}`)) });
    await page.getByText("More 29").waitFor();
    await press(page, plan(page).getByRole("button", { name: "Step number 7", exact: true }));
    await page.waitForFunction(() => document.activeElement.dataset.chatId === "a1");
    assert.ok(await page.locator('[data-chat-id="a1"]').evaluate(el => {
      const at = el.getBoundingClientRect(), view = el.closest(".chat-scroll").getBoundingClientRect();
      return at.bottom > view.top && at.top < view.bottom;
    }));
    // New messages leave the reader there.
    const top = await page.locator('[data-chat-id="a1"]').evaluate(el => el.getBoundingClientRect().top);
    await push(page, { items: [says("d0", "And one more")] });
    await afterResize(page);
    assert.equal(await page.locator('[data-chat-id="a1"]').evaluate(el => el.getBoundingClientRect().top), top);
  });

  test(`${platform}: the plan's line stays where it is, so a second press closes it and never jumps`, async t => {
    const page = await openSavedChat(t, device);
    await start(page, [...Array.from({ length: 40 }, (_, i) => says(`b${i}`, `Note ${i}`)), says("a0", upTo(2)), says("a1", "On it.")]);
    await plan(page).waitFor();
    await afterResize(page);
    const { x, y, width, height } = await line(page).boundingBox();
    const twice = async () => {
      const at = [x + width / 2, y + height / 2];
      for (const clickCount of [1, 2]) {
        if (device.isMobile) await page.touchscreen.tap(...at);
        else {
          await page.mouse.move(...at);
          await page.mouse.down({ clickCount });
          await page.mouse.up({ clickCount });
        }
        // As fast as a hand can.
        await page.waitForTimeout(80);
      }
    };
    await twice();
    assert.equal(await line(page).getAttribute("aria-expanded"), "false");
    assert.ok(await atEnd(page), "the chat is still at its end");
    await press(page, line(page));
    await afterResize(page);
    assert.equal(await plan(page).getByRole("listitem").count(), 5);
    assert.deepEqual(await line(page).boundingBox(), { x, y, width, height }, "open");
    assert.ok(await atEnd(page));
    await twice();
    assert.equal(await line(page).getAttribute("aria-expanded"), "true");
    assert.ok(await atEnd(page));
    // Both presses before the chat sees either: it follows on.
    await line(page).evaluate(async el => {
      for (let i = 0; i < 2; i++) {
        el.click();
        // Vue has drawn it, but there was no frame. Reading the place lays the chat out.
        for (let i = 0; i < 20; i++) await null;
        document.querySelector("#chat .chat-scroll").scrollTop;
      }
    });
    await afterResize(page);
    assert.ok(await atEnd(page));
    assert.ok(await page.locator("#chat .chat-jump").isHidden());
    // It remembers that you opened it, also when you come back to the conversation.
    await push(page, { reset: true, more: false, transcript: "other", items: [user("u0", "Go"), says("a0", upTo(1))] });
    await named(page, "Plan, 1 of 5 done, now: Fix the upload").waitFor();
    await push(page, { reset: true, more: false, transcript: `t${transcripts}`, items: [user("u0", "Go"), says("a0", upTo(2))] });
    await named(page, "Plan, 2 of 5 done, now: Test a resume").waitFor();
    assert.equal(await line(page).getAttribute("aria-expanded"), "true");
  });

  test(`${platform}: the plan slides open, shut and away, and turns around when pressed again`, async t => {
    const page = await openSavedChat(t, device);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await start(page, [...Array.from({ length: 40 }, (_, i) => says(`b${i}`, `Note ${i}`)), says("a0", upTo(2))]);
    await plan(page).waitFor();
    // Each slide starts held, because on a busy computer it can be over before the next look at it.
    await page.evaluate(() => {
      const { animate } = Element.prototype;
      Element.prototype.animate = function (...args) {
        const slide = animate.apply(this, args);
        slide.pause();
        return slide;
      };
    });
    // The slide of `box` with its clock held at `ms`: the height of the box.
    const hold = (box, ms) => page.evaluate(([box, ms]) => {
      const el = document.querySelector("#chat " + box), slides = el.getAnimations().filter(a => a.constructor.name === "Animation");
      if (slides.length !== 1) return `${slides.length} slides`;
      slides[0].currentTime = ms;
      return el.getBoundingClientRect().height;
    }, [box, ms]);
    const finish = box => page.evaluate(box => { for (const a of document.querySelector("#chat " + box).getAnimations()) a.finish(); }, box);
    // It has faded in.
    await page.waitForFunction(() => document.querySelector("#chat .chat-todo").className === "chat-todo");
    const body = ".chat-todo-body", top = () => line(page).evaluate(el => Math.round(el.getBoundingClientRect().top)), place = await top();
    await press(page, line(page));
    const early = await hold(body, 20), late = await hold(body, 199), half = await hold(body, 60);
    assert.ok(early > 0 && early < half && half < late, `${early}, ${half}, ${late}`);
    await afterResize(page);
    assert.ok(await atEnd(page), "the chat stays at its end while the plan opens");
    assert.equal(await top(), place);
    // Shut, from where it was.
    await press(page, line(page));
    assert.ok(Math.abs(await hold(body, 0) - half) < 2);
    await finish(body);
    await plan(page).getByRole("list").waitFor({ state: "hidden" });
    await push(page, { items: [user("u1", "One"), user("u2", "Two")] });
    const [first, last] = [await hold(".chat-todo", 0), await hold(".chat-todo", 219)];
    assert.ok(Math.abs(first - (device.isMobile ? 44 : 36)) < 1 && last < 3, `${first} to ${last}`);
    await atRest(page);
    assert.ok(await atEnd(page));
    await finish(".chat-todo");
    await plan(page).waitFor({ state: "detached" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await push(page, { items: [says("a1", upTo(1))] });
    await press(page, line(page));
    assert.equal(await hold(body, 0), "0 slides");
  });

  test(`${platform}: a finished plan says so and leaves four seconds after the turn, but not from under the focus`, async t => {
    const page = await openSavedChat(t, device);
    await page.clock.install();
    await start(page, [says("a0", upTo(3))]);
    await named(page, "Plan, 3 of 5 done, now: Update the docs").waitFor();
    await page.keyboard.press("Tab");
    await line(page).focus();
    await page.keyboard.press("Enter");
    assert.equal(await line(page).getAttribute("aria-expanded"), "true");
    assert.equal(await plan(page).evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.constructor.name === "CSSAnimation").length), 0, "its steps stand still");
    await line(page).blur();
    await push(page, { items: [says("a1", upTo(5))] });
    await named(page, "Plan, all done").waitFor();
    assert.equal(await line(page).getAttribute("aria-expanded"), "false", "it folds, whatever you chose");
    await page.clock.runFor(10000);
    assert.equal(await plan(page).count(), 1, "the turn still runs");
    await line(page).focus();
    await page.evaluate(() => window.publish("done"));
    await page.clock.runFor(10000);
    assert.equal(await plan(page).count(), 1, "it has the focus");
    await line(page).blur();
    await page.clock.runFor(3900);
    assert.equal(await plan(page).count(), 1);
    await page.clock.runFor(200);
    await plan(page).waitFor({ state: "detached" });
    // Coming back to it, or opening a chat that ended long ago, shows nothing.
    await push(page, { reset: true, more: false, transcript: `t${transcripts}`, items: [user("u0", "Go"), says("a0", upTo(3)), says("a1", upTo(5))] });
    await page.clock.runFor(100);
    assert.equal(await plan(page).count(), 0);
    // A plan the agent left open stays, and stands still.
    await push(page, { items: [user("u1", "Go on"), says("a2", upTo(1))] });
    await named(page, "Plan, 1 of 5 done, now: Fix the upload").waitFor();
    await page.clock.runFor(10000);
    assert.equal(await plan(page).count(), 1);
    // A click that opened it keeps the focus in some engines. That does not hold it.
    await page.evaluate(() => window.publish("working"));
    await press(page, line(page));
    if (!device.isMobile) await page.mouse.move(5, 5);
    await push(page, { items: [says("a3", upTo(5))] });
    await named(page, "Plan, all done").waitFor();
    await page.evaluate(() => window.publish("done"));
    await page.clock.runFor(4200);
    await plan(page).waitFor({ state: "detached" });
  });

  test(`${platform}: the plan takes its room from the chat, which stays where it was`, async t => {
    const page = await openSavedChat(t, device);
    await start(page, Array.from({ length: 40 }, (_, i) => says(`b${i}`, `Note ${i}`)));
    await page.getByText("Note 39").waitFor();
    await push(page, { items: [todos("c0", { todos: [{ content: "Fix it", status: "in_progress" }] })] });
    await plan(page).waitFor();
    await afterResize(page);
    assert.ok(await atEnd(page), "the chat still ends at its end");
    const [area, tray] = [await page.locator("#chat .chat-scroll").boundingBox(), await plan(page).boundingBox()];
    assert.ok(area.y + area.height <= tray.y + 6, "it covers no message");
    await push(page, { items: [todos("c1", { todos: [] })] });
    await plan(page).waitFor({ state: "detached" });
    await afterResize(page);
    assert.ok(await atEnd(page));

    await page.locator("#chat .chat-scroll").evaluate(area => { area.scrollTop = 300; });
    await button(page, "Scroll to latest").waitFor();
    const at = () => page.locator('[data-chat-id="b8"]').evaluate(el => Math.round(el.getBoundingClientRect().top));
    const was = await at();
    await push(page, { items: [todos("c2", { todos: [{ content: "Fix it", status: "in_progress" }] })] });
    await plan(page).waitFor();
    await afterResize(page);
    assert.equal(await at(), was, "a reader further up does not move");
    await push(page, { items: [todos("c3", { todos: [] })] });
    await plan(page).waitFor({ state: "detached" });
    await afterResize(page);
    assert.equal(await at(), was);
  });

  test(`${platform}: the plan steps aside for Find and for a question`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await start(page, [says("a0", upTo(2))]);
    await plan(page).waitFor();
    await press(page, page.locator("#chat-find-open"));
    await page.locator("#chat .chat-find").waitFor();
    assert.ok(await page.locator("#chat .chat-todo").isHidden());
    await page.keyboard.press("Escape");
    await plan(page).waitFor();
    await page.evaluate(screen => {
      window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {};
      window.publish("needs-input");
    }, screenAsk);
    await page.locator("#chat .chat-menu:not([hidden])").waitFor();
    assert.ok(await page.locator("#chat .chat-todo").isHidden());
  });

  test(`${platform}: a plan Codex writes shows the same way`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    const chat = await openCodex(page, { saved: true, reply: true });
    await chat.getByRole("textbox", { name: "Message" }).waitFor();
    const read = async text => {
      await page.evaluate(text => { window.thread.items.push({ id: `p${window.thread.items.length}`, role: "assistant", text }); }, text);
      await setPageVisible(page, true);
    };
    await read(upTo(1));
    await named(page, "Plan, 1 of 5 done, now: Fix the upload").waitFor();
    await read(upTo(2));
    await named(page, "Plan, 2 of 5 done, now: Test a resume").waitFor();
  });
}

for (const [platform, device] of phones) test(`${platform}: a small screen with the keyboard open gives the plan's room to the message box`, async t => {
  const page = await openSavedChat(t, { ...device, viewport: { width: 320, height: 640 } });
  await start(page, [says("a0", upTo(2, [steps[0], steps[1], "Test a resume after a drop in the middle of a very large file"]))]);
  await plan(page).waitFor();
  const wide = await plan(page).evaluate(el => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth]);
  assert.deepEqual(wide, [0, 0], "one line, cut to fit");
  await press(page, line(page));
  await push(page, { items: [says("a1", upTo(2, Array.from({ length: 6 }, (_, i) => `Step ${i} with words enough for two lines on a screen of this size`)))] });
  const area = page.locator("#chat .chat-todo-steps");
  const inView = () => area.evaluate(box => {
    const [now, view] = [box.querySelector("[aria-current]"), box].map(el => el.getBoundingClientRect());
    return now.top >= view.top - 1 && now.bottom <= view.bottom + 1;
  });
  await afterResize(page);
  assert.ok(await inView());
  assert.match(await area.getAttribute("class"), /more-below/, "a faded edge says there is more");
  await resizeVisualViewport(page, 460);
  assert.ok(await plan(page).isVisible());
  await afterResize(page);
  assert.ok(await inView(), "the keyboard leaves the current step in view");
  await resizeVisualViewport(page, 380);
  assert.ok(await page.locator("#chat .chat-todo").isHidden());
  await resizeVisualViewport(page, 640);
  assert.ok(await plan(page).isVisible());
});
