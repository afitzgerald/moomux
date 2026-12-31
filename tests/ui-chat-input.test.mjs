import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fakeMic, touchscreen } from "./ui-browser.mjs";
import {
  mac, desktops, phones, openApp, press, button, push, calls, resizeVisualViewport, openChat,
  openSavedChat, item, sent, screenAsk, leaveChatAndComeBack, afterResize,
} from "./ui-chat-fixtures.mjs";

async function attachScreenshot(page, pauseUpload = false) {
  await page.evaluate(pause => {
    window.reply = async a => {
      if (a.method !== "SaveFile") return {};
      if (pause) {
        pause = false;
        await new Promise(resolve => { window.finishUpload = resolve; });
      }
      return { path: "/tmp/moomux-images/" + a.args.name };
    };
  }, pauseUpload);
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 860; c.height = 466;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#f3f5fa"; ctx.fillRect(0, 0, 860, 466);
    ctx.fillStyle = "#fff"; ctx.fillRect(46, 38, 768, 382);
    ctx.fillStyle = "#1e293b"; ctx.font = "bold 34px system-ui"; ctx.fillText("File uploads", 86, 115);
    ctx.font = "26px system-ui";
    ["design.png", "notes.txt", "preview.png"].forEach((name, i) => {
      ctx.fillStyle = "#edf1f7"; ctx.fillRect(76, 151+i*82, 697, 2);
      ctx.fillStyle = "#26334b"; ctx.fillText(name, 86, 205+i*82);
      ctx.fillStyle = i === 1 ? "#a85306" : "#116954"; ctx.fillText(i === 1 ? "Retrying" : "Complete", 590, 205+i*82);
    });
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#chat input[type=file]").setInputFiles({ name: "uploads.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  if (pauseUpload) {
    await page.waitForFunction(() => window.finishUpload, null, { timeout: 4000 });
    assert.equal(await button(page, "Mark up uploads.png").count(), 0);
    assert.ok(await button(page, "Uploading uploads.png").isDisabled());
    await page.evaluate(() => window.finishUpload());
  }
  await button(page, "Mark up uploads.png").waitFor({ timeout: 4000 });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": mark up an attachment, undo and save an annotated copy in the draft", async t => {
    const page = await openApp(t, { device, csp: true });
    await openChat(page);
    const message = page.getByRole("textbox", { name: "Message" });
    await message.fill("Check this");
    await attachScreenshot(page, true);
    const path = () => page.locator("#chat .chat-file").getAttribute("data-path");
    assert.equal(await message.inputValue(), "Check this");
    const edit = button(page, "Mark up uploads.png");
    await press(page, edit);
    const area = page.getByRole("dialog", { name: "Mark up screenshot" }).locator("canvas");
    const save = button(page, "Use in draft");
    assert.match(await page.locator(".chat-markup").innerText(), /original is already uploaded/);
    await area.waitFor();
    assert.ok(await save.isDisabled());
    await press(page, area);
    await press(page, button(page, "Undo"));
    assert.ok(await save.isDisabled());
    await press(page, button(page, "Cancel"));
    assert.equal(await path(), "/tmp/moomux-images/uploads.png");
    assert.equal((await sent(page, "SaveFile")).length, 1);
    await press(page, edit);
    await press(page, area);
    await press(page, save);
    await area.waitFor({ state: "hidden", timeout: 4000 });
    assert.equal(await message.inputValue(), "Check this");
    await button(page, "Mark up uploads-marked.png").waitFor();
    assert.equal(await path(), "/tmp/moomux-images/uploads-marked.png");
    const saves = await sent(page, "SaveFile");
    assert.equal(saves.length, 2);
    const pixel = await page.evaluate(async data => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      await img.decode();
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      ctx.drawImage(img, -img.width / 2 + 8, -img.height / 2);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }, saves[1].args.data);
    assert.ok(pixel[0] > pixel[1] * 1.4, "the exported image includes the red mark");
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    await press(page, button(page, "Send"));
    assert.deepEqual((await sent(page, "SendPrompt")).map(a => a.args.prompt), ["Check this /tmp/moomux-images/uploads-marked.png "]);
  });
}

test("a markup save failure keeps the attachment, draft and marks for retry", async t => {
  const page = await openSavedChat(t);
  await page.locator("#chat textarea").fill("words");
  await attachScreenshot(page);
  await press(page, button(page, "Mark up uploads.png"));
  const canvas = page.locator(".chat-markup canvas");
  await canvas.waitFor();
  await canvas.press("ArrowRight");
  await canvas.press("Enter");
  await page.evaluate(() => { window.reply = a => { if (a.method === "SaveFile") throw "Offline"; return {}; }; });
  await button(page, "Use in draft").click();
  await page.getByText(/Couldn’t save the copy/).waitFor({ timeout: 2500 });
  assert.equal(await page.locator("#chat .chat-file").getAttribute("data-path"), "/tmp/moomux-images/uploads.png");
  assert.equal(await page.locator("#chat textarea").inputValue(), "words");
  assert.ok(await button(page, "Undo").isEnabled());
  await page.keyboard.press("Escape");
  await canvas.waitFor({ state: "hidden" });
  assert.deepEqual(await sent(page, "SendPrompt"), []);
});

