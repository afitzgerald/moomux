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
        if (message.op === "notice" && message.message) window.nativeNotice = message;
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
for (const [platform, userAgent] of [...phoneUserAgents, ...desktops]) {
  test(`${platform}: swipe away a notice and find it in Recent Messages`, async t => {
    const phone = phoneUserAgents.some(([name]) => name === platform);
    const page = await openTerminal(t, { userAgent, phone });
    const notice = page.getByRole("status").filter({ hasText: message });
    await page.clock.install();
    await page.evaluate(text => emitNotice(text), message);
    await notice.waitFor();
    if (phone) {
      const bar = page.getByRole("group", { name: "Terminal keys" });
      for (const height of [852, 525, 852]) {
        await page.evaluate(height => {
          Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
          visualViewport.dispatchEvent(new Event("resize"));
        }, height);
        const banner = await notice.boundingBox();
        const accessory = await bar.boundingBox();
        assert.ok(banner.y + banner.height <= accessory.y - 8,
          "The notice must stay above the keyboard attachment as the viewport changes");
        assert.ok(accessory.y + accessory.height <= height,
          "The keyboard attachment must stay inside the visible viewport");
      }
    }
    const box = await notice.boundingBox();
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const touch = phone && await page.context().newCDPSession(page);
    const move = async (type, dx = 0, dy = 0) => {
      if (touch) return touch.send("Input.dispatchTouchEvent", {
        type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x: x + dx, y: y + dy }],
      });
      await page.mouse.move(x + dx, y + dy);
      if (type === "touchStart") await page.mouse.down();
      if (type === "touchEnd") await page.mouse.up();
    };

    await move("touchStart");
    await move("touchMove", -4, -50);
    await move("touchEnd", -4, -50);
    assert.ok(await notice.isVisible());

    if (touch) {
      await move("touchStart");
      await move("touchMove", -50);
      await move("touchCancel");
      assert.ok(await notice.isVisible());
    }

    await move("touchStart");
    await move("touchMove", -38);
    assert.equal(Math.round((await notice.boundingBox()).x - box.x), -38);
    const evidence = process.env.NOTICE_SWIPE_EVIDENCE;
    if (evidence) await page.screenshot({ path: `${evidence}/swipe-${platform.toLowerCase()}.png` });
    await move("touchMove", -70);
    await move("touchEnd", -70);
    await notice.waitFor({ state: "hidden" });

    if (!phone) {
      const wheelNotice = page.getByText("Trackpad notice", { exact: true });
      await page.evaluate(() => emitNotice("Trackpad notice"));
      await wheelNotice.hover();
      await page.mouse.wheel(70, 0);
      await wheelNotice.waitFor({ state: "hidden" });
    }

    if (phone) await page.getByRole("button", { name: "‹ Sessions" }).tap();
    await page.getByRole("button", { name: phone ? "List options" : "Workspace options" }).click();
    await page.getByRole("button", { name: "Recent Messages…" }).click();
    await page.getByRole("dialog", { name: "Recent Messages" }).getByText(message, { exact: true }).waitFor();
  });
}

for (const [platform, userAgent] of [["Mac", "Macintosh"], ["iPhone", "iPhone"]]) {
  test(`${platform}: a native swipe dismisses only the notice that received it`, async t => {
    const phone = platform === "iPhone";
    const page = await openTerminal(t, { userAgent, phone, native: true });
    await page.evaluate(text => emitNotice(text), message);
    await page.waitForFunction(() => window.nativeNotice);
    await page.evaluate(() => {
      const previous = nativeNotice;
      emitNotice("A newer notice");
      nativeInput(previous.instance, { noticeDismissed: previous.noticeID });
    });
    const notice = page.locator("#notice");
    assert.equal(await notice.textContent(), "A newer notice");
    assert.equal(await notice.getAttribute("data-native-notice"), "");
    assert.ok(await notice.isVisible());
    if (phone) assert.ok(await page.evaluate(() => nativeNotice.rect.width > 0 && nativeNotice.rect.height > 0));
    await page.evaluate(() => nativeInput(nativeNotice.instance, { noticeDismissed: nativeNotice.noticeID }));
    await notice.waitFor({ state: "hidden" });
  });
}

test("iPhone: the native notice rect is the new text's box, measured after it renders", async t => {
  const page = await openTerminal(t, { userAgent: "iPhone", phone: true, native: true });
  await page.evaluate(text => emitNotice(text), message);
  await page.waitForFunction(() => window.nativeNotice);
  const { rect, box } = await page.evaluate(() => {
    const { x, y, width, height } = document.querySelector("#notice").getBoundingClientRect();
    return { rect: nativeNotice.rect, box: { x, y, width, height } };
  });
  assert.ok(rect.width > 0 && rect.height > 0);
  assert.deepEqual({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }, box);
});
