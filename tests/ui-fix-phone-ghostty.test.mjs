import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, dismissRefusal } from "./ui-browser.mjs";

// A fake native Ghostty bridge: records every posted op and lets a test play
// the native side by dispatching phone-ghostty-input events.
async function openGhostty(t, { agent = "claude", snippets, clock = false } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, hasTouch: true });
  if (clock) await page.clock.install();
  await page.addInitScript(({ agent, snippets }) => {
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("phoneUseGhostty", "true"); // Ghostty is opt-in.
    if (snippets) localStorage.setItem("snippets", JSON.stringify(snippets));
    window.moomuxPhoneRefresh = true;
    window.posts = [];
    window.keys = [];
    window.pasteReply = "none";
    window.webkit = { messageHandlers: { moomuxPhoneGhostty: { postMessage(message) {
      posts.push(message);
      const { op, instance } = message;
      const emit = data => window.dispatchEvent(new CustomEvent("phone-ghostty-input", { detail: { instance, data } }));
      window.emit = emit;
      if (op === "open") queueMicrotask(() => emit({ cols: 80, rows: 24 }));
      if (op === "paste" && pasteReply !== "none") {
        const bytes = [...new TextEncoder().encode(message.text)];
        queueMicrotask(() => emit({ keys: pasteReply === "cr" ? bytes.map(b => b === 10 ? 13 : b) : bytes }));
      }
    } } } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "0", name: "Trial", project: "Test", agent }], views: { 0: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "attach") return new Promise(() => {});
      if (method === "keys") keys.push(args.data);
    } } };
  }, { agent, snippets });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Trial: working", exact: true }).click();
  await page.waitForFunction(() => posts.some(p => p.op === "open"));
  return page;
}
const bytes = text => [...Buffer.from(text)];
const tapSnippet = (page, index) => page.evaluate(index => emit({ snippet: index }), index);

test("Ghostty paste timeout frees the pane and later snippets still paste with Return", async t => {
  const page = await openGhostty(t, { clock: true });
  await tapSnippet(page, 0);
  await page.waitForFunction(() => posts.some(p => p.op === "paste"));
  await page.clock.runFor(5000);
  await dismissRefusal(page, "did not complete the paste");
  // The alert hid the pane. Its close event shows it again, a moment after the dialog goes.
  await page.waitForFunction(() => posts.filter(p => p.op === "layout").at(-1)?.hidden === false);
  // The late echo of the timed-out paste is swallowed, never typed as raw keys.
  await page.evaluate(() => emit({ keys: [...new TextEncoder().encode("/clear")] }));
  assert.deepEqual(await page.evaluate(() => keys), []);
  await page.evaluate(() => { pasteReply = "echo"; });
  await tapSnippet(page, 2);
  await page.waitForFunction(() => keys.length === 1);
  assert.deepEqual(await page.evaluate(() => keys), [[...bytes("/model"), 13]]);
});

test("Ghostty snippets with tab or newline paste, and a trailing space brings the keyboard back", async t => {
  const page = await openGhostty(t, {
    snippets: [{ id: "a", text: "a\tb\nc", submit: false }, { id: "b", text: "/spawn ", submit: false }],
  });
  await page.evaluate(() => { pasteReply = "cr"; });
  await tapSnippet(page, 0);
  await page.waitForFunction(() => keys.length === 1);
  // Unbracketed paste turns the newline into a carriage return on the wire.
  assert.deepEqual(await page.evaluate(() => keys), [[...Buffer.from("a\tb\rc")]]);
  assert.equal(await page.evaluate(() => posts.some(p => p.op === "showKeyboard")), false, "no argument expected");
  assert.equal(await page.evaluate(() => posts.find(p => p.op === "paste").text), "a\tb\nc");
  await page.evaluate(() => { pasteReply = "echo"; });
  await tapSnippet(page, 1);
  await page.waitForFunction(() => posts.some(p => p.op === "showKeyboard"));
});

test("Ghostty snippet titles and pasted text follow the agent, including OpenCode's @", async t => {
  const page = await openGhostty(t, { agent: "opencode", snippets: [
    { id: "a", text: "/kill", submit: false }, { id: "b", text: "/kill", submit: false, skill: false },
    { id: "c", text: "/review x", submit: false, skill: true }, { id: "d", text: "/spawn ", submit: false },
  ] });
  const titles = () => page.evaluate(() => posts.findLast(p => p.op === "snippets").titles);
  assert.deepEqual(await titles(), ["@kill", "/kill", "@review x", "@spawn…"]);
  await page.evaluate(() => { pasteReply = "echo"; });
  await tapSnippet(page, 0);
  await page.waitForFunction(() => keys.length === 1);
  assert.deepEqual(await page.evaluate(() => keys), [bytes("@kill")]);
  await tapSnippet(page, 1);
  await page.waitForFunction(() => keys.length === 2);
  assert.deepEqual(await page.evaluate(() => keys[1]), bytes("/kill"));
  function bytes(text) { return [...Buffer.from(text)]; }
});

test("Ghostty snippet Restore Defaults updates the native accessory only on acceptance", async t => {
  const initial = [{ id: "a", text: "disposable ", submit: false }];
  const page = await openGhostty(t, { snippets: initial });
  const editor = page.getByRole("dialog", { name: "Snippets", exact: true });
  const restore = editor.getByRole("button", { name: "Restore Defaults", exact: true });
  const confirm = page.getByRole("dialog", { name: "Restore Defaults", exact: true });
  const titles = () => page.evaluate(() => posts.findLast(p => p.op === "snippets").titles);
  const openEditor = () => page.evaluate(() => {
    posts.length = 0;
    emit({ accessory: "editSnippets" });
  });
  await openEditor();
  await restore.tap();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).tap();
  await editor.getByRole("button", { name: "Done", exact: true }).tap();
  assert.deepEqual(await titles(), ["disposable…"]);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.snippets)), initial);
  assert.ok(await page.evaluate(() => posts.some(p => p.op === "focus")));
  await openEditor();
  await restore.tap();
  await confirm.getByRole("button", { name: "Restore Defaults", exact: true }).tap();
  await editor.getByRole("button", { name: "Done", exact: true }).tap();
  assert.deepEqual(await titles(), ["/clear", "/compact", "/model", "/kill", "/tag", "/reseed", "/spawn…", "y", "continue"]);
  assert.ok(await page.evaluate(() => posts.some(p => p.op === "focus")));
  assert.deepEqual(await page.evaluate(() => keys), []);
  await page.evaluate(() => { pasteReply = "echo"; });
  await tapSnippet(page, 0);
  await page.waitForFunction(() => keys.length === 1);
  assert.deepEqual(await page.evaluate(() => keys), [[...bytes("/clear"), 13]]);
});

test("Ghostty Text Size row sets the live font size, follows native pinch, and persists", async t => {
  const page = await openGhostty(t);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const size = page.getByLabel("Text Size", { exact: true });
  await size.waitFor();
  await size.selectOption("14");
  const fontOps = () => page.evaluate(() => posts.filter(p => p.op === "fontSize").map(p => p.fontSize));
  assert.deepEqual(await fontOps(), [14]);
  assert.equal(await page.evaluate(() => localStorage.getItem("terminalFontSize")), "14");
  // A native pinch reports its size, which the row and storage then follow.
  await page.evaluate(() => emit({ fontSize: 16 }));
  assert.equal(await size.inputValue(), "16");
  assert.equal(await page.evaluate(() => localStorage.getItem("terminalFontSize")), "16");
  assert.deepEqual(await fontOps(), [14, 16]);
});
