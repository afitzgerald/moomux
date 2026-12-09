import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture, installDemoBrowser } from "./ui-demo-browser.mjs";

test("iPhone Actions restores terminal input within the dismissal event", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, hasTouch: true });
  await installDemoBrowser(page);
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="0"]').tap();
  const actions = page.locator("#manage");
  const sheet = page.locator("#manage-sheet");
  assert.equal(await actions.getAttribute("aria-label"), "More");
  for (const [event, key] of [["click", "x"], ["cancel", "z"], ["touchend", "s"]]) {
    await actions.tap();
    await sheet.waitFor();
    // Capture focus before the queued dialog "close" event can run.
    await sheet.evaluate((dialog, type) => {
      window.dismissalFocus = null;
      dialog.addEventListener(type, () => {
        window.dismissalFocus = !dialog.open && document.activeElement.matches(".xterm-helper-textarea");
      }, { once: true });
    }, event);
    if (event === "click") await sheet.getByRole("button", { name: "Done" }).dispatchEvent("click"); // hidden on touch
    else if (event === "cancel") await page.keyboard.press("Escape");
    else await sheet.locator(".manage-grabber").evaluate(grabber => {
      // A touch drag down from the grabber; the drawer (phone-drawer.js) dismisses past 120px.
      const box = grabber.getBoundingClientRect(), x = box.x + box.width / 2, top = box.y + box.height / 2;
      const touch = y => new Touch({ identifier: 1, target: grabber, clientX: x, clientY: y });
      const fire = (type, y) => grabber.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [touch(y)], changedTouches: [touch(y)],
      }));
      fire("touchstart", top);
      fire("touchmove", top + 150);
      fire("touchend", top + 150);
    });
    assert.equal(await page.evaluate(() => window.dismissalFocus), true);
    await page.keyboard.type(key);
  }
  await actions.tap();
  await sheet.getByRole("button", { name: "Kill tmux", exact: true }).tap();
  await page.locator(".pilot-confirm").getByRole("button", { name: "Cancel" }).tap();
  await sheet.getByRole("button", { name: "Done" }).dispatchEvent("click");
  assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
  await page.keyboard.type("c");
  await page.waitForFunction(() => calls.filter(c => c.method === "keys").flatMap(c => c.data).length >= 4);
  const traffic = await page.evaluate(() => calls.filter(c => ["attach", "detach", "keys"].includes(c.method)));
  assert.deepEqual(traffic.filter(c => c.method !== "keys").map(c => c.method), ["attach"]);
  assert.deepEqual(traffic.filter(c => c.method === "keys").flatMap(c => c.data), [120, 122, 115, 99]);
});

for (const platform of ["iPhone", "Android"]) test(`${platform} Session Actions groups live controls and keeps destructive requests behind confirmation`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: platform, viewport: { width: 320, height: 568 }, hasTouch: true });
  await page.addInitScript(fixture => {
    localStorage.setItem("host", "demo.invalid");
    window.mutations = [];
    let publish;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "take_pairing_links") return [];
      if (command === "watch") {
        publish = () => args.snapshots.onmessage(structuredClone(fixture));
        publish();
        return new Promise(() => {});
      }
      if (command === "attach") return new Promise(() => {});
      if (command !== "session_action") return;
      const { method, args: fields } = args.action;
      const session = fixture.sessions.find(s => s.id === fields?.id);
      if (method === "SetSessionProtected") {
        mutations.push([method, fields]);
        session.protected = fields.on;
        publish();
      }
      if (method === "KillTmux" || method === "DeleteSession") {
        mutations.push([method, fields]);
        if (method === "KillTmux") fixture.views[session.id].state = "parked";
        else fixture.sessions = fixture.sessions.filter(item => item !== session);
        publish();
        return {};
      }
      return fixture.git[session?.id]?.[method] || {};
    } } };
  }, demoBrowserFixture());
  await page.goto(appUrl);
  const row = id => page.locator(`.row[data-session-id="${id}"]`);
  await row("0").tap();
  const sheet = page.getByRole("dialog", { name: "Session Actions", exact: true });
  await page.getByRole("button", { name: "More", exact: true }).tap();
  const action = name => sheet.getByRole("button", { name, exact: true });
  await sheet.waitFor();
  assert.deepEqual(await sheet.getByRole("group", { name: "Terminal", exact: true }).getByRole("button").allTextContents(),
    ["New Session", "Browser", "Attach Files", "Details", "Detach from tmux"]);
  assert.ok(await sheet.getByRole("combobox", { name: "Text Size" }).isVisible());
  assert.deepEqual(await sheet.getByRole("group", { name: "Links" }).getByRole("button").allTextContents(), ["Pull Request"]);
  assert.equal(await action("Folder").getAttribute("aria-description"), "Current folder: None");
  await action("Folder").tap();
  assert.ok(await page.locator("#phone-folder-menu").getByRole("button", { name: "None", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await action("Tags…").tap();
  await page.locator("#cancel-session-edit").tap();

  const confirmation = page.locator("#action-confirmation .pilot-confirm");
  const stop = page.getByRole("dialog", { name: /^Kill tmux for / });
  await action("Protect from Deletion").tap();
  await action("Unprotect").waitFor();
  assert.ok(await action("Delete Session…").isDisabled());
  await action("Unprotect").tap();
  assert.ok(await action("Delete Session…").isEnabled());
  await action("Kill tmux").tap();
  await stop.getByText(/Attach starts it again/).waitFor();
  await stop.getByRole("button", { name: "Cancel" }).tap();
  await action("Delete Session…").tap();
  await confirmation.getByText(/2 changed files.*2 unpushed commits/).waitFor();
  await confirmation.getByRole("button", { name: "Cancel" }).tap();
  await action("Delete Session…").tap();
  await confirmation.getByText(/2 changed files.*2 unpushed commits/).waitFor();
  if (process.env.MOOMUX_CONFIRM_CAPTURE) await page.screenshot({
    path: `${process.env.MOOMUX_CONFIRM_CAPTURE}/${platform.toLowerCase()}-delete.png`,
  });
  await page.touchscreen.tap(6, 12);
  assert.ok(await confirmation.isVisible());
  await page.keyboard.press("Escape");
  await confirmation.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => mutations), [
    ["SetSessionProtected", { id: "0", on: true }],
    ["SetSessionProtected", { id: "0", on: false }],
  ]);
  // Scrolling the list never moves Done out of the short viewport.
  await action("Done").dispatchEvent("click"); // hidden on touch
  await page.getByRole("button", { name: "More", exact: true }).tap();
  await action("Kill tmux").tap();
  await confirmation.getByRole("button", { name: "Kill tmux", exact: true }).tap();
  await sheet.waitFor({ state: "hidden" });
  // Killing tmux ends the pane, which closes the terminal screen back to the list.
  await row("1").tap();
  await page.getByRole("button", { name: "More", exact: true }).tap();
  assert.ok(await sheet.getByRole("group", { name: "Links" }).isHidden());
  await action("Delete Session…").tap();
  await confirmation.getByText(/1 unpushed commit\b/).waitFor();
  await confirmation.getByRole("button", { name: "Delete Session", exact: true }).tap();
  await sheet.waitFor({ state: "hidden" });
  assert.deepEqual((await page.evaluate(() => mutations)).slice(-2), [
    ["KillTmux", { id: "0" }],
    ["DeleteSession", { id: "1" }],
  ]);
});
