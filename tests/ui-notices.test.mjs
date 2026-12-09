import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const message = "tmux session started in background — attach with: tmux attach -t swipe-fixture";

async function openTerminal(t, { userAgent, phone = false, native = false }) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent, hasTouch: phone, isMobile: phone, colorScheme: "dark",
    viewport: phone ? { width: 393, height: 852 } : { width: 1000, height: 650 },
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(({ phone, native }) => {
    window.moomuxDesktop = !phone;
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("macTerminalRenderer", native ? "native" : "web");
    if (native) {
      if (phone) {
        window.moomuxPhoneRefresh = true;
        localStorage.setItem("phoneUseGhostty", "true");
      }
      const inputEvent = phone ? "phone-ghostty-input" : "ghostty-input";
      const bridge = phone ? "moomuxPhoneGhostty" : "moomuxGhostty";
      window.nativeInput = (instance, data) => dispatchEvent(new CustomEvent(inputEvent, { detail: { instance, data } }));
      window.webkit = { messageHandlers: { [bridge]: { postMessage(message) {
        if (message.op === "open") queueMicrotask(() => nativeInput(message.instance, { cols: 80, rows: 24 }));
        if (message.op === "notice") window.nativeNotice = message;
      } } } };
    }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({
          sessions: [{ id: "swipe", name: "Swipe fixture", project: "Trial" }],
          views: { swipe: { state: "working" } },
        });
        return new Promise(() => {});
      }
      if (method === "attach") {
        window.emitNotice = text => args.streamNotice.onmessage(text);
        if (!native) args.bytes.onmessage(new TextEncoder().encode("Swipe fixture\r\n$ "));
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
    } } };
  }, { phone, native });
  await page.goto(appUrl);
  const row = page.locator('[data-session-id="swipe"].row');
  if (phone) await row.tap();
  else await row.click();
  await page.waitForFunction(() => window.emitNotice);
  return page;
}

const desktops = [
  ["Mac", "Macintosh"], ["Windows", "Windows NT 10.0"], ["Ubuntu", "X11; Linux x86_64"],
];
const cases = [...phoneUserAgents, ...desktops].map(([platform, userAgent]) => [platform, userAgent, false])
  .concat([["Mac native", "Macintosh", true], ["iPhone native", "iPhone", true]]);
for (const [platform, userAgent, native] of cases) {
  test(`${platform}: a passing notice is no toast and waits in Recent Messages`, async t => {
    const phone = phoneUserAgents.some(([, agent]) => agent === userAgent);
    const page = await openTerminal(t, { userAgent, phone, native });
    await page.evaluate(text => emitNotice(text), message);
    assert.equal(await page.getByText(message).count(), 0, "a notice must not show outside Recent Messages");
    assert.equal(await page.evaluate(() => window.nativeNotice), undefined, "no native toast either");

    if (phone) await page.getByRole("button", { name: "‹ Sessions" }).tap();
    await page.getByRole("button", { name: phone ? "List options" : "Workspace options" }).click();
    await page.getByRole("button", { name: "Recent Messages…" }).click();
    await page.getByRole("dialog", { name: "Recent Messages" }).getByText(message, { exact: true }).waitFor();
  });
}
