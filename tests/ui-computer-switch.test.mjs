import assert from "node:assert/strict";
import { test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

test("failed switch preserves the active computer through cancel and retry", { timeout: 30000 }, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Windows" });
  const oldHost = "old.example";
  const target = "next.example";
  const calls = [];
  let signalFirstSwitch;
  const firstSwitch = new Promise(resolve => { signalFirstSwitch = resolve; });
  let failNextSwitch = true;
  await page.exposeFunction("connectFixture", (command, host, restoring) => {
    calls.push([command, host, restoring]);
    if (command === "switch_computer" && host === target && !restoring && failNextSwitch) {
      failNextSwitch = false;
      return new Promise((_, reject) => { signalFirstSwitch(reject); });
    }
  });
  await page.addInitScript(({ oldHost, target }) => {
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = false;
    if (!localStorage.getItem("host")) {
      localStorage.setItem("host", oldHost);
      localStorage.setItem("computers", JSON.stringify([oldHost, target]));
    }
    window.__TAURI__ = { core: {
      Channel: class {},
      async invoke(command, args) {
        if (command !== "switch_computer" && command !== "watch") return;
        await window.connectFixture(command, args.host, Boolean(args.restoring));
        if (command === "watch") args.snapshots.onmessage({ sessions: [], views: {} });
      },
    } };
  }, { oldHost, target });
  await gotoStoredApp(page);
  // Desktop hides the footer status once connected; it stays in the DOM.
  const statusFor = host => ({ waitFor: () => page.locator("#status", { hasText: `${host} · 0 sessions` }).waitFor({ state: "attached" }) });
  // Desktop keeps Choose computer inside the workspace options menu.
  const openChooser = async () => {
    await page.locator("#mac-workspace-options").click();
    await page.locator("#computer").click();
  };
  const chooser = page.locator("#chooser");
  const targetRow = chooser.getByRole("button", { name: target, exact: true });
  await statusFor(oldHost).waitFor();
  await openChooser();
  await targetRow.click();
  const rejectFirstSwitch = await firstSwitch;
  assert.equal(await chooser.locator("#cancel").isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await chooser.isVisible(), true);

  const alertHandled = page.waitForEvent("dialog").then(async dialog => {
    const message = dialog.message();
    await dialog.dismiss();
    return message;
  });
  rejectFirstSwitch(new Error("fixture connection refused"));
  assert.match(await alertHandled, /Could not switch computer: .*fixture connection refused/);
  assert.equal(await page.evaluate(() => localStorage.getItem("host")), oldHost);
  assert.equal(await chooser.locator("[aria-current=true]").textContent(), oldHost);
  await chooser.locator("#cancel").click();
  await chooser.waitFor({ state: "hidden" });
  await statusFor(oldHost).waitFor();
  await openChooser();
  await targetRow.click();
  await statusFor(target).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("host")), target);
  assert.equal(await chooser.isVisible(), false);
  assert.deepEqual(calls, [
    ["switch_computer", oldHost, true],
    ["watch", oldHost, false],
    ["switch_computer", target, false], // failed
    ["switch_computer", target, false], // retry
    ["switch_computer", target, true],  // restore after reload
    ["watch", target, false],
  ]);
});
