import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

export const appUrl = process.env.MOOMUX_DIST ? new URL(`file://${process.env.MOOMUX_DIST}/index.html`).href : new URL("../dist/index.html", import.meta.url).href;
const appConfig = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
export const appCsp = appConfig.app.security.csp;
export const appVersion = appConfig.version;
// Rendering follows the engine, not the OS (AGENTS.md). The suite runs once per engine:
// Chromium (WebView2, Android System WebView) and WebKit (WKWebView, WebKitGTK).
export const engine = process.env.MOOMUX_TEST_ENGINE || "chromium";
export const browserType = { chromium, webkit }[engine];
if (!browserType) throw new Error(`MOOMUX_TEST_ENGINE must be chromium or webkit, not "${engine}"`);
// Chromium uses the installed Chrome (or CHROME_BIN); WebKit uses Playwright's build
// (`npx playwright-core install webkit`).
export const launchOptions = engine === "webkit" ? {}
  : process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" };

// The phone UI is shared (docs/platform-parity.md): a test of shared phone behaviour runs once per entry.
export const androidUserAgent = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36";
export const phoneUserAgents = [["iPhone", "iPhone"], ["Android", androidUserAgent]];

// Passing messages are never toasts: they wait in Recent Messages, which keeps them in sessionStorage.
export async function waitForRecentMessage(page, text) {
  await page.waitForFunction(text => JSON.parse(sessionStorage.getItem("moomuxRecentMessages") || "[]")
    .some(entry => entry.message === text), text);
  assert.equal(await page.getByText(text, { exact: true }).evaluateAll(els => els.filter(el => el.checkVisibility()).length), 0,
    `"${text}" must not show as a toast`);
}

// A refusal is a modal alert on every platform: read the reason, then dismiss it.
export async function dismissRefusal(page, text) {
  const alert = page.getByRole("alertdialog");
  await alert.getByText(text).waitFor();
  const ok = alert.getByRole("button", { name: "OK" });
  // A touch page taps: a mouse click would also hover whatever sits under the button.
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await ok.tap();
  else await ok.click();
  await alert.waitFor({ state: "hidden" });
}

// localStorage persistence on file: URLs is browser-specific. Give reload
// tests an ordinary origin while fulfilling the real bundle entirely locally.
// `csp` serves the page under the app's real Content-Security-Policy from tauri.conf.json.
export async function gotoStoredApp(page, { csp = false } = {}) {
  if (process.env.MOOMUX_TEST_ORIGIN) {
    await page.goto(`${process.env.MOOMUX_TEST_ORIGIN}/index.html${csp ? "?csp" : ""}`);
    return;
  }
  // Focused `node --test` runs have no shared asset server.
  const origin = "https://moomux.test";
  // Serve every built file (bundle, fonts, About page) from the dist folder.
  await page.route(`${origin}/**`, route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    const headers = csp && name === "index.html" ? { "content-security-policy": appCsp } : {};
    return route.fulfill({ path: fileURLToPath(new URL(name, appUrl)), headers });
  });
  await page.goto(`${origin}/index.html`);
}

// Resolves once every animation under the element has finished (a no-op under reduced motion).
export const settled = locator => locator.evaluate(el =>
  Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished)));