// The box keeps the words and the files apart. The agent gets both in one prompt.
const field = page => page.getByRole("textbox", { name: "Message" });
const files = page => page.locator("#chat .chat-file:not(.chat-file-leave-active)");
const names = page => files(page).evaluateAll(all => all.map(f => f.querySelector(".chat-file-picture, .chat-file-name").title));
const prompts = async page => (await sent(page, "SendPrompt")).map(a => a.args.prompt);
const saves = page => page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-images/" + a.args.name } : {}; });
// A 1x1 PNG.
const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const picture = name => ({ name, mimeType: "image/png", buffer: dot });
const notes = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") };
const pick = (page, ...list) => page.locator("#chat input[type=file]").setInputFiles(list);
const landed = (page, count) => page.waitForFunction(count => document.querySelectorAll("#chat .chat-file[data-path]").length === count, count, { timeout: 5000 });
const start = { reset: true, transcript: "one", items: [item("ready", "text", { text: "Ready" })] };
const reopen = async (page, frame = start) => {
  await page.reload();
  await press(page, button(page, "Lens: working"));
  await page.waitForFunction(() => window.chat);
  await push(page, frame);
};
async function openDraft(t, device, frame = start) {
  const page = await openApp(t, { device, chatOn: true, csp: true });
  await press(page, button(page, "Lens: working"));
  await page.waitForFunction(() => window.chat);
  await push(page, frame);
  await saves(page);
  return page;
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a pasted picture and a picked file stay out of the words, and go to the agent after them`, async t => {
    const page = await openDraft(t, device);
    const box = field(page);
    await box.fill("look at");
    await box.evaluate((el, png) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "image.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, dot.toString("base64"));
    await landed(page, 1);
    await page.waitForFunction(() => document.querySelector("#chat .chat-file img")?.naturalWidth === 1, null, { timeout: 5000 });
    await pick(page, notes);
    await landed(page, 2);
    assert.equal(await box.inputValue(), "look at");
    assert.deepEqual(await names(page), ["image.png", "notes.txt"]);
    assert.doesNotMatch(await page.locator("#chat .chat-foot").innerText(), /In draft|Mark up|moomux-images/);
    assert.equal(await button(page, "Mark up notes.txt").count(), 0);
    await press(page, button(page, "Send"));
    assert.deepEqual(await prompts(page), ["look at /tmp/moomux-images/image.png /tmp/moomux-images/notes.txt "]);
    await files(page).first().waitFor({ state: "detached" });
    // Your message says which files, not where they are.
    const bubble = page.locator("#chat .chat-sent .chat-msg.user");
    const chips = bubble.getByRole("listitem");
    assert.match(await bubble.innerText(), /^look at\s+image\.png\s+notes\.txt$/);
    assert.deepEqual(await chips.locator("[title]").evaluateAll(all => all.map(el => el.title)), ["/tmp/moomux-images/image.png", "/tmp/moomux-images/notes.txt"]);
    // In the list and in the transcript alike. A picture that shows needs no name, one that can't be read keeps it.
    await page.evaluate(png => { window.reply = a => {
      if (a.method !== "ReadFile") return {};
      if (a.args.path.includes("gone")) throw "gone";
      return { path: a.args.path, data: png };
    }; }, dot.toString("base64"));
    const dir = "/tmp/moomux-images/";
    await push(page, { ...start, items: [item("u1", "text", { role: "user", text: `See ${dir}1-shot.png '${dir}2-my notes.txt' "${dir}3-it's.txt" '${dir}4-it'\\''s.txt' ${dir}5-gone.png ` }),
      item("u2", "text", { role: "user", text: `${dir}6-only.png` }), item("u3", "text", { role: "user", text: `Put '${dir}7-a b.txt' in the docs` })] });
    const said = id => page.locator(`#chat [data-chat-id="${id}"]`);
    await said("u1").getByRole("img", { name: "shot.png" }).waitFor();
    await said("u2").getByRole("img", { name: "only.png" }).waitFor();
    assert.deepEqual((await said("u1").innerText()).split(/\n+/), ["See", "my notes.txt", "it's.txt", "it's.txt", "gone.png"]);
    assert.equal(await said("u1").locator(".chat-image-preview:not([hidden])").getAttribute("title"), "shot.png");
    assert.equal(await said("u1").getByText("my notes.txt").getAttribute("title"), dir + "2-my notes.txt");
    assert.equal(await said("u2").innerText(), "");
    // Under your words the files start where the words do.
    const [words, listed] = await said("u1").evaluate(el => {
      const range = document.createRange();
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (texts.nextNode().data.trim() !== "See");
      range.selectNode(texts.currentNode);
      return [range, ...el.querySelectorAll(".chat-attached")].map(at => (at.querySelector?.("li:not([hidden])") || at).getBoundingClientRect().left);
    });
    assert.ok(Math.abs(words - listed) <= 1, `words at ${words}, files at ${listed}`);
    assert.equal(await said("u3").innerText(), "Put a b.txt in the docs", "a file in the middle of a sentence stays there");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  });

  test(`${platform}: removing one file keeps the others and the words`, async t => {
    const page = await openDraft(t, device);
    const box = field(page);
    await box.fill("compare");
    await pick(page, picture("a.png"), picture("b.png"), picture("c.png"), notes);
    await landed(page, 4);
    const remove = name => button(page, "Remove " + name);
    if (device.isMobile) {
      const area = await remove("b.png").evaluate(b => { const s = getComputedStyle(b, "::before"); return parseFloat(s.width); });
      assert.ok(area >= 44, `${area}px to tap`);
      assert.equal(await remove("b.png").evaluate(b => getComputedStyle(b).opacity), "1");
    } else {
      assert.equal(await remove("b.png").evaluate(b => getComputedStyle(b).opacity), "0");
      await files(page).nth(1).hover();
      assert.equal(await remove("b.png").evaluate(b => getComputedStyle(b).opacity), "1");
    }
    await box.focus();
    await press(page, remove("b.png"));
    assert.deepEqual(await names(page), ["a.png", "c.png", "notes.txt"]);
    // A tap leaves the keyboard as it is.
    assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), device.isMobile ? "Message" : "Remove c.png");
    await remove("a.png").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement.ariaLabel === "Remove c.png");
    await remove("notes.txt").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement.ariaLabel === "Message");
    assert.equal(await box.inputValue(), "compare");
    await press(page, button(page, "Send"));
    assert.deepEqual(await prompts(page), ["compare /tmp/moomux-images/c.png "]);
  });

  test(`${platform}: words and files survive a restart, and an old draft with a path in its words sends as it is`, async t => {
    const page = await openDraft(t, device);
    await field(page).fill("after a restart");
    await pick(page, picture("a.png"), notes);
    await landed(page, 2);
    await reopen(page);
    assert.equal(await field(page).inputValue(), "after a restart");
    // The picture itself is gone, so its name stands for it.
    assert.deepEqual(await names(page), ["a.png", "notes.txt"]);
    assert.equal(await page.locator("#chat .chat-file-name").count(), 2);
    await press(page, button(page, "Send"));
    assert.deepEqual(await prompts(page), ["after a restart /tmp/moomux-images/a.png /tmp/moomux-images/notes.txt "]);
    await page.evaluate(() => localStorage.setItem('chatLocal|["fixture.invalid","7"]|draft|one', "see /tmp/moomux-images/old.png please"));
    await reopen(page);
    assert.equal(await field(page).inputValue(), "see /tmp/moomux-images/old.png please");
    assert.equal(await files(page).count(), 0, "nothing of the sent message is left");
    await press(page, button(page, "Send"));
    assert.deepEqual(await prompts(page), ["see /tmp/moomux-images/old.png please"]);
  });

  test(`${platform}: a draft moved between chats brings its files, and a chat that learns its ID keeps them`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? new Promise(done => { window.finish = () => done({ path: "/tmp/moomux-images/" + a.args.name }); }) : {}; });
    // Attached before the chat has an ID, and still on its way up as it gets one.
    await pick(page, picture("early.png"));
    await page.waitForFunction(() => window.finish);
    await push(page, start);
    assert.ok(await button(page, "Uploading early.png").isDisabled());
    await page.evaluate(() => window.finish());
    await landed(page, 1);
    const other = { ...start, transcript: "two" };
    await push(page, other);
    assert.equal(await files(page).count(), 0);
    // It has files only, and is still offered.
    assert.match(await page.getByLabel("Previous draft").innerText(), /early\.png/);
    await saves(page);
    await field(page).fill("second chat");
    await pick(page, notes);
    await landed(page, 1);
    await press(page, button(page, "Bring draft here"));
    await landed(page, 2);
    assert.equal(await field(page).inputValue(), "second chat");
    assert.deepEqual(await names(page), ["notes.txt", "early.png"]);
    await push(page, start);
    assert.equal(await files(page).count(), 0);
    assert.equal(await field(page).inputValue(), "");
    await reopen(page, other);
    assert.equal(await field(page).inputValue(), "second chat");
    assert.deepEqual(await names(page), ["notes.txt", "early.png"]);
  });

  test(`${platform}: a file attached before the chat has its ID joins the draft that waits there`, async t => {
    const page = await openApp(t, { device, chatOn: true });
    await page.evaluate(() => localStorage.setItem('chatLocal|["fixture.invalid","7"]|draft|one', "an older draft"));
    await press(page, button(page, "Lens: working"));
    await page.waitForFunction(() => window.chat);
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? new Promise(done => { window.finish = () => done({ path: "/tmp/moomux-images/" + a.args.name }); }) : {}; });
    await pick(page, picture("early.png"));
    await page.waitForFunction(() => window.finish);
    await push(page, start);
    assert.equal(await field(page).inputValue(), "an older draft");
    assert.ok(await button(page, "Uploading early.png").isVisible());
    await page.evaluate(() => window.finish());
    await landed(page, 1);
    assert.equal(await page.getByLabel("Previous draft").count(), 0);
    await press(page, button(page, "Send"));
    assert.deepEqual(await prompts(page), ["an older draft /tmp/moomux-images/early.png "]);
  });
}

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: words, files and an upload survive leaving the chat and a reconnect`, async t => {
    const page = await openDraft(t, device);
    await field(page).fill("half a thought");
    await pick(page, picture("a.png"));
    await landed(page, 1);
    await page.evaluate(() => { window.held = {}; window.reply = a => a.method === "SaveFile" ? new Promise((done, fail) => { window.held[a.args.name] = { done: () => done({ path: "/tmp/moomux-images/" + a.args.name }), fail }; }) : {}; });
    await pick(page, picture("slow.png"), notes);
    await page.waitForFunction(() => window.held["slow.png"]);
    await leaveChatAndComeBack(page, device);
    await push(page, start);
    assert.equal(await field(page).inputValue(), "half a thought");
    assert.deepEqual(await names(page), ["a.png", "slow.png", "notes.txt"]);
    assert.ok(await button(page, "Mark up a.png").locator("img").evaluate(img => img.naturalWidth === 1), "the picture is still there");
    assert.ok(await button(page, "Send").isDisabled(), "two are still on their way");
    await page.evaluate(() => window.held["slow.png"].done());
    await page.waitForFunction(() => window.held["notes.txt"]);
    // A dropped connection, then the same chat again.
    await page.evaluate(() => { const end = window.endChat; window.chat = null; end("connection reset"); });
    await page.getByText("Reconnecting to chat…").waitFor();
    await page.waitForFunction(() => window.chat, null, { timeout: 8000 });
    await page.evaluate(() => window.held["notes.txt"].done());
    await push(page, start);
    await landed(page, 3);
    assert.equal(await field(page).inputValue(), "half a thought");
    // It lands while the chat is closed. A restart then shows that it was saved.
    await pick(page, picture("late.png"));
    await page.waitForFunction(() => window.held["late.png"]);
    if (device === mac) await button(page, "Terminal").click();
    else await press(page, page.locator("#back"));
    await page.locator("#chat .chat-compose").waitFor({ state: "hidden" });
    await page.evaluate(() => window.held["late.png"].done());
    await page.waitForFunction(() => localStorage.getItem('chatLocal|["fixture.invalid","7"]|files|one').includes("late.png"));
    await page.reload();
    await press(page, button(page, "Lens: working"));
    if (device === mac) await press(page, button(page, "Chat"));
    await page.waitForFunction(() => window.chat);
    await push(page, start);
    assert.equal(await field(page).inputValue(), "half a thought");
    assert.deepEqual(await names(page), ["a.png", "slow.png", "notes.txt", "late.png"]);
  });

  test(`${platform}: a failed send gives back the words and the files, wherever you are`, async t => {
    const page = await openDraft(t, device);
    const refuse = () => page.evaluate(() => { window.reply = a => a.method === "SendPrompt" ? new Promise((_, reject) => { window.reject = () => { window.reject = null; reject("Claude is busy"); }; }) : a.method === "SaveFile" ? { path: "/tmp/moomux-images/" + a.args.name } : {}; });
    const send = async () => { await press(page, button(page, "Send")); await page.waitForFunction(() => window.reject); };
    await refuse();
    await field(page).fill("try this");
    await pick(page, picture("a.png"), notes);
    await landed(page, 2);
    await send();
    assert.equal(await field(page).inputValue(), "");
    assert.equal(await files(page).count(), 0);
    await page.evaluate(() => window.reject());
    await landed(page, 2);
    assert.equal(await field(page).inputValue(), "try this");
    assert.deepEqual(await names(page), ["a.png", "notes.txt"]);
    assert.ok(await button(page, "Mark up a.png").isEnabled());
    // You left and came back before it failed.
    await send();
    await leaveChatAndComeBack(page, device);
    await push(page, start);
    assert.equal(await field(page).inputValue(), "");
    await page.evaluate(() => window.reject());
    await landed(page, 2);
    assert.equal(await field(page).inputValue(), "try this");
    // You are on the next message by then: neither replaces the other.
    await send();
    await field(page).fill("the next one");
    await page.evaluate(() => window.reject());
    // Leaving, a restart and one more failure keep it.
    await page.getByText("Message set aside").waitFor();
    await leaveChatAndComeBack(page, device);
    await push(page, start);
    await page.getByText("Message set aside").waitFor();
    assert.equal(await field(page).inputValue(), "the next one");
    const all = await prompts(page);
    await reopen(page);
    await refuse();
    await send();
    await field(page).fill("a third");
    await page.evaluate(() => window.reject());
    await page.getByText("Message set aside").waitFor();
    await press(page, button(page, "Restore"));
    assert.equal(await field(page).inputValue(), "a third\n\ntry this\n\nthe next one");
    assert.deepEqual(await names(page), ["a.png", "notes.txt"]);
    assert.equal(await page.getByText("Message set aside").count(), 0);
    assert.deepEqual(all, Array(3).fill("try this /tmp/moomux-images/a.png /tmp/moomux-images/notes.txt "));
  });

  test(`${platform}: a message with only a picture is confirmed as [Image #n], also after a restart`, async t => {
    const page = await openDraft(t, device);
    const echo = (id, text) => push(page, { items: [item(id, "text", { role: "user", text })] });
    for (const name of ["a.png", "b.png"]) {
      await pick(page, picture(name));
      await landed(page, 1);
      await press(page, button(page, "Send"));
      await files(page).first().waitFor({ state: "detached" });
    }
    const pending = page.locator("#chat .chat-sent .pending");
    assert.equal(await pending.count(), 2);
    await echo("other", "[Image #1] with words from the terminal");
    assert.equal(await pending.count(), 2);
    // Claude counts the images of the whole session.
    await echo("first", "[Image #4]");
    assert.deepEqual(await pending.locator("[title]").allInnerTexts(), ["b.png"]);
    assert.equal(await page.locator('#chat [data-chat-id="first"] [title]').first().getAttribute("title"), "/tmp/moomux-images/a.png");
    await reopen(page);
    const warning = page.getByText("A previous message may not have arrived.", { exact: true });
    await warning.waitFor();
    await echo("second", "[Image #5]");
    await warning.waitFor({ state: "hidden", timeout: 3000 });
  });
}

