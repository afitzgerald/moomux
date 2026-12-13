import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { touchscreen } from "./ui-browser.mjs";
import {
  mac, desktops, phones, openApp, press, button, push, calls, resizeVisualViewport, openChat,
  openSavedChat, item, sent, screenAsk, leaveChatAndComeBack,
} from "./ui-chat-fixtures.mjs";

async function attachScreenshot(page, pauseUpload = false) {
  await page.evaluate(pause => {
    window.reply = async a => {
      if (a.method !== "SaveFile") return {};
      if (pause) {
        pause = false;
        await new Promise(resolve => { window.finishUpload = resolve; });
      }
      return { path: "/tmp/moomux-uploads/" + a.args.name };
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
    const draft = await message.inputValue();
    assert.equal(draft, "Check this /tmp/moomux-uploads/uploads.png ");
    const edit = button(page, "Mark up uploads.png");
    assert.match(await edit.innerText(), /In draft/);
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
    assert.equal(await message.inputValue(), draft);
    assert.equal((await sent(page, "SaveFile")).length, 1);
    await press(page, edit);
    await press(page, area);
    await press(page, save);
    await area.waitFor({ state: "hidden", timeout: 4000 });
    assert.equal(await message.inputValue(), "Check this /tmp/moomux-uploads/uploads-marked.png ");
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
  });
}

test("a markup save failure keeps the attachment, draft and marks for retry", async t => {
  const page = await openSavedChat(t);
  await attachScreenshot(page);
  await press(page, button(page, "Mark up uploads.png"));
  const canvas = page.locator(".chat-markup canvas");
  await canvas.waitFor();
  await canvas.press("ArrowRight");
  await canvas.press("Enter");
  await page.evaluate(() => { window.reply = a => { if (a.method === "SaveFile") throw "Offline"; return {}; }; });
  await button(page, "Use in draft").click();
  await page.getByText(/Couldn’t save the copy/).waitFor({ timeout: 2500 });
  assert.equal(await page.locator("#chat textarea").inputValue(), "/tmp/moomux-uploads/uploads.png ");
  assert.ok(await button(page, "Undo").isEnabled());
  await page.keyboard.press("Escape");
  await canvas.waitFor({ state: "hidden" });
  assert.deepEqual(await sent(page, "SendPrompt"), []);
});

test("an attached file's path goes into the message", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-uploads/notes.txt" } : {}; });
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("read ");
  await page.locator("#chat input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.waitForFunction(() => document.querySelector("#chat textarea").value.includes("/tmp/moomux-uploads/notes.txt"));
  assert.equal(await box.inputValue(), "read /tmp/moomux-uploads/notes.txt ");
  assert.equal((await sent(page, "SaveFile"))[0].args.name, "notes.txt");
});

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a pasted image goes into the message and shows as a thumbnail until its path is removed`, async t => {
    // Under the app's real CSP, which loads images from data: but not blob:.
    const page = await openApp(t, { device, csp: true });
    await openChat(page);
    await page.evaluate(() => { window.reply = a => a.method === "SaveFile" ? { path: "/tmp/moomux-uploads/image.png" } : {}; });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("look at ");
    await box.evaluate(el => {
      // A 1x1 PNG, as a screenshot copied to the clipboard.
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([png], "image.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector("#chat .chat-thumb[data-path]"));
    assert.equal(await box.inputValue(), "look at /tmp/moomux-uploads/image.png ");
    assert.equal((await sent(page, "SaveFile"))[0].args.name, "image.png");
    const shown = () => page.waitForFunction(() => document.querySelector("#chat .chat-thumb img")?.naturalWidth === 1, null, { timeout: 5000 });
    await shown();
    // The thumbnail comes back with the unsent message.
    await leaveChatAndComeBack(page, device);
    assert.equal(await box.inputValue(), "look at /tmp/moomux-uploads/image.png ");
    await shown();
    assert.equal(await page.locator("#chat .chat-thumb").count(), 1);
    await box.fill("look at nothing");
    assert.equal(await page.locator("#chat .chat-thumb").count(), 0);
  });
}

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
  assert.ok((await calls(page)).includes("open_external_url"));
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

// Voice input: a fake microphone and recorder stand in for getUserMedia and
// MediaRecorder; each recording is the bytes "clip".
const fakeMic = (page, refuse) => page.evaluate(refuse => {
  window.mic = { opened: 0, closed: 0, recording: false };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { async getUserMedia() {
    if (refuse) throw new DOMException("Permission denied", refuse);
    window.mic.opened++;
    return { getTracks: () => [{ stop: () => window.mic.closed++ }] };
  } } });
  window.MediaRecorder = class {
    mimeType = "audio/webm";
    start() { window.mic.recording = true; }
    stop() {
      window.mic.recording = false;
      this.ondataavailable?.({ data: new Blob(["clip"], { type: this.mimeType }) });
      this.onstop?.();
    }
  };
}, refuse);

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
