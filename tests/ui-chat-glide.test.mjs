import assert from "node:assert/strict";
import { test } from "node:test";
import {
  desktops, phones, press, button, push, openSavedChat, item, resizeVisualViewport, afterResize, watchPaint, painted, moves, atRest,
} from "./ui-chat-fixtures.mjs";

// Your message glides to the top of the chat, and the answer grows beneath it.
const says = (id, text) => item(id, "text", { text });
const user = (id, text) => ({ ...says(id, text), role: "user" });
const ran = id => [item(id, "tool_call", { tool: "Bash", summary: `echo ${id}`, tool_id: id, text: JSON.stringify({ command: `echo ${id}` }) }),
  { ...item(`${id}:r`, "tool_result", { tool_id: id, text: "ok" }), role: "user" }];
const lines = (n, word = "Line") => Array.from({ length: n }, (_, i) => `${word} ${i} of the answer.`).join("\n\n");
const history = [user("h0", "Hello"), says("h1", lines(30, "Old line"))];
const gap = 24;
const yours = "#chat .chat-msg.user", old = '#chat [data-chat-id="h1"]', at = id => `#chat [data-chat-id="${id}"]`;
const field = page => page.getByRole("textbox", { name: "Message" });
const jump = page => page.locator("#chat .chat-jump");
// From the top of the messages.
const top = (page, spot) => page.locator(spot).last().evaluate(el => el.getBoundingClientRect().top - el.closest(".chat-scroll").getBoundingClientRect().top);
const close = (a, b, why, by = 1) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a}, not ${b}`);
const scroll = page => page.locator("#chat .chat-scroll").evaluate(area => area.scrollTop);
const fromEnd = page => page.locator("#chat .chat-scroll").evaluate(area => area.scrollHeight - area.clientHeight - area.scrollTop);

async function open(t, device, { items = history, state = "idle", motion = "no-preference", ...frame } = {}) {
  const page = await openSavedChat(t, device);
  await page.emulateMedia({ reducedMotion: motion });
  await page.evaluate(state => { window.reply = () => ({ ok: true }); window.publish(state); }, state);
  await push(page, { reset: true, more: false, transcript: "one", items, ...frame });
  await atRest(page);
  return page;
}
async function send(page, text) {
  await field(page).fill(text);
  await atRest(page);
  await press(page, button(page, "Send"));
}
// Sends a message that gets to the top and is in the transcript.
async function ask(page, id, text) {
  await send(page, text);
  await push(page, { items: [user(id, text)] });
  await page.evaluate(() => window.publish("working"));
  await atRest(page);
}
const write = (page, text) => push(page, { items: [], draft: { id: "d1", text } });

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: your message glides to the top, and a short answer grows beneath it`, async t => {
    const page = await open(t, device);
    await field(page).fill("Try again");
    await atRest(page);
    await watchPaint(page, { yours, old });
    await press(page, button(page, "Send"));
    await page.waitForFunction(() => window.actions?.some(a => a.method === "SendPrompt"));
    await atRest(page);
    let log = await painted(page);
    // The first frames can still have the older message as the last one.
    const past = moves(log, "old"), sent = log.slice(log.findIndex(e => e.yours > gap));
    assert.ok(past.up > 300 && past.steps > 5 && past.down < 1, JSON.stringify(past));
    assert.ok(moves(sent, "yours").down < 1, JSON.stringify(sent.map(e => e.yours)));
    close(log.at(-1).yours, gap, "it ends under the header", 2);
    // The transcript has it, work goes on under it, and the answer comes: nothing on screen moves.
    const place = await top(page, yours);
    await watchPaint(page, { yours, old, answer: at("a1") });
    await push(page, { items: [user("u1", "Try again")] });
    await page.evaluate(() => window.publish("working"));
    for (const id of ["c1", "c2", "c3"]) {
      await push(page, { items: ran(id) });
      await afterResize(page);
    }
    await push(page, { items: [says("a1", "It works now.")] });
    await atRest(page);
    await page.evaluate(() => window.publish("idle"));
    await page.locator("#chat .chat-list > .chat-actions").last().waitFor();
    await atRest(page);
    log = await painted(page);
    for (const { yours } of log) close(yours, place, "it stays there");
    assert.ok(moves(log, "answer").down < 1.5, "the answer moves up only, as its work folds");
    assert.ok(await jump(page).isHidden());
    // The next one, and its echo comes in the middle of the glide.
    await watchPaint(page, { old });
    await send(page, "And now this");
    await push(page, { items: [user("u2", "And now this")] });
    await atRest(page);
    assert.ok(moves(await painted(page), "old").down < 1);
    close(await top(page, yours), gap, "the second message", 2);
    assert.equal(await page.locator("#chat .chat-sent > .chat-msg").count(), 0);
  });

  test(`${platform}: an answer that does not fit stops at its first line and says it is new`, async t => {
    const page = await open(t, device);
    await ask(page, "u1", "Explain it");
    await watchPaint(page, { old, answer: at("a1") });
    await push(page, { items: [says("a1", lines(60))] });
    await atRest(page);
    const log = await painted(page);
    assert.ok(moves(log, "old").down < 1 && moves(log, "answer").down < 1.5);
    close(await top(page, at("a1")), gap, "its first line", 2);
    const pill = button(page, "New reply, scroll to latest");
    await pill.waitFor();
    const box = await pill.boundingBox();
    assert.equal(box.height, device.isMobile ? 44 : 36);
    assert.ok(box.width > 90, "it has words");
    // More words do not move the reader. The end is one press away, and then the chat follows it.
    await push(page, { items: ran("c1") });
    await push(page, { items: [says("a2", "And one more thing.")] });
    await atRest(page);
    close(await top(page, at("a1")), gap, "still there", 2);
    await press(page, pill);
    await atRest(page);
    assert.ok(await fromEnd(page) < 2);
    assert.ok(await jump(page).isHidden());
    // Further up with nothing new, it is the round arrow again. Then new words arrive.
    await page.locator("#chat .chat-scroll").evaluate(area => { area.scrollTop -= 500; });
    await button(page, "Scroll to latest").waitFor();
    const round = await jump(page).boundingBox();
    assert.equal(round.width, round.height);
    const place = await scroll(page);
    await push(page, { items: [says("a3", "Done.")] });
    await pill.waitFor();
    assert.equal(await scroll(page), place, "the reader stays");
    // A turn that starts without a message from you: the answer before it was read, so this one stops at its own first line.
    await press(page, pill);
    await atRest(page);
    await page.evaluate(() => window.publish("idle"));
    await atRest(page);
    await page.evaluate(() => window.publish("working"));
    await push(page, { items: [says("a4", lines(60))] });
    await atRest(page);
    close(await top(page, at("a4")), gap, "the new answer", 2);
  });

  test(`${platform}: a reply that is being written moves up until its first line is at the top, and its last version changes nothing`, async t => {
    const page = await open(t, device);
    await ask(page, "u1", "Explain it");
    await watchPaint(page, { old, yours });
    for (let n = 1; n <= 40; n += 3) {
      await write(page, `${lines(n)}\n`);
      if (n === 1) close(await top(page, yours), gap, "one line needs no room", 2);
      await afterResize(page);
    }
    await atRest(page);
    assert.ok(moves(await painted(page), "old").down < 1);
    const reply = "#chat .chat-list > .chat-msg.assistant";
    close(await top(page, reply), gap, "its first line", 2);
    assert.ok(await jump(page).isVisible());
    await watchPaint(page, { reply });
    await push(page, { draft: null, items: [says("a1", lines(41))] });
    await page.locator(at("a1")).waitFor();
    await page.evaluate(() => window.publish("idle"));
    await atRest(page);
    const { up, down } = moves(await painted(page), "reply");
    assert.ok(up + down < 1, `${up} up, ${down} down`);
    // A reader who goes on to the end follows the next one there.
    await press(page, jump(page));
    await atRest(page);
    await page.evaluate(() => window.publish("working"));
    await write(page, `${lines(3)}\n`);
    await atRest(page);
    assert.ok(await fromEnd(page) < 2);
  });

  test(`${platform}: the reader stops a glide at once`, async t => {
    const page = await open(t, device);
    for (const [i, input] of ["wheel", "touchstart", "keydown", "scroll"].entries()) {
      await push(page, { reset: true, more: false, transcript: `chat ${i}`, items: history });
      await atRest(page);
      await field(page).fill("Go");
      const [stopped, after] = await page.evaluate(async input => {
        const area = document.querySelector("#chat .chat-scroll"), frame = () => new Promise(requestAnimationFrame);
        const start = area.scrollTop;
        document.querySelector("#chat .chat-send").click();
        while (area.scrollTop < start + 60) await frame();
        if (input === "scroll") area.scrollTop -= 30;
        else area.dispatchEvent(input === "wheel" ? new WheelEvent(input, { deltaY: -1 }) : input === "keydown" ? new KeyboardEvent(input, { key: "PageUp" }) : new Event(input));
        const stopped = area.scrollTop;
        await frame();
        await frame();
        window.chat.frames.onmessage({ items: [{ id: "u", role: "user", kind: "text", text: "Go" }, { id: "a", role: "assistant", kind: "text", text: "Here I go." }] });
        for (let i = 0; i < 12; i++) await frame();
        return [stopped, area.scrollTop];
      }, input);
      // WebKit puts a scrollTop between two pixels on the lower one a frame later.
      close(after, stopped, input);
      await jump(page).waitFor();
      await press(page, jump(page));
      await atRest(page);
      close(await top(page, yours), gap, `after ${input}`, 2);
    }
  });

  test(`${platform}: frames that come close together, and a picture above, end in the right place`, async t => {
    const page = await open(t, device, { items: [...history, user("u0", "From the terminal")], state: "working" });
    await watchPaint(page, { old, last: "#chat .chat-list > :last-child" });
    await page.evaluate(async ([one, two]) => {
      window.chat.frames.onmessage({ items: [one] });
      await new Promise(done => setTimeout(done, 30));
      window.chat.frames.onmessage({ items: two });
    }, [says("a0", lines(4)), ran("c0")]);
    await atRest(page);
    const { up, down, steps } = moves(await painted(page), "old");
    assert.ok(up > 100 && down < 1 && steps > 5, `${up} up, ${down} down, ${steps} steps`);
    assert.ok(await fromEnd(page) < 1.5);
    // It loads late and pushes everything under it down. What is on screen does not move.
    await watchPaint(page, { last: at("c0") });
    await page.evaluate(() => { document.querySelector('#chat [data-chat-id="h1"] > p').style.height = "300px"; });
    await atRest(page);
    const last = moves(await painted(page), "last");
    assert.ok(last.up + last.down < 1.5, JSON.stringify(last));
    assert.ok(await fromEnd(page) < 1.5);
  });

  test(`${platform}: a message sent during a turn goes to the top when its turn comes`, async t => {
    const page = await open(t, device, { items: [...history, user("u0", "First"), says("a0", lines(8)), ...ran("c0")], state: "working" });
    await send(page, "Next");
    await atRest(page);
    const waiting = await top(page, yours);
    assert.ok(waiting > 150, `${waiting}: it waits under the work`);
    // Work grows above it. It stays, and the chat moves up.
    await watchPaint(page, { old, yours });
    await push(page, { items: ran("c1") });
    await atRest(page);
    let log = await painted(page);
    assert.ok(moves(log, "old").down < 1);
    close(await top(page, yours), waiting, "it does not bob", 1.5);
    assert.ok(moves(log, "yours").down < 1.5, JSON.stringify(moves(log, "yours")));
    await watchPaint(page, { yours, old });
    await push(page, { items: [user("u1", "Next")] });
    await atRest(page);
    log = await painted(page);
    const [sent, before] = [moves(log, "yours"), moves(log, "old")];
    assert.ok(sent.down < 1.5 && sent.steps > 5 && before.down < 1, JSON.stringify([sent, before, log]));
    close(await top(page, yours), gap, "at the top", 2);
    // The same when the work above it folds later than the glide ends: it does not go too far and come back.
    await push(page, { items: [says("a1", lines(8)), ...["c2", "c3", "c4"].flatMap(ran)] });
    await send(page, "Last");
    await atRest(page);
    await watchPaint(page, { yours, old });
    await page.evaluate(async message => {
      window.chat.frames.onmessage({ items: [message] });
      const fold = () => document.getAnimations().find(a => a.effect.pseudoElement === "::details-content");
      for (let i = 0; i < 5 && !fold(); i++) await new Promise(requestAnimationFrame);
      fold()?.pause();
    }, user("u2", "Last"));
    await atRest(page);
    log = await painted(page);
    assert.ok(moves(log, "old").down < 1 && moves(log, "yours").down < 1.5, JSON.stringify([moves(log, "old"), moves(log, "yours"), log]));
    close(await top(page, yours), gap, "and it is at the top", 2);
  });

  test(`${platform}: your message keeps its place through a reconnect, Find, earlier messages and the keyboard`, async t => {
    const page = await open(t, device, { more: true, before: "h0" });
    await ask(page, "u1", "Explain it");
    await push(page, { items: [says("a1", "A short answer.")] });
    await atRest(page);
    const stays = async why => { await atRest(page); close(await top(page, yours), gap, why, 2); assert.ok(await jump(page).isHidden(), why); };
    const resize = height => device.isMobile ? resizeVisualViewport(page, height) : page.setViewportSize({ ...device.viewport, height });
    await resize(480);
    await stays("less room");
    await resize(device.viewport.height);
    await stays("all of it again");
    await page.evaluate(() => { window.chat = null; window.endChat("dropped"); });
    await page.waitForFunction(() => window.chat, null, { timeout: 8000 });
    await push(page, { reset: true, more: true, before: "h0", transcript: "one", items: [...history, user("u1", "Explain it"), says("a1", "A short answer.")] });
    await stays("a reconnect");
    await press(page, button(page, "Find in chat"));
    await page.locator("#chat").getByRole("searchbox").fill("Old line 3");
    await atRest(page);
    await page.keyboard.press("Escape");
    await page.locator("#chat .chat-find").waitFor({ state: "detached" });
    await stays("Find, opened and closed");
    // Earlier messages come in above the reader, and the end is still where it was.
    await page.evaluate(items => { window.reply = a => a.method === "ConversationHistory" ? { items, more: false } : { ok: true }; }, [says("e0", lines(10, "Earlier line"))]);
    await page.locator("#chat .chat-scroll").evaluate(area => { area.scrollTop = 0; });
    await jump(page).waitFor();
    const before = await top(page, at("h0"));
    await press(page, button(page, "Load earlier messages"));
    await page.locator(at("e0")).waitFor();
    await atRest(page);
    close(await top(page, at("h0")), before, "the reader stays", 1.5);
    await press(page, jump(page));
    await stays("back at the end");
    // Another transcript starts without it.
    await push(page, { reset: true, more: false, transcript: "two", items: history });
    await atRest(page);
    assert.equal(await page.locator("#chat .chat-runway").evaluate(el => el.offsetHeight), 0);
    assert.ok(await fromEnd(page) < 2);
  });

  test(`${platform}: work shows under a slash command, and a message the chat does not bring back hides nothing new`, async t => {
    const page = await open(t, device);
    const inView = async (spot, why) => {
      await atRest(page);
      const { y, height, room } = await page.locator(spot).last().evaluate(el => {
        const [row, area] = [el, el.closest(".chat-scroll")].map(el => el.getBoundingClientRect());
        return { y: row.top - area.top, height: row.height, room: area.height };
      });
      assert.ok(y > gap - 2 && y + height < room, `${why}: ${y}, ${height} high, in ${room}`);
    };
    await send(page, "/review the change");
    await atRest(page);
    const note = { ...item("n1", "note", { summary: "command-message", text: "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the change</command-args>" }), role: "user" };
    await push(page, { items: [note] });
    await page.evaluate(() => window.publish("working"));
    await page.locator("#chat .chat-sent > .chat-msg").waitFor({ state: "detached" });
    await atRest(page);
    assert.equal(await page.locator(at("n1")).innerText(), "/review the change");
    close(await top(page, at("n1")), gap, "it takes the place of the one sent", 2);
    for (const id of ["c1", "c2", "c3"]) {
      await push(page, { items: ran(id) });
      await inView("#chat .chat-calls > :last-child", id);
    }
    await push(page, { items: [says("a1", "Two things to fix.")] });
    await inView(at("a1"), "the answer");
    // One that never comes back: what is new takes its place, and it goes below that.
    await page.evaluate(() => window.publish("idle"));
    await atRest(page);
    await send(page, "Lost on the way");
    await atRest(page);
    for (const id of ["d1", "d2", "d3"]) {
      await push(page, { items: ran(id) });
      await inView("#chat .chat-calls > :last-child", id);
    }
    close(await top(page, at("d1")), gap, "the work", 2);
    await push(page, { items: [says("a2", "And one more.")] });
    await inView(at("a2"), "the second answer");
    await inView("#chat .chat-sent > .chat-msg", "the lost one");
    // A later one that does come back goes to the top.
    await send(page, "Then go on");
    await push(page, { items: [user("u3", "Then go on"), ...ran("e1")] });
    await atRest(page);
    close(await top(page, at("u3")), gap, "the later message", 2);
    await inView("#chat .chat-calls > :last-child", "its work");
  });

  test(`${platform}: stopping a long reply leads back to your message`, async t => {
    const page = await open(t, device);
    await ask(page, "u1", "Explain it");
    await write(page, `${lines(40)}\n`);
    await button(page, "New reply, scroll to latest").waitFor();
    await atRest(page);
    await push(page, { draft: null, items: [user("x", "[Request interrupted by user]")] });
    await atRest(page);
    const back = async why => { close(await top(page, at("u1")), gap, why, 2); assert.ok(await jump(page).isHidden(), why); };
    await back("still at work");
    await page.evaluate(() => window.publish("idle"));
    await atRest(page);
    await back("idle");
    // Someone further up stays there, and nothing is new any more.
    await ask(page, "u2", "Again");
    await write(page, `${lines(40)}\n`);
    await button(page, "New reply, scroll to latest").waitFor();
    await atRest(page);
    await page.locator("#chat .chat-scroll").evaluate(area => { area.scrollTop -= 600; });
    await atRest(page);
    const place = await scroll(page);
    await push(page, { draft: null, items: [user("y", "[Request interrupted by user]")] });
    await button(page, "Scroll to latest").waitFor();
    close(await scroll(page), place, "the reader stays");
  });

  test(`${platform}: a dropped connection keeps the place in a reply being written`, async t => {
    const page = await open(t, device);
    const line = n => `#chat .chat-list > .chat-msg.assistant:last-of-type > p:nth-child(${n})`;
    const drop = async () => {
      await page.evaluate(() => { const end = window.endChat; window.chat = null; end("dropped"); });
      await page.locator("#chat [data-draft]").waitFor({ state: "detached" });
      await atRest(page);
      await page.waitForFunction(() => window.chat, null, { timeout: 8000 });
    };
    const again = async frame => {
      await push(page, { reset: true, more: false, transcript: "one", items: [...history, user("u1", "Explain it")], ...frame });
      await atRest(page);
    };
    const going = n => ({ draft: { id: "d1", text: `${lines(n)}\n` } });
    const ended = n => ({ items: [...history, user("u1", "Explain it"), says("a1", lines(n))] });
    const pill = button(page, "New reply, scroll to latest"), arrow = button(page, "Scroll to latest");
    await ask(page, "u1", "Explain it");
    // It fits, and has become too long by the time the chat is back.
    await write(page, `${lines(4)}\n`);
    await atRest(page);
    await drop();
    await again(going(40));
    close(await top(page, line(1)), gap, "it stops at its first line", 2);
    assert.ok(await pill.isVisible());
    for (const frame of [going(44), ended(44)]) {
      await drop();
      await again(frame);
      close(await top(page, line(1)), gap, "it stays at its first line", 2);
      assert.ok(await pill.isVisible());
      await again(going(40));
    }
    await page.locator("#chat .chat-scroll").evaluate(area => { area.scrollTop += 400; });
    await atRest(page);
    const place = await top(page, line(14));
    for (const frame of [going(44), ended(44)]) {
      await drop();
      await again(frame);
      close(await top(page, line(14)), place, "the reader's line", 1.5);
      assert.ok(await arrow.isVisible() || await pill.isVisible());
      await again(going(40));
    }
  });

  test(`${platform}: a reply that comes while Find is open is new when it closes`, async t => {
    const page = await open(t, device, { state: "working" });
    await press(page, button(page, "Find in chat"));
    await page.locator("#chat").getByRole("searchbox").fill("Old line 3");
    await atRest(page);
    await push(page, { items: [says("a1", lines(3, "Fresh line"))] });
    await atRest(page);
    await page.keyboard.press("Escape");
    await button(page, "New reply, scroll to latest").waitFor();
  });

  test(`${platform}: a reply that all but fits goes to its end, and any other says that there is more`, async t => {
    for (const [over, fits] of [[gap - 4, true], [gap + 8, false]]) {
      const page = await open(t, device);
      await ask(page, "u1", "Explain it");
      const room = await page.locator("#chat .chat-scroll").evaluate(area => area.clientHeight);
      await page.addStyleTag({ content: `#chat [data-chat-id="a1"] { box-sizing: border-box; height: ${room - 28 - gap + over}px }` });
      await push(page, { items: [says("a1", "It fits.")] });
      await atRest(page);
      close(await fromEnd(page), fits ? 0 : over, "what is left", 1.5);
      assert.equal(await jump(page).isVisible(), !fits);
      close(await top(page, at("a1")), fits ? gap - over : gap, "its first line", 2);
    }
  });

  test(`${platform}: the busy line and the plan slide, and the text does not move down as they leave`, async t => {
    const plan = done => ["Find it", "Fix it", "Test it"].map((step, i) => `- ${i < done ? "✓" : "●"} ${step}`).join("\n");
    const page = await open(t, device, { items: [...history, user("u0", "Go"), says("p1", plan(1)), ...ran("c0"), says("a0", `${plan(3)}\n\nAll of it is done.`)], state: "working" });
    const busy = page.locator("#chat .chat-busy"), spots = { reply: at("a0") };
    const tall = await busy.evaluate(el => el.offsetHeight);
    assert.ok(tall >= 28);
    // Half way through, by the slide's own clock.
    const half = state => page.evaluate(async state => {
      const line = document.querySelector("#chat .chat-busy"), area = document.querySelector("#chat .chat-scroll"), room = area.clientHeight;
      window.publish(state);
      let slide;
      while (!(slide = line.getAnimations()[0])) await new Promise(requestAnimationFrame);
      slide.pause();
      slide.currentTime = 40;
      const { height } = line.getBoundingClientRect(), opacity = Number(getComputedStyle(line).opacity);
      slide.play();
      await slide.finished;
      return { height, opacity };
    }, state);
    const between = ({ height, opacity }) => assert.ok(height > 1 && height < tall - 1 && opacity > 0 && opacity < 1, `${height}, ${opacity}`);
    await watchPaint(page, spots);
    between(await half("idle"));
    await busy.waitFor({ state: "hidden" });
    await page.locator("#chat .chat-todo").waitFor({ state: "detached", timeout: 8000 });
    await atRest(page);
    let { up, down } = moves(await painted(page), "reply");
    // What the end of the turn adds under it takes the busy line's room, and on a phone a little more.
    assert.ok(down < 1 && up < 16, `the reply went ${up} up and ${down} down`);
    assert.ok(await fromEnd(page) < 2);
    assert.ok(await jump(page).isHidden());
    // The next turn takes that room first.
    await watchPaint(page, spots);
    between(await half("working"));
    await atRest(page);
    ({ up, down } = moves(await painted(page), "reply"));
    assert.ok(up + down < 1.5, `then ${up} up and ${down} down`);
    assert.equal(await busy.evaluate(el => el.offsetHeight), tall);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await afterResize(page);
    assert.equal(await page.evaluate(async () => {
      window.publish("idle");
      await new Promise(done => setTimeout(done));
      return document.querySelector("#chat .chat-busy").getClientRects().length;
    }), 0, "at once with reduced motion");
  });

  test(`${platform}: with reduced motion the chat jumps`, async t => {
    const page = await open(t, device, { motion: "reduce" });
    await watchPaint(page, { old });
    await send(page, "Go");
    await atRest(page);
    const { up, steps } = moves(await painted(page), "old");
    assert.ok(up > 300 && steps === 1, `${up} up in ${steps} steps`);
    close(await top(page, yours), gap, "at the top", 2);
    assert.equal(await jump(page).evaluate(el => parseFloat(getComputedStyle(el).transitionDuration)), 0);
  });
}