for (const [platform, device] of [["Mac", mac], ...phones]) test(`${platform}: an upload that a restart cuts off is named`, async t => {
  const page = await openDraft(t, device);
  await field(page).fill("keep");
  await pick(page, notes);
  await landed(page, 1);
  await page.evaluate(() => { window.reply = a => { if (a.method === "SaveFile") window.going = true; return new Promise(() => {}); }; });
  await pick(page, picture("cut.png"));
  await page.waitForFunction(() => window.going);
  await reopen(page);
  const error = page.locator("#chat .chat-compose-error");
  await error.getByText("cut.png was not attached: the app closed during the upload").waitFor();
  assert.deepEqual(await names(page), ["notes.txt"]);
  assert.equal(await field(page).inputValue(), "keep");
  await reopen(page);
  await landed(page, 1);
  assert.equal(await error.innerText(), "", "it says so once");
});

test("a file that can't go up leaves the words and the other files, and says why", async t => {
  const page = await openDraft(t, mac);
  await field(page).fill("keep");
  await page.evaluate(() => { window.reply = a => { if (a.args?.name === "bad.png") throw "disk full"; return { path: "/tmp/moomux-images/" + a.args?.name }; }; });
  await pick(page, picture("bad.png"), notes);
  await landed(page, 1);
  await page.locator("#chat .chat-compose-error", { hasText: "bad.png was not attached: disk full" }).waitFor();
  assert.deepEqual(await names(page), ["notes.txt"]);
  assert.equal(await field(page).inputValue(), "keep");
});

