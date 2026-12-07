import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  async function fixture(t) {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, hasTouch: true, isMobile: true,
      viewport: { width: 393, height: 852 } });
    // Switching computers reloads the document. Keep the simulated core outside
    // that document so its pending upload and input trace survive the switch.
    const trace = { uploads: [], keys: [] };
    let finishUpload;
    await page.exposeFunction("uploadOnCore", name => {
      trace.uploads.push(name);
      if (name === "delayed.txt") return new Promise(resolve => { finishUpload = resolve; });
    });
    await page.exposeFunction("inputOnCore", args => { trace.keys.push(args); });
    await page.addInitScript(() => {
      if (!localStorage.getItem("host")) localStorage.setItem("host", "fixture.invalid");
      window.saves = []; window.keys = []; window.attaches = [];
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type === "file") this.dataset.testPicker = "open";
        else click.call(this);
      };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "watch") args.snapshots.onmessage({
          sessions: ["First", "Second"].map(id => ({ id, name: id, project: "Trial" })),
          views: { First: { state: "working" }, Second: { state: "working" } },
        });
        if (command === "attach") {
          attaches.push(args.request);
          window.mode = enabled => args.bytes.onmessage(new TextEncoder().encode(
            `\x1b[?2004${enabled ? "h" : "l"}${enabled ? "BRACKETED" : "PLAIN"}\r\n`).buffer);
          window.reconnect = () => args.reconnected.onmessage(1);
          return new Promise(() => {});
        }
        if (command === "keys") { keys.push(args); await window.inputOnCore(args); }
        if (args?.action?.method === "SaveFile") {
          const { name, data } = args.action.args;
          saves.push({ host: args.host, name, data });
          await window.uploadOnCore(name);
          if (name === "refused.txt") throw Error("fixture upload refused");
          return { path: name === "unsafe.txt" ? "/bad\npath" : `/saved path/${name}` };
        }
      } } };
    });
    await gotoStoredApp(page);
    const button = name => page.getByRole("button", { name, exact: true });
    await button("First: working").tap();
    const attach = button("Attach");
    assert.equal(await attach.count(), 1, "running pane should have the paperclip Attach button");
    async function pick() {
      await attach.tap();
      const input = page.locator("input[data-test-picker=open]");
      assert.ok(await input.evaluate(el => el.multiple));
      assert.equal(await input.getAttribute("accept"), null);
      return input;
    }
    const focused = () => page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement);
    return { page, button, pick, focused, trace, finishUpload: () => finishUpload() };
  }

  const text = name => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) });

  test(`${platform}: paperclip pastes ordered paths, preserving mode, focus and failed-file boundaries`, async t => {
    const { page, button, pick, focused } = await fixture(t);
    await (await pick()).dispatchEvent("cancel");
    assert.ok(await focused());
    assert.deepEqual(await page.evaluate(() => [saves, keys]), [[], []]);
    await page.evaluate(() => mode(true));
    await page.locator(".xterm-rows").getByText("BRACKETED").waitFor();
    const bad = { name: "broken.heic", mimeType: "image/heic", buffer: Buffer.from("not HEIC") };
    const bmp = Buffer.from("424d3e0000000000000036000000280000000200000001000000010018000000000008000000000000000000000000000000000000000000ff00ff000000", "hex");
    await (await pick()).setInputFiles([{ name: "two pixels.bmp", mimeType: "image/bmp", buffer: bmp }, bad]);
    await page.waitForFunction(() => keys.length === 2);
    const photos = await page.evaluate(() => saves);
    assert.deepEqual(photos.map(s => s.name), ["two pixels.png", "broken.heic"]);
    assert.equal(Buffer.from(photos[0].data, "base64").subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(photos[1].data, bad.buffer.toString("base64"));
    await page.evaluate(() => mode(false));
    await page.locator(".xterm-rows").getByText("PLAIN").waitFor();
    await (await pick()).setInputFiles(["refused.txt", "unsafe.txt", "notes one.txt"].map(text));
    await page.getByRole("status").filter({ hasText: "fixture upload refused" }).waitFor();
    assert.ok(await focused());
    await page.keyboard.type("z");
    const sent = await page.evaluate(() => keys);
    assert.deepEqual(sent.flatMap(c => c.data), [...Buffer.from(
      "\x1b[200~/saved path/two pixels.png \x1b[201~\x1b[200~/saved path/broken.heic \x1b[201~/saved path/notes one.txt z")]);
    assert.ok(sent.every(c => c.instance === sent[0].instance));
    await button("Attach").tap();
    if (process.env.PANE_FILES_SHOT) await page.screenshot({ path: process.env.PANE_FILES_SHOT });
  });

  // UIKit restores the software keyboard through the accessory bridge: iPhone only. Android has no bridge and
  // refocuses the pane directly, which the else branch asserts.
  if (platform === "iPhone") test(`${platform}: native picker cancellation restores typing only to the same pane`, async t => {
    const { page, button, pick, focused } = await fixture(t);
    // A session that is not waiting opens with the keyboard down; this case starts with it up.
    await button("Show Keyboard").tap();
    await button("Hide Keyboard").waitFor();
    await page.evaluate(() => {
      window.attachmentFocusRequests = [];
      window.webkit = { messageHandlers: { moomuxTerminalAccessory: {
        postMessage: message => attachmentFocusRequests.push(message.restoreAttachmentFocus),
      } } };
    });
    const blur = () => page.locator(".xterm-helper-textarea").evaluate(el => el.blur());
    async function cancelPicker() {
      const input = await pick();
      await blur();
      await input.dispatchEvent("cancel");
      return page.evaluate(() => attachmentFocusRequests.at(-1));
    }
    const restore = token => page.evaluate(detail => {
      window.dispatchEvent(new CustomEvent("moomux-attachment-focus", { detail }));
    }, token);
    const token = await cancelPicker();
    assert.ok(token);
    assert.ok(!await focused());
    await restore(token);
    assert.ok(await focused());
    const stale = await cancelPicker();
    assert.notEqual(stale, token);
    await button("‹ Sessions").tap();
    await button("Second: working").tap();
    await blur();
    await restore(stale);
    assert.ok(!await focused());
    assert.deepEqual(await page.evaluate(() => [saves, keys]), [[], []]);
  });
  else test(`${platform}: picker cancellation refocuses the pane without a native bridge`, async t => {
    const { page, button, pick, focused } = await fixture(t);
    assert.equal(await page.evaluate(() => window.webkit), undefined);
    const blur = () => page.locator(".xterm-helper-textarea").evaluate(el => el.blur());
    await blur();
    await (await pick()).dispatchEvent("cancel");
    assert.ok(await focused());
    // Leaving the pane drops the picker, so a cancel cannot focus the next pane.
    await pick();
    await blur();
    await button("‹ Sessions").tap();
    await button("Second: working").tap();
    await blur();
    assert.equal(await page.locator("input[data-test-picker=open]").count(), 0);
    assert.ok(!await focused());
    assert.deepEqual(await page.evaluate(() => [saves, keys]), [[], []]);
  });

  test(`${platform}: a slow paperclip upload shows an uploading notice until the core replies`, async t => {
    const { page, pick, finishUpload } = await fixture(t);
    await (await pick()).setInputFiles([text("delayed.txt")]);
    await page.waitForFunction(() => saves.some(s => s.name === "delayed.txt"));
    const notice = page.locator("#notice");
    assert.equal(await notice.textContent(), "Uploading delayed.txt…");
    assert.equal(await notice.isHidden(), false);
    finishUpload();
    await notice.waitFor({ state: "hidden" });
  });

  for (const change of ["new session", "same session reattached", "stream replaced", "computer chooser", "computer replaced"]) {
    test(`${platform}: a delayed pane upload does not paste or upload remaining files after ${change}`, async t => {
      const { page, button, pick, trace, finishUpload } = await fixture(t);
      await (await pick()).setInputFiles([text("delayed.txt"), text("never.txt")]);
      await page.waitForFunction(() => saves.some(s => s.name === "delayed.txt"));
      if (change === "stream replaced") await page.evaluate(() => reconnect());
      else if (change.startsWith("computer")) {
        await button("More").tap();
        await page.locator("#pane-computer").tap();
        if (change === "computer replaced") {
          await page.getByLabel("Tailnet hostname").fill("replacement.invalid");
          await button("Save computer").tap();
          await button("replacement.invalid").tap();
          await button("First: working").tap();
          assert.equal(await page.evaluate(() => attaches.at(-1).host), "replacement.invalid");
        }
      }
      else {
        await button("‹ Sessions").tap();
        await button(`${change === "new session" ? "Second" : "First"}: working`).tap();
        assert.notEqual(...await page.evaluate(() => attaches.map(a => a.instance)));
      }
      finishUpload();
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.deepEqual(trace, { uploads: ["delayed.txt"], keys: [] });
    });
  }
}
