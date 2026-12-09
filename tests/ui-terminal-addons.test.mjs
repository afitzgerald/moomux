import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, waitForRecentMessage } from "./ui-browser.mjs";

// One Mac pane per case. `bytes` is the attached session's output; `webgl`
// opts this automated browser into the GPU renderer.
async function pane(t, bytes, { webgl = false } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1060, height: 800 } });
  await page.addInitScript(([bytes, webgl]) => {
    window.moomuxDesktop = true;
    window.moomuxTestWebgl = webgl;
    localStorage.setItem("host", "fixture.invalid");
    window.keys = [];
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async text => { copied.push(text); },
      readText: async () => "secret clipboard",
    } });
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "7", project: "Test", name: "Addons" }], views: { 7: { state: "working" } } });
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        args.bytes.onmessage(new TextEncoder().encode(bytes).buffer);
        return new Promise(() => {});
      }
      // The Mac app writes OSC 52 copies through the native clipboard command.
      if (method === "write_clipboard") copied.push(args.text);
      if (method === "keys") keys.push(new TextDecoder().decode(new Uint8Array(args.data)));
      if (method === "session_action") return args.action.method === "Config" ? { cfg: { projects: { Test: {} } } } : {};
    } } };
  }, [bytes, webgl]);
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Addons: working" }).click();
  return page;
}

test("Unicode 11 widths: an emoji takes two cells, as tmux counts it", async t => {
  // Print an emoji, then ask for the cursor position (DSR 6).
  const page = await pane(t, "\u{1F642}\x1b[6n");
  await page.waitForFunction(() => keys.some(k => k.includes("R")));
  assert.ok((await page.evaluate(() => keys.join(""))).includes("\x1b[1;3R"));
  // The bundled Nerd Font symbols load for prompt icons such as the branch mark.
  await page.waitForFunction(() => document.fonts.check("13px \"Symbols Nerd Font Mono\"", ""));
  // Automation keeps the DOM renderer, and Details says so.
  await page.locator("#terminal-info").click();
  await page.locator("#mac-inspector-fields").getByText("xterm.js (DOM)", { exact: true }).waitFor();
});

test("OSC 52 copies reach the clipboard; clipboard reads are refused", async t => {
  // tmux set-clipboard sends an empty selection field. A clear, undecodable base64 and
  // the primary selection (p) must leave the clipboard alone.
  const page = await pane(t, "\x1b]52;c;aGVsbG8gdG11eA==\x07\x1b]52;;Zm9v\x07\x1b]52;c;?\x07" +
    "\x1b]52;c;\x07\x1b]52;c;!!!\x07\x1b]52;p;YmFk\x07ready");
  await page.waitForFunction(() => copied.length === 2);
  await page.locator(".xterm-rows").getByText("ready").waitFor();
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => copied), ["hello tmux", "foo"]);
  // Every copy a program makes is announced with its start, so a planted command is seen.
  await waitForRecentMessage(page, "Copied text from the terminal: foo");
  const replies = await page.evaluate(() => keys.join(""));
  assert.ok(!replies.includes(Buffer.from("secret clipboard").toString("base64")), "the clipboard must not leak");
});

test("WebGL renders the pane when available", async t => {
  const page = await pane(t, "gpu text", { webgl: true });
  await page.locator(".xterm").waitFor();
  const state = await page.waitForFunction(() => {
    // A canvas that already holds a WebGL context refuses a 2D one by returning null.
    const canvas = [...document.querySelectorAll(".xterm-screen canvas")]
      .find(c => !c.classList.contains("xterm-image-layer") && c.getContext("2d") === null);
    return canvas ? "webgl" : false;
  }, null, { timeout: 5000 });
  assert.equal(await state.jsonValue(), "webgl");
  await page.locator("#terminal-info").click();
  await page.locator("#mac-inspector-fields").getByText("xterm.js (WebGL)", { exact: true }).waitFor();
});