for (const [platform, device] of [["Mac", mac], ...phones]) test(`${platform}: an upload that fails while you are elsewhere is reported when you are back`, async t => {
  const page = await openDraft(t, device);
  await field(page).fill("keep");
  await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? new Promise((_, reject) => { window.reject = () => { window.reject = null; reject("disk full"); }; }) : {}; });
  await pick(page, picture("bad.png"), notes);
  await page.waitForFunction(() => window.reject);
  if (device === mac) await button(page, "Terminal").click();
  else await press(page, page.locator("#back"));
  await page.locator("#chat .chat-compose").waitFor({ state: "hidden" });
  for (let i = 0; i < 2; i++) {
    await page.waitForFunction(() => window.reject);
    await page.evaluate(() => window.reject());
  }
  await press(page, device === mac ? button(page, "Chat") : button(page, "Lens: working"));
  await page.locator("#chat .chat-compose").waitFor();
  await push(page, start);
  await page.locator("#chat .chat-compose-error", { hasText: "notes.txt" }).waitFor();
  assert.equal(await page.locator("#chat .chat-compose-error").innerText(), "bad.png was not attached: disk full\nnotes.txt was not attached: disk full");
  assert.equal(await files(page).count(), 0);
  assert.equal(await field(page).inputValue(), "keep");
});