// Running the UI suite needs no native app, SDK or emulator.
export async function launchBrowser({ firstLaunch = false, updated = false, swiftImport = false, showScrollbars = false } = {}) {
  // A shared browser keeps its own launch flags, so scrollbar captures launch their own.
  const browser = process.env.MOOMUX_TEST_BROWSER && !showScrollbars
    ? await browserType.connect(process.env.MOOMUX_TEST_BROWSER)
    : await browserType.launch({
      ...launchOptions,
      ...(showScrollbars && engine === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}),
    });
  return {
    close: () => browser.close(),
    contexts: () => browser.contexts(),
    async newPage(options) {
      // Menus and sheets animate open (glass-controls motion tokens). Reduced motion lands them at once,
      // so geometry checks see final positions; the package's own contracts cover the animation.
      const page = await browser.newPage({ reducedMotion: "reduce", ...options });
      // MOOMUX_CPU_THROTTLE=4 slows the page like a busy CI runner, to reproduce timing races.
      if (process.env.MOOMUX_CPU_THROTTLE && engine === "chromium") {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.MOOMUX_CPU_THROTTLE) });
      }
      // WebKit has TouchEvent but no Touch or TouchEvent constructor. Tests build touches in the
      // page, so give WebKit both: a real TouchEvent with the given touch lists.
      if (engine === "webkit") await page.addInitScript(() => {
        const list = touches => Object.assign([...touches], { item(i) { return this[i] ?? null; } });
        const Native = window.TouchEvent;
        window.Touch = function Touch({ identifier, target, clientX = 0, clientY = 0, pageX = clientX, pageY = clientY,
          screenX = clientX, screenY = clientY, radiusX = 1, radiusY = 1, rotationAngle = 0, force = 1 }) {
          return { identifier, target, clientX, clientY, pageX, pageY, screenX, screenY, radiusX, radiusY, rotationAngle, force };
        };
        window.TouchEvent = function TouchEvent(type, init = {}) {
          const event = document.createEvent("TouchEvent");
          event.initEvent(type, !!init.bubbles, !!init.cancelable);
          for (const name of ["touches", "targetTouches", "changedTouches"]) {
            Object.defineProperty(event, name, { value: list(init[name] ?? []) });
          }
          return event;
        };
        window.TouchEvent.prototype = Native.prototype;
        // touchscreen()'s touches have no active pointer, so capturing one throws NotFoundError.
        // Each touch already stays on its start target, which is what capture gives.
        const capture = Element.prototype.setPointerCapture;
        Element.prototype.setPointerCapture = function (id) {
          try { capture.call(this, id); } catch (error) { if (error.name !== "NotFoundError") throw error; }
        };
      });
      // Keep the suite off the network: the Mac update check sees no release.
      // A test's own route for the same URL is registered later, so it wins.
      await page.route("https://api.github.com/**", route => route.fulfill({ status: 404, body: "{}" }));
      // Other tests assert exact invoke lists; only the import tests want the one-time Swift read.
      if (!swiftImport) await page.addInitScript(() => {
        if (window === window.top && ["http:", "https:", "file:"].includes(location.protocol) &&
            !localStorage.getItem("swiftSettingsImported")) localStorage.setItem("swiftSettingsImported", "skip");
      });
      // What's New opens by itself after an update, never on a fresh install. By default its notes count
      // as read. `updated` is an install that last read an old version's notes, so they are due.
      // `firstLaunch` leaves storage as a fresh install has it.
      if (!firstLaunch) await page.addInitScript(version => {
        if (window !== window.top || !["http:", "https:", "file:"].includes(location.protocol)) return;
        if (!localStorage.getItem("WhatsNew.lastSeenVersion")) localStorage.setItem("WhatsNew.lastSeenVersion", version);
      }, updated ? "0.0.1" : appConfig.version);
      return page;
    },
  };
}

// In the app, AppKit owns ⌘H/⌘L and the zoom keys while Changes is open. Stand in
// for the native menu: validate through the bridge state, then route the command.
export function emulateMacMenuKeys(page) {
  return page.addInitScript(() => {
    window.webkit ??= { messageHandlers: {} };
    window.webkit.messageHandlers.moomuxSessionMenu ??= { postMessage(state) { window.menu = state; } };
    const keys = { h: "diff-file-previous", l: "diff-file-next", "=": "zoom-in", "+": "zoom-in", "-": "zoom-out", 0: "zoom-reset" };
    addEventListener("keydown", event => {
      const command = event.metaKey && !event.ctrlKey && !event.altKey && keys[event.key];
      if (!command || !document.querySelector("#desktop-changes[open]")) return;
      event.preventDefault();
      // The first call refreshes the published state, as menu validation does.
      if (!window.moomuxSessionCommand(command, window.menu?.revision, "")) {
        window.moomuxSessionCommand(command, window.menu?.revision, "");
      }
    }, true);
  });
}

// The desktop sidebar shows its search field behind Find (or ⌘F); the phones always show it.
export async function revealSearch(page) {
  // The field hides in a task after a click elsewhere; let that run before looking.
  await page.evaluate(() => new Promise(done => setTimeout(done)));
  if (await page.locator("#search").isVisible()) return;
  const find = page.locator("#mac-sidebar-find");
  if (await find.isVisible()) await find.click();
  await page.locator("#search").waitFor();
}

// The px size of an Apple text style (`-apple-system-<style>`) where the engine has them, otherwise
// `fallback`. On an iPhone WebKit follows the user's Text Size; Playwright's WebKit gives the macOS
// sizes (body 13px), which a page cannot change; Chromium has none.
export const textStyleSize = (page, style, fallback) => page.evaluate(([style, fallback]) => {
  if (!CSS.supports("font", `-apple-system-${style}`)) return fallback;
  const probe = document.body.appendChild(document.createElement("span"));
  probe.style.font = `-apple-system-${style}`;
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return size;
}, [style, fallback]);

