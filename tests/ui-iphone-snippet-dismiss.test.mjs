import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  async function openEditor(t, snippets = [{ id: "first", text: "first", submit: true }]) {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    });
    await page.addInitScript(snippets => {
      localStorage.setItem("host", "fixture.example");
      localStorage.setItem("snippets", JSON.stringify(snippets));
      window.violations = [];
      window.addEventListener("securitypolicyviolation", event => {
        violations.push([event.violatedDirective, event.blockedURI]);
      });
      window.sent = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") args.snapshots.onmessage({
          sessions: [{ id: "0", name: "Trial", project: "Test" }], views: { 0: { state: "working" } },
        });
        if (method === "take_pairing_links") return [];
        if (method === "attach") return new Promise(() => {});
        if (method === "keys") sent.push(...args.data);
      } } };
    }, snippets);
    await gotoStoredApp(page, { csp: true });
    const assertCsp = () => page.evaluate(() => violations).then(list => assert.deepEqual(list, []));
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Trial: working").tap();
    await button("Snippets").tap();
    await button("Edit Snippets…").tap();
    const dialog = page.getByRole("dialog", { name: "Snippets" });
    return { page, button, dialog, assertCsp };
  }

  test(`${platform} snippet editor saves a downward dismissal without sending input`, async t => {
    const { page, button, dialog } = await openEditor(t);
    await dialog.getByLabel("Text", { exact: true }).fill("keep ");
    await button("Send Return").tap();
    const cdp = await page.context().newCDPSession(page);
    const { x, y } = await dialog.locator("header strong").boundingBox();
    async function swipe(dx, dy) {
      for (const [type, touchPoints] of [
        ["touchStart", [{ x: x + 10, y: y + 8 }]],
        ["touchMove", [{ x: x + 10 + dx, y: y + 8 + dy }]],
        ["touchEnd", []],
      ]) await cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    }
    await swipe(65, 6);
    assert.ok(await dialog.isVisible(), "A sideways gesture should not dismiss the editor");
    await swipe(3, 85);
    assert.ok(await dialog.isHidden(), "A downward header swipe should dismiss the editor");
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("snippets"))),
      [{ id: "first", text: "keep ", submit: false }]);
    assert.deepEqual(await page.evaluate(() => sent), []);
    assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
    await button("Snippets").tap();
    await button("keep…").tap();
    assert.deepEqual(await page.evaluate(() => sent), [...Buffer.from("keep ")]);
  });

  test(`${platform} snippet manager: add, drag to reorder, delete, and confirm or cancel restore`, async t => {
    const { page, button, dialog, assertCsp } = await openEditor(t);
    const inputs = dialog.getByRole("textbox", { name: "Text" });
    const values = () => inputs.evaluateAll(fields => fields.map(field => field.value));
    for (const name of ["second", "third"]) {
      await button("Add Snippet").tap();
      await inputs.last().fill(name);
    }
    await button("Send Return").last().tap();
    const grips = dialog.getByTitle("Drag to reorder");
    assert.equal(await grips.count(), 3, "Each snippet should have a reorder grip");
    const cdp = await page.context().newCDPSession(page);
    async function drag(from, to, finish) {
      const start = await grips.nth(from).boundingBox();
      const end = await grips.nth(to).boundingBox();
      for (const [type, touchPoints] of [
        ["touchStart", [{ x: start.x + start.width / 2, y: start.y + start.height / 2 }]],
        ["touchMove", [{ x: end.x + end.width / 2, y: end.y + end.height / 2 }]],
        [finish, []],
      ]) await cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    }
    await drag(2, 0, "touchCancel");
    assert.deepEqual(await values(), ["first", "second", "third"]);
    await drag(0, 2, "touchEnd");
    assert.deepEqual(await values(), ["second", "third", "first"]);
    await drag(1, 0, "touchEnd");
    await button("Delete snippet").nth(1).tap();
    const restore = dialog.getByRole("button", { name: "Restore Defaults", exact: true });
    const confirm = page.getByRole("dialog", { name: "Restore Defaults", exact: true });
    await restore.tap();
    const cancel = confirm.getByRole("button", { name: "Cancel", exact: true });
    await cancel.waitFor();
    if (process.env.PROMPT_SNIPPET_SHOTS) await page.screenshot({
      path: `${process.env.PROMPT_SNIPPET_SHOTS}/${platform.toLowerCase()}-terminal-restore.png`,
    });
    await cancel.tap();
    await confirm.waitFor({ state: "hidden" });
    assert.ok(await restore.evaluate(el => document.activeElement === el));
    assert.deepEqual(await values(), ["third", "first"]);
    await button("Done").tap();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("snippets")));
    assert.deepEqual(saved.map(({ text, submit }) => [text, submit]), [["third", false], ["first", true]]);
    assert.equal(saved[1].id, "first");
    await button("Snippets").tap();
    assert.deepEqual(await page.locator(".snippet-menu button").allTextContents(), ["third", "first", "Edit Snippets…"]);
    await button("Edit Snippets…").tap();
    await button("Delete snippet").first().tap();
    await button("Delete snippet").first().tap();
    await button("Done").tap();
    await button("Snippets").tap();
    assert.deepEqual(await page.locator(".snippet-menu button").allTextContents(), ["Edit Snippets…"]);
    await button("Edit Snippets…").tap();
    await restore.tap();
    await confirm.getByRole("button", { name: "Restore Defaults", exact: true }).tap();
    await confirm.waitFor({ state: "hidden" });
    await button("Done").tap();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("snippets")).map(s => s.text)),
      ["/clear", "/compact", "/model", "/kill", "/tag", "/reseed", "/spawn ", "y", "continue"]);
    assert.deepEqual(await page.evaluate(() => sent), []);
    await assertCsp();
  });

  test(`${platform} snippet drag can reach rows initially outside the sheet viewport`, async t => {
    const snippets = Array.from({ length: 24 }, (_, i) => ({ id: String(i), text: `entry ${i}`, submit: true }));
    const { page, dialog } = await openEditor(t, snippets);
    const grip = dialog.getByTitle("Drag to reorder").first();
    await grip.scrollIntoViewIfNeeded();
    const start = await grip.boundingBox();
    const bounds = await dialog.boundingBox();
    const x = start.x + start.width / 2;
    const edge = bounds.y + bounds.height - 12;
    const inputs = dialog.getByRole("textbox", { name: "Text" });
    const target = inputs.nth(18);
    assert.ok((await target.boundingBox()).y > edge);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: start.y + start.height / 2 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: edge }] });
    await page.waitForFunction(() => document.querySelector(".snippet-editor[open]").scrollTop > 340);
    const row = await target.boundingBox();
    const y = row.y + row.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const destination = await page.locator('.snippet-rows [data-drop="after"] input').inputValue();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const order = await inputs.evaluateAll(fields => fields.map(field => field.value));
    assert.ok(order.indexOf(destination) > 0);
    assert.equal(order[order.indexOf(destination) + 1], "entry 0");
  });

  test(`${platform} snippet editor has the @ skill toggle and saves each edit immediately`, async t => {
    const { page, button, dialog } = await openEditor(t, [{ id: "a", text: "/kill", submit: true }]);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("snippets")));
    const at = dialog.getByRole("button", { name: "Use agent’s skill prefix" });
    assert.equal(await at.getAttribute("aria-pressed"), "true", "moomux's own skills start on");
    await at.tap();
    assert.equal(await at.getAttribute("aria-pressed"), "false");
    assert.deepEqual(await stored(), [{ id: "a", text: "/kill", submit: true, skill: false }]);
    await button("Send Return").tap();
    await dialog.getByLabel("Text", { exact: true }).fill("/kill now");
    assert.deepEqual(await stored(), [{ id: "a", text: "/kill now", submit: false, skill: false }],
      "saved before the sheet is closed");
  });
}