test("a deleted session leaves no draft, even when its upload lands later", async () => {
  const saved = new Map();
  globalThis.localStorage = new Proxy({ getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) }, {
    ownKeys: () => [...saved.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  const { attach, chatDraft, forgetChat, uploaded } = await import("../ui/chat-draft.js");
  const one = chatDraft("host", "7", "one"), other = chatDraft("host", "8", "one");
  for (const { draft, save } of [one, other]) { draft.text = "words"; uploaded(attach(draft, "a.png", true), "/a.png"); save(); }
  const late = attach(one.draft, "b.png", true);
  forgetChat("host", "7");
  uploaded(late, "/b.png");
  assert.deepEqual([...saved.keys()].sort(), ['chatLocal|["host","8"]|draft|one', 'chatLocal|["host","8"]|files|one']);
  assert.ok(chatDraft("host", "7", "one").empty);
});

// --- The box is one row, or tall.
const isTall = page => page.locator("#chat .chat-compose").evaluate(form => form.hasAttribute("data-tall"));
const settledBox = page => page.waitForFunction(() => !document.querySelector("#chat .chat-compose").getAnimations().length);
for (const [platform, device, widths] of [["Mac", mac, [1060, 1280]], ["Windows", desktops[1][1], [1060]], ["Ubuntu", desktops[2][1], [1060]], ...phones.map(p => [...p, [320, 375]])]) {
  test(`${platform}: the box goes tall when the words wrap and back, and the chat stays at its end`, async t => {
    const page = await openDraft(t, device, { ...start, items: Array.from({ length: 30 }, (_, i) => item(`a:${i}`, "text", { text: `message ${i}` })) });
    const box = field(page), area = page.locator("#chat .chat-scroll");
    const atEnd = () => area.evaluate(a => Math.abs(a.scrollHeight - a.scrollTop - a.clientHeight) < 2);
    for (const width of widths) {
      await page.setViewportSize({ ...device.viewport, width });
      await afterResize(page);
      await box.fill("");
      assert.equal(await isTall(page), false);
      const row = (await page.locator("#chat .chat-compose").boundingBox()).height;
      // One letter at a time over the edge and back, always the same answer for the same words.
      const seen = await box.evaluate(async el => {
        const set = async text => {
          el.value = text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          return el.form.hasAttribute("data-tall");
        };
        let text = "";
        while (!await set(text += "word ") && text.length < 2000);
        const edge = text.length, up = [], down = [];
        for (let n = edge - 8; n <= edge + 4; n++) up.push(await set((text + "word").slice(0, n)));
        for (let n = edge + 4; n >= edge - 8; n--) down.unshift(await set((text + "word").slice(0, n)));
        return { up, down };
      });
      assert.deepEqual(seen.up, seen.down);
      assert.deepEqual([...seen.up].sort(), seen.up, "one change from row to tall");
      assert.ok(!seen.up[0] && seen.up.at(-1));
      await settledBox(page);
      await box.evaluate(el => { window.sameBox = el; });
      await box.fill("a\nb\nc");
      // Half way up, with the clock of the slide held still.
      await page.evaluate(() => { for (const a of document.querySelector("#chat .chat-compose").getAnimations()) if (a.constructor.name === "Animation") { a.pause(); a.currentTime = 40; } });
      await afterResize(page);
      assert.ok(await atEnd(), "at its end while the box grows");
      await page.evaluate(() => { for (const a of document.querySelector("#chat .chat-compose").getAnimations()) a.finish(); });
      await afterResize(page);
      assert.ok(await isTall(page));
      assert.ok(await atEnd());
      const at = await page.evaluate(() => Object.fromEntries([".chat-compose", "textarea", ".chat-attach", ".chat-go"].map(s => { const r = document.querySelector("#chat " + s).getBoundingClientRect(); return [s, { left: r.left, right: r.right, top: r.top, bottom: r.bottom }]; })));
      assert.ok(at.textarea.bottom <= at[".chat-attach"].top + 1 && at[".chat-attach"].left < at[".chat-go"].left);
      assert.ok(at.textarea.right - at.textarea.left > (at[".chat-compose"].right - at[".chat-compose"].left) - 16, "the words have the full width");
      await box.fill(Array(40).fill("line").join("\n"));
      await settledBox(page);
      // Whole lines, room above the buttons, and a fade where more follows.
      const long = await box.evaluate(el => {
        const line = parseFloat(getComputedStyle(el).lineHeight), lines = (el.clientHeight - 12) / line;
        el.scrollTop = 0;
        return { lines, off: Math.abs(lines - Math.round(lines)) * line, gap: el.form.querySelector(".chat-go").getBoundingClientRect().top - el.getBoundingClientRect().bottom };
      });
      assert.ok(long.off < 1 && Math.round(long.lines) === (device.isMobile ? 7 : 11) && long.gap >= 5, JSON.stringify(long));
      await page.waitForFunction(() => document.querySelector("#chat textarea").matches(".more-below:not(.more-above)"));
      await box.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Attach", "the words, then the buttons");
      await box.focus();
      await box.fill("a");
      await settledBox(page);
      await afterResize(page);
      assert.equal(await isTall(page), false);
      assert.equal((await page.locator("#chat .chat-compose").boundingBox()).height, row);
      assert.ok(await atEnd());
      assert.ok(await box.evaluate(el => el === window.sameBox && el === document.activeElement), "the same box keeps the focus");
    }
  });

  if (device.isMobile) test(`${platform}: a picture, a long draft and Send fit above the keyboard on a small screen`, async t => {
    const page = await openDraft(t, { ...device, viewport: { width: 320, height: 568 } });
    await pick(page, picture("a.png"));
    await landed(page, 1);
    await field(page).fill(Array(40).fill("line").join("\n"));
    await field(page).focus();
    await resizeVisualViewport(page, 304);
    await afterResize(page);
    await settledBox(page);
    for (const name of ["Send", "Remove a.png", "Attach"]) {
      assert.ok(await button(page, name).evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.bottom <= 304 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), name + " is in sight");
    }
  });
}

const plan = "- ✓ Find the bug\n- ● Fix the upload\n- ○ Test a resume\n- ○ Update the docs\n- ○ Run the suite";
for (const [platform, device] of [...desktops, ...phones]) test(`${platform}: a long draft, a file and an open plan leave Send in a low window`, async t => {
  const page = await openDraft(t, device, { ...start, items: [...start.items, item("p", "text", { text: plan })] });
  await press(page, button(page, "Plan, 1 of 5 done, now: Fix the upload"));
  await pick(page, picture("a.png"));
  await landed(page, 1);
  await field(page).fill(Array(40).fill("line").join("\n"));
  for (const [width, height] of device.isMobile ? [[874, 402], [device.viewport.width, 620]] : [[680, 420], [1000, 560], [1000, 640]]) {
    await page.setViewportSize({ width, height });
    if (device.isMobile) await resizeVisualViewport(page, height);
    await afterResize(page);
    await settledBox(page);
    for (const name of ["Send", "Attach", "Stop"]) {
      const at = await button(page, name).evaluate(el => {
        const r = el.getBoundingClientRect();
        return { bottom: r.bottom, top: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
      });
      assert.ok(at.bottom <= height && at.top, `${name} at ${width}x${height}: ${JSON.stringify(at)}`);
    }
    assert.ok(await page.locator("#chat .chat-scroll").evaluate(area => area.clientHeight) >= 40, "and a part of the chat");
  }
});

test("with reduced motion the box changes its height at once", async t => {
  const page = await openDraft(t, { ...mac, reducedMotion: "reduce" });
  await field(page).fill("a\nb");
  assert.ok(await isTall(page));
  assert.equal(await page.locator("#chat .chat-compose").evaluate(form => form.getAnimations().filter(a => a.constructor.name === "Animation").length), 0);
});

const focused = page => page.evaluate(() => document.activeElement === document.querySelector("#chat textarea"));
const blur = page => page.evaluate(() => document.activeElement.blur());
const clickItems = [item("a:1", "tool_call", { tool: "Bash", tool_id: "f1", text: '{"command":"gh pr create --title x","description":"Open the PR"}' }),
  { ...item("r:1", "tool_result", { tool_id: "f1", text: "https://github.com/o/r/pull/42\n" }), role: "user" },
  item("a:0", "text", { text: "hello from claude" })];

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
  assert.ok((await calls(page)).includes(platform === "Mac" ? "open_mac_terminal_url" : "open_external_url"));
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

// A long question fills the menu. With the keyboard up (a short window on the
// Mac), the field for a typed answer and the message box stay in sight.
for (const [platform, device] of [...phones, ["Mac", mac]]) {
  test(`${platform}: a long question leaves the answer field and the message box above the keyboard`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const long = screenAsk.replace("Pick a color", Array.from({ length: 30 }, (_, i) => `Line ${i} of a long question`).join("\n"));
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, long);
    await page.evaluate(() => window.publish("needs-input"));
    await press(page, button(page, "3. Type something."));
    const visible = device.isMobile ? 474 : 500;
    if (device.isMobile) await resizeVisualViewport(page, visible);
    else await page.setViewportSize({ ...device.viewport, height: visible });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const selector of ["#chat .chat-menu-answer input", "#chat .chat-compose textarea"]) {
      const shown = await page.locator(selector).evaluate((el, visible) => {
        const r = el.getBoundingClientRect();
        return r.bottom <= visible && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }, visible);
      assert.ok(shown, `${selector} is in sight`);
    }
  });
}

