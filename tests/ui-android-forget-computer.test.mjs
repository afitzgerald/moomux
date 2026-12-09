import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

test("Android forget confirms the specific endpoint once and ignores a replaced row", { timeout: 60000 }, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Android", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
  });
  const active = "machine.example";
  const inactive = "machine.example:8765";
  await page.addInitScript(({ active, inactive }) => {
    localStorage.setItem("host", active);
    localStorage.setItem("computers", JSON.stringify([active, inactive]));
    localStorage.setItem(`computer-nickname:${active}`, "Studio");
    localStorage.setItem(`computer-nickname:${inactive}`, "Studio");
    window.fixtureCalls = [];
    // Forgetting a computer also drops its in-app browser data, through MainActivity's bridge.
    window.moomuxAndroidTerminalPreview = { postMessage(data) {
      const { id } = JSON.parse(data);
      queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
    } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      window.fixtureCalls.push(command);
      if (command === "watch") args.snapshots.onmessage({ sessions: [], views: {} });
    } } };
  }, { active, inactive });
  await gotoStoredApp(page, { csp: true });
  await page.locator("#computer").tap();
  await page.getByRole("menuitem", { name: "Manage Computers…" }).tap();
  const chooser = page.locator("#chooser");
  const trigger = chooser.getByRole("button", { name: `Forget Studio (${inactive})`, exact: true });
  const confirmation = chooser.getByRole("dialog", { name: `Forget Studio (${inactive})?`, exact: true });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.computers));

  await trigger.tap();
  const forget = confirmation.getByRole("button", { name: "Forget", exact: true });
  await forget.waitFor();
  assert.equal(await confirmation.getByText("Enter its address again to add it back.").isVisible(), true);
  assert.equal(await confirmation.evaluate(el => el.classList.contains("pilot-confirm-mobile")), true);
  await page.keyboard.press("Escape");
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  assert.deepEqual(await saved(), [active, inactive]);

  // Send a second activation in the same tick, before the adapter finishes opening.
  await trigger.evaluate(button => {
    button.click();
    button.click();
  });
  await forget.waitFor();
  assert.equal(await chooser.locator("[data-pilot-confirm-accept]").count(), 1);
  await forget.evaluate(button => {
    button.click();
    button.click();
  });
  await chooser.locator(`[data-host="${inactive}"]`).waitFor({ state: "detached" });
  assert.deepEqual(await saved(), [active]);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), `computer-nickname:${active}`), "Studio");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), `computer-nickname:${inactive}`), null);
  assert.equal(await page.evaluate(() => fixtureCalls.filter(call => call === "switch_computer").length), 1);

  const activeLabel = `Forget Studio (${active})`;
  await chooser.getByRole("button", { name: activeLabel, exact: true }).tap();
  const activeConfirmation = chooser.getByRole("dialog", { name: `${activeLabel}?`, exact: true });
  const accept = activeConfirmation.getByRole("button", { name: "Forget", exact: true });
  await accept.waitFor();
  // Simulate a list redraw invalidating the captured row while the question is open.
  await chooser.locator(".saved-computer").evaluate(row => row.replaceWith(row.cloneNode(true)));
  await accept.tap();
  await activeConfirmation.waitFor({ state: "hidden" });
  assert.deepEqual(await saved(), [active]);
  assert.equal(await page.evaluate(() => fixtureCalls.filter(call => call === "switch_computer").length), 1);
  assert.equal(await chooser.locator(`[data-host="${active}"]`).evaluate(el => el === document.activeElement), true);
});
