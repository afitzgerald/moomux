import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

export const appUrl = process.env.MOOMUX_DIST ? new URL(`file://${process.env.MOOMUX_DIST}/index.html`).href : new URL("../dist/index.html", import.meta.url).href;
const appConfig = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url)));
export const appCsp = appConfig.app.security.csp;
export const appVersion = appConfig.version;
export const chromeLaunchOptions = process.env.CHROME_BIN
  ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" };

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

// Use an installed browser; running the UI suite needs no native app, SDK,
// emulator, or downloaded Playwright browser.
export async function launchBrowser({ firstLaunch = false, swiftImport = false, showScrollbars = false } = {}) {
  // A shared browser keeps its own launch flags, so scrollbar captures launch their own.
  const browser = process.env.MOOMUX_TEST_BROWSER && !showScrollbars
    ? await chromium.connect(process.env.MOOMUX_TEST_BROWSER)
    : await chromium.launch({
      ...chromeLaunchOptions,
      ...(showScrollbars ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}),
    });
  return {
    close: () => browser.close(),
    contexts: () => browser.contexts(),
    async newPage(options) {
      // Menus and sheets animate open (glass-controls motion tokens). Reduced motion lands them at once,
      // so geometry checks see final positions; the package's own contracts cover the animation.
      const page = await browser.newPage({ reducedMotion: "reduce", ...options });
      // MOOMUX_CPU_THROTTLE=4 slows the page like a busy CI runner, to reproduce timing races.
      if (process.env.MOOMUX_CPU_THROTTLE) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.MOOMUX_CPU_THROTTLE) });
      }
      // Keep the suite off the network: the Mac update check sees no release.
      // A test's own route for the same URL is registered later, so it wins.
      await page.route("https://api.github.com/**", route => route.fulfill({ status: 404, body: "{}" }));
      // Other tests assert exact invoke lists; only the import tests want the one-time Swift read.
      if (!swiftImport) await page.addInitScript(() => {
        if (window === window.top && ["http:", "https:", "file:"].includes(location.protocol) &&
            !localStorage.getItem("swiftSettingsImported")) localStorage.setItem("swiftSettingsImported", "skip");
      });
      if (!firstLaunch) await page.addInitScript(version => {
        if (window !== window.top || !["http:", "https:", "file:"].includes(location.protocol)) return;
        if (!localStorage.getItem("WhatsNew.lastSeenVersion")) localStorage.setItem("WhatsNew.lastSeenVersion", version);
      }, appConfig.version);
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