// iPhone only (Native on the parity page): WebKit puts a form strip, ˄ ˅ ✓, above
// the keyboard. phone_navigation.m runs this focus report in the page and hides
// the strip while it reports true. Android and the Mac draw no such strip.
test("iPhone: the chat's message box gets no form strip above the keyboard; other fields keep it", async t => {
  const objc = await readFile(new URL("../src-tauri/src/phone_navigation.m", import.meta.url), "utf8");
  const block = objc.slice(objc.indexOf('NSString *source = @"(() => {"'), objc.indexOf('"})();";') + 8);
  const report = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]).join("");
  const page = await openApp(t, { device: phones[0][1] });
  await openChat(page);
  await page.evaluate(() => {
    window.bare = [];
    window.webkit = { messageHandlers: { moomuxTerminalAccessory: { postMessage: m => typeof m === "boolean" && window.bare.push(m) } } };
    document.body.append(Object.assign(document.createElement("input"), { id: "other-field" }));
  });
  await page.addScriptTag({ content: report });
  const strip = async selector => {
    await page.locator(selector).focus();
    await page.evaluate(() => new Promise(queueMicrotask));
    return !await page.evaluate(() => window.bare.at(-1));
  };
  assert.equal(await strip("#chat textarea"), false, "the message box");
  assert.equal(await strip("#other-field"), true, "a field outside the chat");
});


