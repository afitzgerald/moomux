import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

function fixture(desktop) {
  window.moomuxDesktop = desktop;
  localStorage.setItem("host", "fixture.example");
  const sessions = ["First", "Second", "Parked", "Missing view"].map((name, id) =>
    ({ name, id: String(id), project: "Workspace" }));
  const snapshot = { sessions, views: {
    0: { state: "needs-input" }, 1: { state: "working" }, 2: { state: "parked" },
  } };
  window.streamEvents = [];
  window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
    if (method === "watch") {
      window.redraw = () => args.snapshots.onmessage(snapshot);
      window.redraw();
      return new Promise((_, reject) => { window.goOffline = reject; });
    }
    if (method === "take_pairing_links") return [];
    if (method === "attach") {
      window.streamEvents.push(`attach:${args.request.id}`);
      return new Promise(() => {});
    }
    if (method === "keys") window.lastKeys = args.data;
    if (method === "detach") window.streamEvents.push("detach");
  } } };
}

const desktops = ["Macintosh", "Windows", "Linux x86_64"];
for (const [platform, width] of [
  ["iPhone", 393], ["iPhone", 844], ["Android", 393], ...desktops.map(platform => [platform, 900]),
]) {
  test(`${platform} ${width}: select a session through the rendered UI`, async t => {
    const page = await browser.newPage({ userAgent: platform, viewport: { width, height: 780 } });
    t.after(() => page.close());
    await page.addInitScript(fixture, desktops.includes(platform));
    await page.goto(appUrl);
    const button = name => page.getByRole("button", { name, exact: true });
    const live = button("First: needs-input");
    const events = () => page.evaluate(() => window.streamEvents);
    if (platform === "iPhone" || platform === "Android") {
      await openPhoneRowDetails(page, "First");
      assert.ok(await button("Attach terminal").isVisible());
      await page.evaluate(() => window.redraw());
      assert.deepEqual(await events(), []);
      if (width === 393) await page.locator("#back").click();
      await live.click();
      await page.evaluate(() => window.redraw());
      assert.deepEqual(await events(), ["attach:0"]);
      if (width === 393) await page.locator("#back").click();
      else {
        // The wide phone layout keeps the list interactive alongside the terminal.
        await button("Actions for First").click();
        const actions = page.getByRole("menu", { name: "Actions for First", exact: true });
        await actions.getByRole("menuitem", { name: "Details", exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await actions.waitFor({ state: "hidden" });
        await openPhoneRowDetails(page, "First");
        assert.ok(await button("Attach terminal").isVisible());
      }
      for (const label of ["Parked: parked", "Missing view: unknown"]) {
        await button(label).click();
        assert.equal(await page.getByRole("button", { name: "Resume session", exact: true }).isVisible(),
          label === "Parked: parked");
        assert.ok(await button("Attach terminal").isHidden());
        if (width === 393) await page.locator("#back").click();
      }
      await page.evaluate(() => window.goOffline("offline"));
      await live.click();
      assert.ok(await page.locator("#attach").isHidden());
      assert.deepEqual(await events(), ["attach:0", "detach"]);
    } else {
      const sidebar = page.getByRole("button", { name: "Toggle session sidebar" });
      await sidebar.click();
      assert.equal(await live.isVisible(), false);
      await page.keyboard.press(platform === "Macintosh" ? "Meta+f" : "Control+f");
      assert.equal(await live.isVisible(), true);
      assert.equal(await page.locator("#search").evaluate(el => el === document.activeElement), true);
      await live.click();
      await page.getByRole("button", { name: "Info", exact: true }).click();
      await page.locator("#mac-inspector-fields").waitFor();
      if (platform !== "Macintosh") {
        assert.equal(await page.locator("#inspector-diff-tool").isVisible(), false);
        await page.locator(".xterm-helper-textarea").focus();
        await page.keyboard.press("Control+f");
        await page.waitForFunction(() => window.lastKeys?.[0] === 6);
      }
      await button("Second: working").click();
      await live.click();
      assert.deepEqual(await events(), ["attach:0", "attach:1"]);
    }
  });
}
