import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { appUrl } from "./ui-browser.mjs";
import {
  mac, desktops, phones, openApp, press, button, push, calls, setPageVisible, resizeVisualViewport,
  openChat, openSavedChat, item, openCodex, sent, screenAsk, many, afterResize,
} from "./ui-chat-fixtures.mjs";

const screenPlan = "   1. Create hello.txt\n   2. Verify it\n  ╌╌╌╌╌╌╌╌╌╌╌╌\n\n  ─────────────────\n   Would you like to proceed?\n\n   ❯ 1. Yes, and use auto mode\n     2. Yes, manually approve edits\n\n   ctrl+g to edit in Zed\n────── claude-code-transcript-viewer ─\n";
const screenTabs = "─────────────────\n←  ☐ Toppings  ☐ Size  ✔ Submit  →\n\nPick toppings\n\n❯ 1. [✔] Cheese\n         Cheese\n  2. [ ] Ham\n     Next\n─────────────────\n  3. Chat about this\n\nEnter to select · Tab/Arrow keys to navigate · Esc to cancel\n────── claude-code-transcript-viewer ─\n";

test("a menu shows as buttons while the session needs input, and a button presses its key", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  // The question tab (☐ Color) is the card's header chip, not part of the menu's text.
  assert.equal(await menu.locator("pre").textContent(), "Pick a color");
  assert.deepEqual(await menu.getByRole("button").allTextContents(),
    ["1. Red", "2. Green", "3. Type something.", "4. Chat about this", "Cancel"]);
  await press(page, button(page, "2. Green"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2"] } }]);
  await page.evaluate(() => window.publish("working"));
  await menu.waitFor({ state: "hidden" });
});

// A page nobody sees (a covered or minimized window, a phone app in the background) stops asking the
// core to read the pane every 1.5 s, and reads it again when it is back. The page's own `hidden` is
// replaced: neither engine's test browser hides a page.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: the menu stops reading the pane while the page is hidden`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
    await page.evaluate(() => window.publish("needs-input"));
    await page.locator("#chat .chat-menu").waitFor();
    const reads = () => sent(page, "Capture").then(list => list.length);
    await setPageVisible(page, false);
    const before = await reads();
    await page.waitForTimeout(2000); // Longer than one 1.5 s poll.
    assert.equal(await reads(), before, "no read while hidden");
    await setPageVisible(page, true);
    await page.waitForFunction(before => window.actions.filter(a => a.method === "Capture").length > before, before);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": a delayed capture cannot bring back a question answered on another device", async t => {
    const page = await openSavedChat(t, device);
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("Still editing");
    await page.evaluate(screen => {
      window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {};
      window.publish("needs-input");
      window.visible = shown => {
        Object.defineProperty(document, "hidden", { configurable: true, value: !shown });
        document.dispatchEvent(new Event("visibilitychange"));
      };
    }, screenAsk);
    const menu = page.locator("#chat .chat-menu");
    await menu.waitFor();
    // Two quick returns. The older capture finishes last, after the pane has moved on.
    await page.evaluate(() => {
      window.visible(false);
      window.reply = a => a.method === "Capture" ? new Promise(r => { window.earlier = r; }) : {};
      window.visible(true);
    });
    await page.waitForFunction(() => !!window.earlier);
    assert.ok(await menu.isHidden(), "wait for a current question before allowing an answer");
    await page.evaluate(() => {
      window.visible(false);
      window.reply = a => a.method === "Capture" ? new Promise(r => { window.later = r; }) : {};
      window.visible(true);
    });
    await page.waitForFunction(() => !!window.later);
    await page.evaluate(() => window.later({ screens: { 7: "Working" } }));
    await afterResize(page);
    await page.evaluate(screen => window.earlier({ screens: { 7: screen } }), screenAsk);
    await afterResize(page);
    assert.equal(await menu.getByRole("button").count(), 0);
    assert.equal(await draft.inputValue(), "Still editing");
    assert.deepEqual(await sent(page, "SendKeys"), []);
    assert.deepEqual(await sent(page, "SendPrompt"), []);
  });
}

