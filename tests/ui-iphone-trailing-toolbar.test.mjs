import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { appUrl, engine, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("phone list: quota, connection information and creation stay reachable across Watch updates", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, colorScheme: "light" });
  const { sessions, views } = demoBrowserFixture();
  const { usage, codex_usage } = JSON.parse(await readFile(new URL("./fixtures/apple-usage.json", import.meta.url)));
  await page.clock.install({ time: new Date("2026-09-30T19:24:00Z") });
  await page.addInitScript(() => {
    localStorage.setItem("host", "demo.invalid");
    localStorage.setItem("computer-name:demo.invalid", "Demo Mac");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.publish = args.snapshots.onmessage;
        return new Promise(() => {});
      }
      if (cmd === "session_action") return { cfg: { projects: { Moomux: {} } } };
      return [];
    } } };
  });
  // Safe-area insets come from CDP Emulation.setSafeAreaInsetsOverride; WebKit has no override, so
  // there the pill's top inset is not checked and the rest is.
  const safeArea = engine === "chromium";
  if (safeArea) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 62, bottom: 21 } });
  }
  await page.goto(appUrl);
  await page.waitForFunction(() => !!window.publish);
  const publish = data => page.evaluate(data => window.publish(data), data);
  const shot = async name => {
    if (process.env.PHONE_USAGE_EVIDENCE) await page.screenshot({ path: `${process.env.PHONE_USAGE_EVIDENCE}/${name}.png` });
  };
  await publish({ sessions, views, usage, codex_usage: { ...codex_usage, status: "ok",
    windows: [{ ...usage.windows[1], percent: 28 }] } });
  const summary = page.locator("#agent-usage summary");
  const status = page.getByRole("button", { name: "Connection issue", exact: true });
  const create = page.getByRole("button", { name: "New session", exact: true });
  assert.deepEqual(await summary.locator(".quota-agent").allInnerTexts(), ["5h 82%", "28%"]);
  assert.ok(await page.locator("#phone-connection").isHidden());
  const computer = page.locator(".phone-list #computer");
  for (const width of [402, 320]) {
    await page.setViewportSize({ width, height: 874 });
    const rect = await summary.boundingBox();
    const title = await computer.boundingBox();
    assert.ok(rect.x >= title.x + title.width && (!safeArea || rect.y >= 62 && rect.y <= 63) && rect.width >= 44 && rect.height >= 44, JSON.stringify(rect));
    assert.ok(rect.x + rect.width <= width);
    // Centred when a centred title clears the pill; otherwise it gives way (never overlaps, checked above).
    const fits = width / 2 + title.width / 2 <= rect.x;
    if (width === 402 && fits) assert.ok(Math.abs(title.x + title.width / 2 - width / 2) <= 1);
    assert.ok(await computer.evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  await page.setViewportSize({ width: 402, height: 874 });
  const bottom = await create.boundingBox();
  const search = await page.getByRole("searchbox").boundingBox();
  assert.ok(bottom.x >= search.x + search.width && bottom.y === search.y && bottom.width >= 44);
  await shot("populated");
  await summary.focus();
  await page.keyboard.press("Enter");
  await page.locator("#usage-detail").getByRole("button", { name: "Codex" }).click();
  assert.match(await page.locator("#usage-detail").innerText(), /Local tokens/);
  await shot("usage");
  await page.keyboard.press("Escape");
  assert.ok(await summary.evaluate(el => el === document.activeElement && !el.parentNode.open));
  await publish({ sessions, views });
  assert.ok(await summary.isHidden());
  await shot("older-core");
  await publish({ sessions: [], views: {} });
  await page.getByText("No sessions.", { exact: true }).waitFor();
  await shot("empty");
  await publish({ err: "unreachable" });
  assert.match(await page.locator("#status").innerText(), /unreachable/);
  assert.equal(await status.getAttribute("aria-expanded"), "true");
  assert.ok(await create.isDisabled());
  const issue = await status.boundingBox();
  const title = await computer.boundingBox();
  assert.ok(issue.y >= title.y + title.height);
  // Keyboard, not a click: WebKit (Safari, WKWebView) does not focus a clicked button, and the focus
  // hand-off on reconnect is for a keyboard user whose focus sits on the pill.
  await status.focus();
  await page.keyboard.press("Enter");
  assert.equal(await status.getAttribute("aria-expanded"), "false");
  await shot("offline");
  await publish({ sessions, views });
  assert.ok(await page.locator("#phone-connection").isHidden());
  assert.ok(await computer.evaluate(el => el === document.activeElement));
});