// Start the mic: a computer clicks it, a phone holds it with a finger. The
// returned function stops it: a second click, or letting go.
async function startMic(page) {
  if (await page.evaluate(() => window.moomuxDesktop)) {
    await button(page, "Click to talk").click();
    return () => page.evaluate(() => document.querySelector("#chat .chat-mic.recording")?.click());
  }
  const b = await button(page, "Hold to talk").boundingBox();
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const touch = await touchscreen(page);
  await touch.send("touchStart", [at]);
  return () => touch.send("touchEnd");
}
async function talk(page) {
  const release = await startMic(page);
  await page.waitForFunction(() => window.mic.recording);
  await page.waitForTimeout(400);
  await release();
}

for (const [name, device] of phones) {
  test(`${name}: holding the mic records, and releasing puts the words at the cursor, unsent`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? new Promise(r => { window.transcribed = r; }) : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("hey  please");
    await box.evaluate(el => el.setSelectionRange(4, 4));
    await talk(page);
    await page.waitForFunction(() => window.transcribed);
    assert.deepEqual(await sent(page, "Transcribe"), [{ method: "Transcribe", args: { data: Buffer.from("clip").toString("base64") } }]);
    assert.equal(await page.evaluate(() => window.mic.closed), 1, "the microphone is off once released");
    assert.equal(await box.getAttribute("placeholder"), "Transcribing…");
    assert.equal(await button(page, "Hold to talk").isDisabled(), true);
    await page.evaluate(() => window.transcribed({ text: "check the logs" }));
    await page.waitForFunction(() => document.querySelector("#chat textarea").value !== "hey  please");
    assert.equal(await box.inputValue(), "hey check the logs please");
    assert.equal(await box.getAttribute("placeholder"), "Write a message");
    assert.equal(await button(page, "Hold to talk").isDisabled(), false);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });
}

for (const [name, device] of desktops) {
  test(`${name}: a click starts the mic and a second click stops it, then the words go in the box, unsent`, async t => {
    const page = await openSavedChat(t, device);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: "check the logs" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("hey");
    await button(page, "Click to talk").click();
    await page.waitForFunction(() => window.mic.recording);
    // It records, and shows it, until the second click: no hold, and no minimum length.
    const stop = button(page, "Click to stop");
    assert.equal(await stop.evaluate(b => b.classList.contains("recording")), true);
    assert.equal(await stop.getAttribute("title"), "Click to stop");
    await stop.click();
    await page.waitForFunction(() => document.querySelector("#chat textarea").value === "hey check the logs");
    assert.deepEqual(await sent(page, "Transcribe"), [{ method: "Transcribe", args: { data: Buffer.from("clip").toString("base64") } }]);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    // Space and Enter on the focused mic start and stop it too.
    for (const key of ["Space", "Enter"]) {
      await page.waitForFunction(() => !document.querySelector("#chat .chat-mic").disabled);
      await button(page, "Click to talk").focus();
      await page.keyboard.press(key);
      await page.waitForFunction(() => window.mic.recording);
      await page.keyboard.press(key);
      await page.waitForFunction(() => !window.mic.recording);
    }
    await page.waitForFunction(() => window.actions.filter(a => a.method === "Transcribe").length === 3);
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: a refused microphone says how to allow it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page, "NotAllowedError");
    const release = await startMic(page);
    await page.locator("#chat .chat-compose-error", { hasText: "Microphone access is off" }).waitFor();
    await release();
    assert.deepEqual(await sent(page, "Transcribe"), []);
  });
}