test("a plan's own numbered steps are not menu options; Next moves between questions", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPlan);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Yes, and use auto mode", "2. Yes, manually approve edits"]);
  assert.equal(await menu.locator("pre").textContent(), "Would you like to proceed?");
  // The questions show once the key is pressed.
  await page.evaluate(([plan, tabs]) => {
    window.reply = a => a.method === "Capture" ? { screens: { 7: window.pressed ? tabs : plan } } : (a.method === "SendKeys" && (window.pressed = true), {});
  }, [screenPlan, screenTabs]);
  await press(page, button(page, "1. Yes, and use auto mode"));
  await button(page, "Next").waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [✔] Cheese", "2. [ ] Ham", "3. Chat about this", "Next", "Cancel"]);
  await press(page, button(page, "Next"));
  await page.waitForFunction(() => (window.actions || []).filter(a => a.method === "SendKeys").length === 2);
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["1"], ["Tab"]]);
});

const screenPerm = "─────────────────\n Bash command\n Create an empty test file\n\n╌╌╌╌╌╌╌╌╌╌╌╌\n touch /tmp/x\n╌╌╌╌╌╌╌╌╌╌╌╌\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend\n────── claude-code-transcript-viewer ─\n";

test("a permission prompt shows its command without the dashed frame", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPerm);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.equal(await menu.locator("pre").textContent(), "Bash command\nCreate an empty test file\n\ntouch /tmp/x\n\nDo you want to proceed?");
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Yes", "2. No", "Cancel"]);
});

// The option that takes typed text gets a field in the chat: the arrows move
// Claude's cursor onto it, as only they focus it in a multi-select, and
// SendText types the answer there and presses Enter.
async function typeAnswer(page, option, text) {
  await press(page, button(page, option));
  const field = page.getByRole("textbox", { name: "Your answer" });
  await field.fill(text);
  await press(page, button(page, "Answer"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendText"));
}

for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: an option that asks for typed text takes the answer in the chat`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
    await page.evaluate(() => window.publish("needs-input"));
    await typeAnswer(page, "3. Type something.", "Blue,\nplease");
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Down", "Down"] } }]);
    assert.deepEqual(await sent(page, "SendText"), [{ method: "SendText", args: { id: "7", key: "3", text: "Blue, please" } }]);
    assert.ok(await page.locator("#terminal").isHidden(), "the chat stays open");
  });
}

// A multi-select after a typed answer: its cursor sits on the Next row, where
// only Enter moves on.
const screenPets = "─────────────────\n  Ask  Pets ✔   Color   Submit\n\n  Which pets?\n    1. [✔] Cat\n           Cat\n    2. [ ] Dog\n           Dog\n" +
  "    3. [ ] Type something else\n  ❯    Next\n\n  ↑/↓ to navigate · Enter to confirm · Esc to cancel\n────── claude-code-transcript-viewer ─\n";

test("a multi-select with its cursor on Next keeps its menu: its typed option moves up to the field, and Next presses Enter", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPets);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [✔] Cat", "2. [ ] Dog", "3. [ ] Type something else", "Next", "Cancel"]);
  await typeAnswer(page, "3. [ ] Type something else", "a fish");
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Up"] } }]);
  assert.deepEqual(await sent(page, "SendText"), [{ method: "SendText", args: { id: "7", key: "3", text: "a fish" } }]);
  await page.waitForFunction(() => !document.querySelector("#chat .chat-menu button:disabled"));
  await press(page, button(page, "Next"));
  await page.waitForFunction(() => (window.actions || []).filter(a => a.method === "SendKeys").length === 2);
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["Up"], ["Enter"]]);
});

const screenSubmit = "─────────────────\n  Ask · Pets\n\n  Which pets?\n    1. [ ] Cat\n    2. [ ] Dog\n    3. [✔] Red fox\n" +
  "  ❯    Submit\n\n  ↑/↓ to navigate · enter to confirm · esc to cancel\n";

test("Next moves from a checked option to Submit without confirming it", async t => {
  const page = await openSavedChat(t);
  const choices = screenSubmit.replace("  ❯    Submit", "       Submit").replace("    1.", "  ❯ 1.").replace("enter to confirm", "space to toggle");
  await page.evaluate(([choices, submit]) => {
    let screen = choices;
    window.reply = a => {
      if (a.method === "Capture") return { screens: { 7: screen } };
      if (a.method === "SendKeys") screen = submit;
      return {};
    };
    window.publish("needs-input");
  }, [choices, screenSubmit]);
  await button(page, "Next").waitFor({ timeout: 4000 });
  await press(page, button(page, "Next"));
  await button(page, "Submit").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Tab"] } }]);
});

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a multi-select keeps Submit after a typed answer and waits for a tap`, async t => {
    const page = await openSavedChat(t, device);
    await page.evaluate(screen => {
      window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {};
      window.publish("needs-input");
    }, screenSubmit);
    const menu = page.locator("#chat .chat-menu");
    await menu.waitFor({ timeout: 4000 });
    assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. [ ] Cat", "2. [ ] Dog", "3. [✔] Red fox", "Submit", "Cancel"]);
    assert.deepEqual(await sent(page, "SendKeys"), []);
    await press(page, button(page, "Submit"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Enter"] } }]);
  });
}

test("with a core too old to type an answer, the typed option opens the terminal", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => {
    window.reply = a => { if (a.method === "SendText") throw 'unknown method "SendText"'; return a.method === "Capture" ? { screens: { 7: screen } } : {}; };
  }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await typeAnswer(page, "3. Type something.", "Blue");
  await page.locator("#terminal:not([hidden])").waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("chatSessions"))), ["fixture.invalid|7"]);
});

