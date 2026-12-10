import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, engine, launchBrowser } from "./ui-browser.mjs";

test("iPhone keyboard cursor drag sends cell-sized arrows to the focused xterm pane", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.moomuxPhoneRefresh = () => {};
    window.webkit = { messageHandlers: { moomuxTerminalAccessory: { postMessage() {} } } };
    window.keys = [];
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => copied.push(text) } });
    window.streams = {};
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "one", name: "First", project: "Demo" }, { id: "two", name: "Second", project: "Demo" }],
        views: { one: { state: "working" }, two: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        streams[args.request.id] = { ...args.request, reconnected: args.reconnected };
        const write = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
        streams[args.request.id].write = write;
        write("ready\r\n");
        return new Promise(() => {});
      }
      if (method === "keys") keys.push({
        instance: args.instance, data: new TextDecoder().decode(Uint8Array.from(args.data)),
      });
    } } };
  });
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  const token = () => page.evaluate(() => document.activeElement.dataset.terminalCursor);
  // Chromium cannot drive the software keyboard. Replay UIKit bridge messages
  // against the real textarea, xterm mode parser, and pane IPC.
  async function drag(id, token, ...points) {
    await page.evaluate(({ id, token, points }) => {
      const { cols, rows, instance } = streams[id];
      const textarea = document.querySelector(`[data-terminal-cursor^="${instance}:"]`);
      const screen = textarea?.closest(".xterm").querySelector(".xterm-screen");
      const { width, height } = screen?.getBoundingClientRect() ?? { width: cols, height: rows };
      for (const [phase, col = 0, row = 0] of points) {
        const x = 80 + col * width / cols, y = 80 + row * height / rows;
        window.dispatchEvent(new CustomEvent("moomux-terminal-cursor", { detail: { phase, token, x, y } }));
      }
    }, { id, token, points });
  }
  async function expectKeys(expected) {
    assert.deepEqual(await page.evaluate(() => keys.splice(0)), expected);
  }
  await button("First: working").tap();
  const ready = page.locator(".xterm-rows").getByText("ready", { exact: true });
  await ready.waitFor();
  const first = await page.evaluate(() => streams.one.instance);
  const firstFocus = await token();
  assert.ok(firstFocus?.startsWith(`${first}:`));

  await drag("one", firstFocus, ["move", 3], ["begin"], ["move", 0.8, -0.7],
    ["move", 2.3, -1.3], ["move", 2.8, -1.8], ["move", 1.2, 0.2], ["end"], ["move", 4]);
  await expectKeys([
    { instance: first, data: "\x1b[C\x1b[C\x1b[A" },
    { instance: first, data: "\x1b[D\x1b[B" },
  ]);
  await page.evaluate(() => streams.one.write("\x1b[?1happlication mode"));
  await page.getByText("application mode", { exact: true }).waitFor();
  await drag("one", firstFocus, ["begin"], ["move", -1.2, 2.3], ["end"]);
  await page.keyboard.press("Space");
  await page.keyboard.type("ordinary");
  assert.deepEqual(await page.evaluate(() => keys.splice(0).map(k => k.data).join("")), "\x1bOD\x1bOB\x1bOB ordinary");

  // A drag during IME composition sends no arrows. Only CDP drives a real composition
  // (Input.imeSetComposition). The pane's guard reads just compositionstart and compositionend,
  // so WebKit fires those on the textarea around the drag and then commits the text.
  const cdp = engine === "chromium" && await page.context().newCDPSession(page);
  const composition = type => page.locator(".xterm-helper-textarea:focus").dispatchEvent(type, { data: "漢" });
  if (cdp) await cdp.send("Input.imeSetComposition", { text: "漢", selectionStart: 1, selectionEnd: 1 });
  else await composition("compositionstart");
  await drag("one", firstFocus, ["begin"], ["move", 2], ["end"]);
  if (!cdp) await composition("compositionend");
  await page.keyboard.insertText("漢");
  await page.waitForFunction(() => keys.length === 1);
  await expectKeys([{ instance: first, data: "漢" }]);

  const word = await ready.boundingBox();
  await page.touchscreen.tap(word.x + word.width / 2, word.y + word.height / 2);
  await page.touchscreen.tap(word.x + word.width / 2, word.y + word.height / 2);
  await button("Copy").waitFor();
  await drag("one", await token(), ["begin"], ["move", 3], ["end"]);
  await button("Copy").tap();
  assert.deepEqual(await page.evaluate(() => copied), ["ready"]);
  await expectKeys([]);

  const beforeBlur = await token();
  await page.evaluate(() => {
    const textarea = document.activeElement;
    textarea.blur();
    textarea.focus();
  });
  assert.notEqual(await token(), beforeBlur);
  await drag("one", beforeBlur, ["begin"], ["move", 3], ["end"]);
  await expectKeys([]);

  const oldFocus = await token();
  await drag("one", oldFocus, ["begin"]);
  await page.evaluate(() => streams.one.reconnected.onmessage(1));
  await drag("one", oldFocus, ["move", 3], ["end"]);
  await expectKeys([]);
  await page.locator("#back").tap();
  await button("Second: working").tap();
  const second = await page.evaluate(() => streams.two.instance);
  const secondFocus = await token();
  assert.ok(secondFocus?.startsWith(`${second}:`));
  await drag("two", oldFocus, ["begin"], ["move", 4], ["end"]);
  await drag("two", secondFocus, ["move", 4], ["begin"], ["move", 1.3], ["end"]);
  await expectKeys([{ instance: second, data: "\x1b[C" }]);
});