// A tap under the finger as the mic starts and stops listening: the iPhone through
// haptic.rs, Android through MainActivity. The Mac has none.
for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: the mic taps under the finger as it starts and stops listening, on a phone`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    const release = await startMic(page);
    await page.waitForFunction(() => window.mic.recording);
    assert.deepEqual(await page.evaluate(() => window.haptics), device === mac ? [] : ["press"]);
    // Send keeps the round button while the mic listens. Stop is on the line above.
    assert.equal(await button(page, "Stop").count(), 1);
    assert.ok(await page.locator("#chat .chat-busy > .chat-stop").isVisible());
    await page.waitForTimeout(400);
    await release();
    await page.waitForFunction(() => (window.actions || []).some(a => a.method === "Transcribe"));
    assert.deepEqual(await page.evaluate(() => window.haptics), device === mac ? [] : ["press", "release"]);
  });
}

for (const [name, device] of phones) {
  test(`${name}: sliding left while holding the mic drops the clip`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("draft");
    const b = await button(page, "Hold to talk").boundingBox();
    const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const touch = await touchscreen(page);
    await touch.send("touchStart", [at]);
    await page.waitForFunction(() => window.mic.recording);
    await page.locator("#chat .chat-mic-hint", { hasText: "‹ Slide to cancel" }).waitFor();
    // A short slide keeps recording; past 80 px it cancels.
    await touch.send("touchMove", [{ ...at, x: at.x - 40 }]);
    assert.equal(await page.evaluate(() => window.mic.recording), true);
    await touch.send("touchMove", [{ ...at, x: at.x - 120 }]);
    await page.waitForFunction(() => !window.mic.recording);
    await touch.send("touchEnd");
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.deepEqual(await page.evaluate(() => window.haptics), ["press", "release"], "a light tap as it cancels");
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
    assert.equal(await page.locator("#chat .chat-mic-hint").isHidden(), true);
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    assert.equal(await box.inputValue(), "draft");
    assert.equal(await button(page, "Hold to talk").isEnabled(), true);
  });
}

for (const [name, device] of desktops) {
  test(`${name}: Esc while the mic records drops the clip, and Claude keeps working`, async t => {
    const page = await openSavedChat(t, device);
    await fakeMic(page);
    await page.locator("#chat .chat-busy").waitFor();
    await button(page, "Click to talk").click();
    await page.waitForFunction(() => window.mic.recording);
    await page.locator("#chat .chat-mic-hint", { hasText: "Esc to cancel" }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.mic.recording);
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.deepEqual(await sent(page, "Interrupt"), [], "Claude is not interrupted");
    assert.equal(await page.locator("#chat .chat-mic-hint").isHidden(), true);
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
    assert.equal(await button(page, "Click to talk").isEnabled(), true);
    // Not recording, Esc interrupts Claude again.
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => (window.actions || []).some(a => a.method === "Interrupt"));
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) {
  test(`${name}: a silent clip adds nothing and says nothing`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: "" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    const transcribed = n => page.waitForFunction(n => (window.actions || []).filter(a => a.method === "Transcribe").length === n &&
      !document.querySelector("#chat .chat-mic").disabled, n);
    await talk(page);
    await transcribed(1);
    assert.equal(await box.inputValue(), "");
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    await box.fill("draft");
    await talk(page);
    await transcribed(2);
    assert.equal(await box.inputValue(), "draft");
    assert.equal(await page.locator("#chat .chat-compose-error").textContent(), "");
    // An older core passes on whisper's notes for silence.
    await page.evaluate(() => { window.reply = a => a.method === "Transcribe" ? { text: " [BLANK_AUDIO] (crickets chirping)" } : {}; });
    await talk(page);
    await transcribed(3);
    assert.equal(await box.inputValue(), "draft");
  });
}

for (const [name, device] of [["Mac", mac], ...phones]) test(`${name}: a computer without whisper shows the setup note, and the mic stays`, async t => {
  const page = await openApp(t, { device });
  await openChat(page);
  const micName = device === mac ? "Click to talk" : "Hold to talk";
  await fakeMic(page);
  const note = page.locator("#chat .chat-compose-error");
  // The Rust client turns a voice_setup refusal into this reply.
  await page.evaluate(() => { window.reply = a => a.method === "Transcribe"
    ? { code: "voice_setup", err: "Transcribe: voice input isn't set up on the computer running moomux: whisper-cli is not installed" } : {}; });
  await talk(page);
  await note.getByText("whisper-cli is not installed").waitFor();
  // That core says only what is missing: the README has the steps for each OS.
  assert.doesNotMatch(await note.textContent(), /brew/);
  assert.equal(await note.getByRole("link", { name: "Voice input in the moomux README" }).getAttribute("href"),
    "https://github.com/erickgnclvs/moomux#voice-input");
  assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "");
  assert.equal(await button(page, micName).isEnabled(), true);
  // A newer core sends the steps for the OS it runs on (moomux core #432): shown as they are.
  const steps = "voice input isn't set up on the computer running moomux: whisper-cli is not installed; no model at /Users/me/.local/share/moomux/models/ggml-small.en.bin\n\n" +
    "To set it up, run this in a terminal on the Mac running moomux:\nbrew install whisper.cpp\nmoomux voice setup\n\n" +
    "moomux voice setup downloads the speech model (466 MB) to /Users/me/.local/share/moomux/models/ggml-small.en.bin. Or download it yourself from https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin and save it there.";
  await page.evaluate(err => { window.reply = a => a.method === "Transcribe" ? { code: "voice_setup", err } : {}; }, `Transcribe: ${steps}`);
  await talk(page);
  await note.getByText(/moomux voice setup downloads/).waitFor();
  assert.equal(await note.textContent(), "V" + steps.slice(1));
  assert.equal(await note.getByRole("link").count(), 0);
  // Each command on its own line, and a long URL wraps instead of widening the chat.
  assert.match(await note.innerText(), /\nbrew install whisper\.cpp\nmoomux voice setup\n/);
  assert.ok(await note.evaluate(el => el.scrollWidth <= el.clientWidth), "the note fits the chat's width");
  // An older core has no Transcribe: it needs updating, so it gets a setup note too.
  await page.evaluate(() => { window.reply = a => { if (a.method === "Transcribe") throw 'unknown method "Transcribe"'; return {}; }; });
  await talk(page);
  await note.getByText(/newer moomux/).waitFor();
});

test("a clip the core cannot read shows its error and leaves the message alone", async t => {
  const page = await openApp(t);
  await openChat(page);
  await fakeMic(page);
  await page.evaluate(() => { window.reply = a => { if (a.method === "Transcribe") throw "Transcribe: could not read the recording"; return {}; }; });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("draft");
  await talk(page);
  await page.locator("#chat .chat-compose-error", { hasText: "could not read the recording" }).waitFor();
  assert.equal(await box.inputValue(), "draft");
});

for (const [name, device] of phones) {
  test(`${name}: a tap on the mic records nothing and says to hold it`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await fakeMic(page);
    await press(page, button(page, "Hold to talk"));
    await page.locator("#chat .chat-compose-error", { hasText: "Hold the mic" }).waitFor();
    assert.deepEqual(await sent(page, "Transcribe"), []);
    assert.equal(await page.evaluate(() => window.mic.opened - window.mic.closed), 0, "the microphone is off");
  });
}