test("a late answer error cannot switch a different chat to Terminal", async t => {
  const page = await openSavedChat(t);
  await page.evaluate(screen => {
    window.reply = a => {
      if (a.method === "Capture") return { screens: { 7: screen } };
      if (a.method === "SendText") return new Promise((_, reject) => {
        window.unsupported = () => reject('unknown method "SendText"');
      });
      return {};
    };
    window.publish("needs-input");
  }, screenAsk);
  await typeAnswer(page, "3. Type something.", "Blue");
  const chat = await openCodex(page, { saved: true });
  await chat.getByText(/Only the failed file/).waitFor();
  await page.evaluate(() => window.unsupported());
  await afterResize(page);
  assert.ok(!(await calls(page)).includes("attach"));
  assert.ok(await chat.getByText(/Only the failed file/).isVisible());
});

test("a menu that changed on screen since it was drawn shows again instead of taking the key", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await button(page, "2. Green").waitFor();
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPerm);
  await press(page, button(page, "2. Green"));
  await button(page, "2. No").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), []);
});

test("Escape cancels a menu the session waits on, as in the terminal", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenAsk);
  await page.evaluate(() => window.publish("needs-input"));
  await button(page, "Cancel").waitFor();
  await page.getByRole("textbox", { name: "Message" }).press("Escape");
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["Escape"] } }]);
  assert.deepEqual(await sent(page, "Interrupt"), [], "Interrupt refuses while a menu shows");
});

// A question whose options have previews: Claude Code draws the focused
// option's preview in a box to the right of the options, on the same lines.
const screenPreview = "─────────────────\n←  ☐ Diff style  ☐ Next  ✔ Submit  →\n\nWhich diff style should your viewer use?\n\n" +
  "❯ 1. Unified                      ┌──────────────────┐\n  2. Side by side                 │ def total(items): │\n" +
  "                                  │ return t         │\n                                  └──────────────────┘\n\n" +
  "                                  Notes: press n to add notes\n\n─────────────────\n  Chat about this\n\n" +
  "Enter to select · ↑/↓ to navigate · n to add notes · Tab to switch questions · Esc to\ncancel\n────── write-hi-plan-test ─\n";

test("options with a preview box beside them show only their own labels", async t => {
  const page = await openApp(t);
  await openChat(page);
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screenPreview);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("button").allTextContents(), ["1. Unified", "2. Side by side", "Next", "Cancel"]);
  // The question tabs are left out: the card shows the header.
  assert.equal(await menu.locator("pre").textContent(), "Which diff style should your viewer use?");
  // There a digit only moves the cursor; Enter picks.
  await press(page, button(page, "2. Side by side"));
  await page.waitForFunction(() => (window.actions || []).some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2", "Enter"] } }]);
});

// Claude sends the question in the transcript and draws its controls in the pane.
const colorQuestion = item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "color", text: JSON.stringify({ questions: [{
  header: "Color", question: "Pick a color", options: [
    { label: "Red", description: "Use a warm accent." }, { label: "Green", description: "Use a cool accent." },
  ],
}] }) });
const colorAnswer = item("r:0", "tool_result", { tool_id: "color", role: "user", text: '"Pick a color"="Green"' });
const colorPane = screenAsk.replace("☐ Color", "Ask · Color").replace("Type something.", "Type something else");