// Skip reason for a test that needs a Chromium-only DevTools override with no WebKit equivalent
// (safe-area insets, IME composition, lifecycle states). Use as `{ skip: chromiumOnly("…") }`.
export const chromiumOnly = reason => engine === "webkit" && `Chromium only: ${reason}`;

// Touch input in the shape of CDP's Input.dispatchTouchEvent: `send(type, touchPoints, timestamp)`.
// touchStart and touchMove list every active point ({x, y, id?}); touchEnd and touchCancel end them all.
// Chromium sends real touches. WebKit has no touch API beyond a tap, so the page receives the same
// pointer and touch events, untrusted, with no browser default action (no native scroll, no click).
export async function touchscreen(page) {
  if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    return { send: (type, touchPoints = [], timestamp) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints, ...(timestamp === undefined ? {} : { timestamp }) }) };
  }
  return { send: (type, touchPoints = [], timestamp) => page.evaluate(([type, points, timestamp]) => {
    const active = window.__testTouches ??= new Map();
    const at = timestamp === undefined ? performance.now() : timestamp * 1000 - performance.timeOrigin;
    const touch = (id, p) => ({ identifier: id, target: p.target, clientX: p.x, clientY: p.y, pageX: p.x + scrollX,
      pageY: p.y + scrollY, screenX: p.x, screenY: p.y, radiusX: 1, radiusY: 1, rotationAngle: 0, force: 1 });
    const list = touches => Object.assign([...touches], { item(i) { return this[i] ?? null; } });
    const fire = (kind, changed) => {
      for (const [id, p] of changed) {
        const pointer = { start: "pointerdown", move: "pointermove", end: "pointerup", cancel: "pointercancel" }[kind];
        p.target.dispatchEvent(new PointerEvent(pointer, { bubbles: true, cancelable: true, composed: true,
          pointerId: id + 2, pointerType: "touch", isPrimary: id === [...active.keys()][0], clientX: p.x, clientY: p.y,
          button: kind === "move" ? -1 : 0, buttons: kind === "start" || kind === "move" ? 1 : 0 }));
      }
      const all = list([...active].map(([id, p]) => touch(id, p)));
      const byTarget = new Map();
      for (const [id, p] of changed) byTarget.set(p.target, [...(byTarget.get(p.target) ?? []), touch(id, p)]);
      for (const [target, touches] of byTarget) {
        const event = document.createEvent("TouchEvent");
        event.initEvent(`touch${kind}`, true, kind !== "cancel");
        Object.defineProperties(event, {
          touches: { value: kind === "end" || kind === "cancel" ? list(all.filter(t => !touches.some(c => c.identifier === t.identifier))) : all },
          changedTouches: { value: list(touches) },
          targetTouches: { value: list(all.filter(t => t.target === target)) },
          timeStamp: { value: at },
        });
        target.dispatchEvent(event);
      }
    };
    const next = new Map(points.map((p, i) => [p.id ?? i, p]));
    if (type === "touchStart" || type === "touchMove") {
      const started = [], moved = [];
      for (const [id, p] of next) {
        const old = active.get(id);
        const point = { x: p.x, y: p.y, target: old?.target ?? document.elementFromPoint(p.x, p.y) ?? document.body };
        if (!old) started.push([id, point]); else if (old.x !== p.x || old.y !== p.y) moved.push([id, point]);
        active.set(id, point);
      }
      if (moved.length) fire("move", moved);
      for (const one of started) fire("start", [one]);
      return;
    }
    const ended = [...active];
    const kind = type === "touchCancel" ? "cancel" : "end";
    fire(kind, ended);
    active.clear();
  }, [type, touchPoints, timestamp]) };
}

// Voice input: a fake microphone and recorder stand in for getUserMedia and
// MediaRecorder; each recording is the bytes "clip".
export const fakeMic = (page, refuse) => page.evaluate(refuse => {
  window.mic = { opened: 0, closed: 0, recording: false };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { async getUserMedia() {
    if (refuse) throw new DOMException("Permission denied", refuse);
    window.mic.opened++;
    return { getTracks: () => [{ stop: () => window.mic.closed++ }] };
  } } });
  window.MediaRecorder = class {
    mimeType = "audio/webm";
    start() { window.mic.recording = true; }
    stop() {
      window.mic.recording = false;
      this.ondataavailable?.({ data: new Blob(["clip"], { type: this.mimeType }) });
      this.onstop?.();
    }
  };
}, refuse);
