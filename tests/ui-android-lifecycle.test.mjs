import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { androidUserAgent, appUrl, launchBrowser } from "./ui-browser.mjs";

test("Android terminal retains input and grid across viewport and visibility changes", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const viewport = { width: 412, height: 915 };
  const page = await browser.newPage({ viewport, userAgent: androidUserAgent });
  const { version } = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
  await page.addInitScript(version => {
    localStorage.setItem("host", "disposable");
    // As launchBrowser() does: the release-notes sheet would cover the session list.
    localStorage.setItem("WhatsNew.lastSeenVersion", version);
    window.calls = [];
    window.visibility = [];
    window.moomuxAndroidAppearance = {
      postMessage(message) {
        if (message === "subscribe") this.onmessage({ data: "light" });
      },
    };
    document.addEventListener("visibilitychange", () => visibility.push(document.visibilityState));
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "0", project: "Test", name: "Lifecycle" }],
        views: { "0": { state: "working" } },
      });
      if (method === "attach") {
        calls.push({ method, ...args.request });
        return new Promise(() => {});
      }
      if (["keys", "resize", "detach"].includes(method)) calls.push({ method, ...args });
    } } };
  }, version);
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Lifecycle: working" }).click();
  await page.waitForFunction(() => calls.some(c => c.method === "attach"));
  const initial = await page.evaluate(() => calls.find(c => c.method === "attach"));
  await page.keyboard.type("before");
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lightSurface = await background();
  await page.evaluate(() => window.moomuxAndroidAppearance.onmessage({ data: "dark" }));
  assert.equal(await page.locator("html").getAttribute("data-android-theme"), "dark");
  assert.notEqual(await background(), lightSurface);
  await page.evaluate(() => window.moomuxAndroidAppearance.onmessage({ data: "light" }));
  assert.equal(await background(), lightSurface);
  await page.setViewportSize({ ...viewport, height: 560 });
  await page.waitForFunction(rows => calls.at(-1)?.rows < rows, initial.rows);
  // Headless engines keep tabs visible, so deliver the browser's visibility transition.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.visibilityState;
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.setViewportSize(viewport);
  await page.waitForFunction(rows => calls.at(-1)?.rows === rows, initial.rows);
  // Android's edge-to-edge WebView leaves the layout viewport full-height
  // when Gboard opens. Only the visual viewport reports the occlusion.
  async function keyboardViewport(height) {
    return page.evaluate(height => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
      visualViewport.dispatchEvent(new Event("resize"));
      return { layout: innerHeight, bottom: document.querySelector(".terminal-surface").getBoundingClientRect().bottom };
    }, height);
  }
  const occluded = await keyboardViewport(578);
  assert.equal(occluded.layout, viewport.height);
  assert.ok(occluded.bottom <= 578, `Terminal extends below keyboard top: ${occluded.bottom} > 578`);
  await page.waitForFunction(rows => calls.at(-1)?.rows < rows, initial.rows);
  await keyboardViewport(viewport.height);
  await page.waitForFunction(rows => calls.at(-1)?.rows === rows, initial.rows);
  await page.keyboard.type("after");
  const evidence = await page.evaluate(() => ({ calls, visibility }));
  assert.deepEqual(evidence.visibility.slice(-2), ["hidden", "visible"]);
  assert.equal(evidence.calls.filter(c => c.method === "attach").length, 1);
  assert.ok(evidence.calls.every(c => c.instance === initial.instance && c.method !== "detach"));
  assert.ok(evidence.calls.filter(c => c.method === "resize").every(c => c.cols === initial.cols && c.rows > 0));
  assert.deepEqual(evidence.calls.flatMap(c => c.data || []), [...Buffer.from("beforeafter")]);
});