async function showColors(page, question = colorQuestion, pane = colorPane) {
  await push(page, { reset: true, items: [question] });
  await page.evaluate(screen => {
    window.pane = screen;
    window.reply = a => a.method === "Capture" ? { screens: { 7: window.pane } } : {};
    window.publish("needs-input");
  }, pane);
  await page.locator(".chat-menu").waitFor();
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(`${platform}: a live single choice puts descriptions inside the buttons and returns to history`, async t => {
    const page = await openSavedChat(t, device);
    await showColors(page);
    const menu = page.locator("#chat .chat-menu");
    const green = menu.getByRole("button", { name: "2. Green" });
    assert.equal(await green.locator("strong").count(), 1);
    assert.equal(await green.locator("strong").textContent(), "Green");
    assert.equal(await green.locator(".chat-ask-d").textContent(), "Use a cool accent.");
    assert.equal(await page.locator(".chat-list .chat-ask").count(), 0);
    assert.equal(await menu.getByText("Pick a color", { exact: true }).count(), 1);
    assert.ok((await green.boundingBox()).height >= 44);
    assert.equal(await menu.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await press(page, green);
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
    assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["2"] } }]);
    await push(page, { reset: false, items: [colorAnswer] });
    await page.evaluate(() => window.publish("working"));
    await menu.waitFor({ state: "hidden" });
    assert.equal(await page.locator(".chat-list .chat-ask-a").textContent(), "Answer: Green");
    assert.equal(await page.getByText("Pick a color", { exact: true }).count(), 1);
  });
}

