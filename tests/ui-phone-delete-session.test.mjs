import assert from "node:assert/strict";
import test from "node:test";
import { androidUserAgent, appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

// Delete stops tmux before it replies, so the open pane's reconnect fails with
// "not live" mid-delete. That must not raise an alert that pins the phone on the
// deleted session.
for (const [phone, userAgent] of [["iPhone", "iPhone"], ["Android", androidUserAgent]]) {
  test(`${phone} delete leaves the session without a "not live" alert`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
    await page.addInitScript(fixture => {
      localStorage.setItem("host", "demo.invalid");
      window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage({ data: "[]" })); } };
      let publish, dropPane;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "take_pairing_links") return [];
        if (command === "watch") {
          publish = () => args.snapshots.onmessage(structuredClone(fixture));
          publish();
          return new Promise(() => {});
        }
        if (command === "attach") return new Promise((_, reject) => { dropPane = reject; });
        if (command !== "session_action") return;
        const { method, args: fields } = args.action;
        if (method === "DeleteSession") {
          // The reconnect's refusal lands before the Watch reports the stopped tmux.
          dropPane(`session "${fields.id}" is not live`);
          await new Promise(resolve => setTimeout(resolve, 50));
          fixture.views[fields.id].state = "parked";
          publish();
          await new Promise(resolve => setTimeout(resolve, 300)); // worktree removal
          fixture.sessions = fixture.sessions.filter(s => s.id !== fields.id);
          publish();
          return {};
        }
        return fixture.git[fields?.id]?.[method] || {};
      } } };
    }, demoBrowserFixture());
    await page.goto(appUrl);
    await page.locator('.row[data-session-id="1"]').tap();
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await page.getByRole("button", { name: "Delete Session…", exact: true }).tap();
    const confirmation = page.locator("#action-confirmation");
    await confirmation.getByText(/unpushed commit/).waitFor();
    await confirmation.getByRole("button", { name: "Delete Session", exact: true }).tap();
    await page.waitForFunction(() => !document.body.classList.contains("selected"));
    assert.equal(await page.locator(".refusal-alert").evaluate(d => d.open), false);
    assert.equal(await page.locator('.row[data-session-id="1"]').count(), 0);
  });
}
