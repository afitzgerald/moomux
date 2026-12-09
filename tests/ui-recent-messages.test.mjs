import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

async function workspace(t, userAgent, saved) {
  const desktop = userAgent === "Macintosh";
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: desktop ? 1000 : 420, height: 820 } });
  await page.addInitScript(({ desktop, saved }) => {
    localStorage.setItem("host", "fixture.example");
    window.moomuxDesktop = desktop;
    window.violations = [];
    addEventListener("securitypolicyviolation", event => violations.push(event.violatedDirective));
    if (saved && !sessionStorage.getItem("moomuxRecentMessages"))
      sessionStorage.setItem("moomuxRecentMessages", JSON.stringify(saved));
    if (desktop) {
      localStorage.setItem("macTerminalRenderer", "native");
      window.nativeEvents = [];
      window.webkit = { messageHandlers: {
        moomuxSessionMenu: { postMessage(state) { window.nativeMenuState = state; } },
        moomuxGhostty: { postMessage(message) {
          nativeEvents.push(message);
          if (message.op === "open") queueMicrotask(() => dispatchEvent(new CustomEvent("ghostty-input", {
            detail: { instance: message.instance, data: { cols: 80, rows: 24 } },
          })));
        } },
      } };
    }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({
          sessions: [{ id: "s", name: "Trial", project: "Fixture", tmux_session: "trial" }],
          views: { s: { state: "working" } },
        });
        return new Promise(() => {});
      }
      if (method === "attach") {
        window.streamNotice = args.streamNotice.onmessage;
        return new Promise(() => {});
      }
      if (method === "session_action" && args.action.method === "Config")
        return { cfg: { projects: { Fixture: {} } } };
      if (method === "take_pairing_links") return [];
    } } };
  }, { desktop, saved });
  await gotoStoredApp(page, { csp: true });
  return page;
}

test("Recent Messages migrates and updates history under CSP while coordinating with native Ghostty", async t => {
  const time = "2026-12-06T16:00:00Z";
  const saved = Array.from({ length: 52 }, (_, index) => ({ time, message: `Previous message ${index + 1}` }));
  const page = await workspace(t, "Macintosh", [null, { time: "bad", message: "Invalid" }, ...saved]);
  const toast = page.locator("#notice");
  const history = page.getByRole("dialog", { name: "Recent Messages" });
  const done = history.getByRole("button", { name: "Done" });
  const messages = history.getByRole("list", { name: "Messages" }).locator("li p");
  const openFromMenu = async () => {
    await page.waitForFunction(() => nativeMenuState?.actions["recent-messages"]);
    assert.ok(await page.evaluate(() => moomuxSessionCommand("recent-messages", nativeMenuState.revision)));
    await history.waitFor();
  };
  const send = message => page.evaluate(message => streamNotice(message), message);
  await page.locator('#sessions [data-session-id="s"]').click();
  await page.waitForFunction(() => window.streamNotice);
  await page.clock.install();
  await openFromMenu();
  assert.deepEqual(await messages.allTextContents(), saved.slice(0, 50).map(({ message }) => message));
  assert.equal(await history.locator("time").first().getAttribute("datetime"), time);
  assert.ok(await done.evaluate(el => el === document.activeElement));
  await page.waitForFunction(() => nativeEvents.some(event => event.op === "modal" && event.blocked));

  const reconnecting = "Reconnected to the Fixture terminal.";
  await send(reconnecting);
  assert.equal(await messages.first().textContent(), reconnecting);
  assert.equal(await toast.getAttribute("data-native-notice"), "");
  assert.equal(await toast.evaluate(el => getComputedStyle(el).opacity), "1");
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "hidden" });
  await page.waitForFunction(() => nativeEvents.some(event => event.op === "show"));
  assert.equal(await toast.evaluate(el => getComputedStyle(el).opacity), "0");

  await page.clock.runFor(4000);
  const restored = "Terminal connection restored. Your session is still running.";
  await send(restored);
  await page.clock.runFor(2300);
  await toast.getByText(restored, { exact: true }).waitFor();
  await page.clock.runFor(3700);
  assert.ok(await toast.isHidden());
  assert.deepEqual(await page.evaluate(() => nativeEvents.filter(event => event.op === "notice").map(event => event.message)),
    [reconnecting, "", restored, ""]);
  await openFromMenu();
  assert.deepEqual(await messages.allTextContents(), [restored, reconnecting, ...saved.slice(0, 48).map(({ message }) => message)]);
  if (process.env.RECENT_MESSAGES_SHOT) await page.screenshot({ path: process.env.RECENT_MESSAGES_SHOT });
  await done.click();
  await history.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => violations), []);

  await page.reload();
  await openFromMenu();
  assert.equal(await messages.first().textContent(), restored);
  assert.equal(await messages.count(), 50);
});

for (const userAgent of ["Android", "iPad"]) test(`${userAgent} keeps its existing notice and history entry points`, async t => {
  const page = await workspace(t, userAgent);
  if (userAgent === "Android") {
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Recent Messages…" }).click();
    const history = page.getByRole("dialog", { name: "Recent Messages" });
    await history.getByText("No messages yet.").waitFor();
    await page.keyboard.press("Escape");
    await history.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "List options");
  } else {
    assert.ok(await page.locator("#recent-messages").isHidden());
  }
  await page.locator('#sessions [data-session-id="s"]').click();
  await page.waitForFunction(() => window.streamNotice);
  await page.evaluate(() => streamNotice("Terminal connection restored."));
  await page.getByRole("status").getByText("Terminal connection restored.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => violations), []);
});