for (const [platform, device] of [...desktops, ...phones]) {
  test(platform + ": Chat colors separate the message, question and primary actions in both themes", async t => {
    const page = await openSavedChat(t, device);
    await showColors(page);
    await push(page, { reset: true, items: [
      item("mine", "text", { role: "user", text: "Which accent suits this preview?" }), colorQuestion,
    ] });
    await press(page, button(page, "Other…"));
    await page.getByRole("textbox", { name: "Your answer" }).fill("Amber");

    async function checkFills(colorScheme) {
      await page.emulateMedia({ colorScheme });
      const fills = await page.locator("#chat").evaluate(chat => {
        // Canvas resolves both rgb() and color-mix() without depending on CSS serialization.
        const ctx = document.createElement("canvas").getContext("2d");
        const fill = selector => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = getComputedStyle(chat.querySelector(selector)).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data];
        };
        // The open question disables Send, which turns it gray. Enable it to read its own color.
        const send = chat.querySelector(".chat-send");
        const off = fill(".chat-send");
        send.disabled = false;
        const fills = [".chat-msg.user", ".chat-menu", ".chat-menu-answer button", ".chat-send"].map(fill);
        send.disabled = true;
        return [...fills, off];
      });
      const [r, g, b] = fills.pop();
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 8, colorScheme + " disabled Send is gray");
      for (const [r, g, b, alpha] of fills) {
        assert.equal(alpha, 255, colorScheme + " background is missing");
        assert.ok(Math.max(r, g, b) - Math.min(r, g, b) >= 8, colorScheme + " accent is missing");
      }
      const [message, question, answer, send] = fills;
      assert.notDeepEqual(message, question);
      assert.notDeepEqual(question, answer);
      assert.deepEqual(answer, send);
      // The words on it are white in every engine, and readable at 13px.
      const light = send.slice(0, 3).map(c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
      assert.ok(1.05 / (light[0] * .2126 + light[1] * .7152 + light[2] * .0722 + .05) >= 4.5, colorScheme + " contrast");
      assert.equal(await page.locator("#chat .chat-menu-answer button").evaluate(el => getComputedStyle(el).color), "rgb(255, 255, 255)");
    }
    await checkFills("light");
    await checkFills("dark");

    // Have the real CSS parser reject the two system colors, as in Android WebView 134.
    const css = await readFile(new URL("app.css", appUrl), "utf8");
    await page.evaluate(css => {
      const style = document.createElement("style");
      style.textContent = css;
      document.querySelector('link[href$="app.css"]').replaceWith(style);
    }, css.replace(/\bAccentColor(Text)?\b/gi, "UnknownSystemColor"));
    await checkFills("light");
    await checkFills("dark");
  });

  test(platform + ": a waiting question keeps an unsent answer through Find and a failed check", async t => {
    const page = await openSavedChat(t, device);
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("Next message");
    await showColors(page);
    const frame = { reset: true, transcript: "one", items: [...many(32), colorQuestion] };
    await push(page, frame);
    await press(page, button(page, "Other…"));
    const answer = page.getByRole("textbox", { name: "Your answer" });
    await answer.fill("Blue with a light border");
    // Reopening the active typed option should focus the existing answer.
    const other = button(page, "Other…");
    async function checkChoices() {
      const body = await page.locator(".chat-menu-body").boundingBox();
      const choices = await page.locator(".chat-menu-options").boundingBox();
      assert.ok(choices.y >= body.y && choices.y + choices.height <= body.y + body.height + 1,
        `both short options need to fit above Other, got ${body.height}px for the question and choices`);
      assert.ok(await answer.isVisible());
    }
    if (device.isMobile) {
      await page.setViewportSize({ width: device.viewport.width, height: 530 });
      await afterResize(page);
      await checkChoices();
      assert.equal(await draft.inputValue(), "Next message");
    }
    const option = await other.boundingBox();
    const input = await answer.boundingBox();
    assert.ok(option.y + option.height <= input.y, "Other and the answer need separate tap targets");
    await press(page, other);
    assert.equal(await answer.inputValue(), "Blue with a light border");
    assert.ok(await answer.evaluate(el => el === document.activeElement));
    if (device.isMobile) {
      // A short phone keyboard can leave just the top border of the first choice.
      await page.setViewportSize(device.viewport);
      await resizeVisualViewport(page, 360);
      await afterResize(page);
      await checkChoices();
      assert.ok(await page.locator(".chat-compose").isHidden());
      await resizeVisualViewport(page);
      await afterResize(page);
      assert.equal(await draft.inputValue(), "Next message");
    }

    const start = page.getByText("message 22", { exact: true });
    await start.evaluate(el => el.scrollIntoView({ block: "center" }));
    await afterResize(page);
    const y = (await start.boundingBox()).y;
    await press(page, button(page, "Find in chat"));
    await page.getByRole("searchbox", { name: "Find in chat" }).fill("message 4");
    const bar = page.locator(".chat-find");
    await bar.getByText("1 of 1").waitFor();
    if (device.isMobile) {
      // Some phones resize the whole WebView. The visual and layout viewports
      // then agree, even though a software keyboard is in front of the user.
      await page.setViewportSize({ width: device.viewport.width, height: 530 });
      await afterResize(page);
      assert.ok(await page.locator(".chat-menu").isHidden());
      assert.ok(await page.locator(".chat-compose").isHidden());
      const go = await button(page, "Go to message").boundingBox();
      assert.ok(go && go.y > 0 && go.y + go.height < 530);
      await page.setViewportSize(device.viewport);
      await resizeVisualViewport(page, 332);
    }
    await afterResize(page);
    const area = await page.locator(".chat-scroll").boundingBox();
    const result = await page.getByText("message 4", { exact: true }).boundingBox();
    assert.ok(area.height > 110 && result.y >= area.y && result.y + result.height <= area.y + area.height,
      `the match needs room above the keyboard, got ${area.height}px`);
    await press(page, bar.getByRole("button", { name: "Cancel" }));
    if (device.isMobile) await resizeVisualViewport(page);
    await afterResize(page);
    assert.ok(Math.abs((await start.boundingBox()).y - y) < 2);
    assert.equal(await answer.inputValue(), "Blue with a light border");

    // Neither a dropped connection nor a missing pane proves the question is gone.
    await page.evaluate(() => {
      window.reply = a => {
        if (a.method !== "Capture") return {};
        if (window.stale === "offline") throw Error("connection lost");
        return window.stale ? { screens: {} } : { screens: { 7: window.pane } };
      };
      window.check = stale => {
        window.stale = stale;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      window.check("offline");
    });
    const menu = page.locator(".chat-menu");
    await menu.waitFor({ state: "hidden" });
    assert.ok(await page.getByText("Checking the question again…").isVisible());
    assert.equal(await page.getByRole("status").filter({ hasText: "Checking the question" }).count(), 1);
    assert.ok(await button(page, "Send").isDisabled());
    await push(page, frame);
    await page.evaluate(() => window.check(false));
    await menu.waitFor();
    assert.equal(await answer.count(), 1, "the same question still has its unfinished answer");
    assert.equal(await answer.inputValue(), "Blue with a light border");

    // A failed check on Answer must never turn into a send when the next read succeeds.
    await page.evaluate(() => { window.stale = "missing"; });
    await press(page, button(page, "Answer"));
    await menu.waitFor({ state: "hidden" });
    assert.ok(await page.getByText("Checking the question again…").isVisible());
    await page.evaluate(() => window.check(false));
    await menu.waitFor();
    assert.equal(await answer.inputValue(), "Blue with a light border");
    for (const method of ["SendKeys", "SendText", "SendPrompt", "Interrupt"]) assert.deepEqual(await sent(page, method), []);
    await press(page, button(page, "Answer"));
    await page.waitForFunction(() => window.actions.some(a => a.method === "SendText"));
    assert.deepEqual((await sent(page, "SendText")).map(a => a.args.text), ["Blue with a light border"]);
    assert.equal(await draft.inputValue(), "Next message");
    assert.ok(!(await calls(page)).includes("attach"));
  });
}

test("identical question labels cannot carry an answer to a different question or conversation", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  const field = page.getByRole("textbox", { name: "Your answer" });
  for (const [transcript, tool_id] of [["one", "color"], ["one", "new"], ["two", "new"]]) {
    await push(page, { reset: true, transcript, items: [{ ...colorQuestion, tool_id }] });
    assert.equal(await field.count(), 0);
    await press(page, button(page, "Other…"));
    await field.fill("Keep this with the original question");
  }
  assert.deepEqual(await sent(page, "SendText"), []);
});

test("a delayed answer check cannot submit after a newer screen check", async t => {
  const page = await openSavedChat(t, phones[0][1]);
  await showColors(page);
  // The phone loses the response to the click and checks again on return.
  await button(page, "2. Green").evaluate(button => {
    const previous = window.reply;
    window.reply = a => a.method === "Capture" ? new Promise(resolve => {
      window.finish = () => resolve({ screens: { 7: window.pane } });
    }) : {};
    button.click();
    window.reply = previous;
  });
  await page.waitForFunction(() => window.finish);
  await page.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await button(page, "2. Green").waitFor();
  assert.ok(await button(page, "2. Green").isEnabled(), "the lost check must not block a fresh answer");
  await page.evaluate(() => window.finish());
  await afterResize(page);
  assert.deepEqual(await sent(page, "SendKeys"), []);
  assert.ok(await button(page, "2. Green").isEnabled());
});

test("a live single choice offers the existing typed answer, discussion and cancel actions", async t => {
  const page = await openSavedChat(t, { ...phones[0][1], viewport: { width: 320, height: 568 } });
  await showColors(page);
  const actions = page.locator(".chat-menu button");
  assert.deepEqual((await actions.allTextContents()).slice(2), ["Other…", "Chat about this", "Cancel"]);
  await typeAnswer(page, "Other…", "Blue");
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["Down", "Down"]]);
  assert.deepEqual((await sent(page, "SendText")).map(a => a.args), [{ id: "7", key: "3", text: "Blue" }]);
});

test("a live single choice refuses a changed option and shows the original transcript again", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  assert.equal(await page.locator(".chat-list .chat-ask").count(), 0);
  await page.evaluate(() => { window.pane = window.pane.replace("2. Green", "2. Blue"); });
  await press(page, button(page, "2. Green"));
  await button(page, "2. Blue").waitFor();
  assert.deepEqual(await sent(page, "SendKeys"), []);
  assert.equal(await page.locator(".chat-list .chat-ask").count(), 1);
});

test("a live single choice keeps discussion separate from selecting an answer", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  await press(page, button(page, "Chat about this"));
  await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
  assert.deepEqual(await sent(page, "SendKeys"), [{ method: "SendKeys", args: { id: "7", keys: ["4"] } }]);
  assert.deepEqual(await sent(page, "SendText"), []);
});

test("a live single choice answered elsewhere while the pane is being checked sends no key", async t => {
  const page = await openSavedChat(t);
  await showColors(page);
  await page.evaluate(() => {
    window.reply = a => a.method === "Capture" ? new Promise(resolve => {
      window.finishCheck = () => resolve({ screens: { 7: window.pane } });
    }) : {};
  });
  await press(page, button(page, "2. Green"));
  await page.waitForFunction(() => window.finishCheck);
  await push(page, { reset: false, items: [colorAnswer] });
  await page.locator(".chat-ask-a").waitFor();
  await page.evaluate(() => window.finishCheck());
  assert.equal(await page.locator(".chat-menu").isVisible(), false);
  assert.deepEqual(await sent(page, "SendKeys"), []);
});

test("a live single choice named like the custom answer action still selects its digit", async t => {
  const page = await openSavedChat(t);
  await showColors(page, { ...colorQuestion, text: colorQuestion.text.replace("Red", "Type something short") },
    colorPane.replace("1. Red", "1. Type something short"));
  await press(page, button(page, "1. Type something short"));
  assert.equal(await page.getByRole("textbox", { name: "Your answer" }).count(), 0);
  await page.waitForFunction(() => window.actions.some(a => a.method === "SendKeys"));
  assert.deepEqual((await sent(page, "SendKeys")).map(a => a.args.keys), [["1"]]);
});

// The pane and transcript can arrive in either order.
for (const [platform, device] of [["Mac", mac], ...phones]) {
  test(`${platform}: a question shows once, in its card, with the buttons below`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const question = "Which partner must the partner user behind the PMA session belong to?";
    await push(page, { reset: true, more: false, items: [
      item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify({ questions: [{
        header: "Root partner", question, multiSelect: false, options: [
          { label: "Root …001 only", description: "Keep the decided rule." },
          { label: "…001 or …002", description: "Accept both partners." },
        ] }] }) }),
    ] });
    const card = page.locator("#chat .chat-ask");
    assert.equal(await card.locator(".chat-ask-h").textContent(), "Root partner");
    const option = card.locator("li").first();
    assert.equal(await option.locator("strong").textContent(), "Root …001 only");
    const [label, description] = await Promise.all([option.locator("strong").boundingBox(), option.locator(".chat-ask-d").boundingBox()]);
    assert.ok(description.y >= label.y + label.height - 1, "the description sits under its label");

    const screen = "─────────────────\n ☐ Root partner\n\n│ Which partner must the partner\n│ user behind the PMA session belong to?\n\n" +
      "❯ 1. Root …001 only\n     Keep the decided rule.\n  2. …001 or …002\n     Accept both partners.\n  3. Type something.\n─────────────────\n" +
      "  4. Chat about this\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n";
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
    await page.evaluate(() => window.publish("needs-input"));
    const menu = page.locator("#chat .chat-menu");
    await menu.getByRole("button", { name: "1. Root …001 only" }).waitFor();
    assert.equal(await menu.locator("pre:visible").count(), 0, "no second copy of the question");
    assert.equal(await page.locator("#chat").getByText(question).filter({ visible: true }).count(), 1);
    assert.equal(await page.locator("#chat").getByText("☐").count(), 0);
  });

  test(`${platform}: a question read off the screen before its card arrives still shows once`, async t => {
    const page = await openApp(t, { device });
    await openChat(page);
    const screen = "─────────────────\n ☐ Scope\n\n│ Which scope applies?\n\n❯ 1. All\n  2. Some\n\nEnter to select · Esc to cancel\n";
    await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
    await page.evaluate(() => window.publish("needs-input"));
    const menu = page.locator("#chat .chat-menu");
    await menu.locator("pre").waitFor();
    await push(page, { reset: true, more: false, items: [
      item("q:0", "tool_call", { tool: "AskUserQuestion", tool_id: "q1", text: JSON.stringify({ questions: [{
        header: "Scope", question: "Which scope applies?", options: [{ label: "All" }, { label: "Some" }] }] }) }),
    ] });
    await menu.locator("pre").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#chat").getByText("Which scope applies?").filter({ visible: true }).count(), 1);
  });
}

test("a menu's text drops the question tabs and the bar beside the question", async t => {
  const page = await openApp(t);
  await openChat(page);
  const screen = "─────────────────\n←  ☐ Scope  ✔ Submit  →\n\n│ Which scope?\n\n❯ 1. All\n  2. Some\n\nEnter to select · Esc to cancel\n";
  await page.evaluate(screen => { window.reply = a => a.method === "Capture" ? { screens: { 7: screen } } : {}; }, screen);
  await page.evaluate(() => window.publish("needs-input"));
  const menu = page.locator("#chat .chat-menu");
  await menu.locator("pre").waitFor();
  assert.equal(await menu.locator("pre").textContent(), "Which scope?");
});
