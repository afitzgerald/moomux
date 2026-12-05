// Run with node tests/windows_release.mjs <path-to-installed-exe> on Windows.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { chromium } from "playwright-core";

const { positionals: [binary], values: { remote } } = parseArgs({
  allowPositionals: true,
  options: { remote: { type: "string" } },
});
assert.ok(process.platform === "win32" && binary, "Pass the installed Moomux executable on Windows");

async function loopbackPort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await promisify(server.close.bind(server))();
  return port;
}

async function connectWebView(app, endpoint) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    assert.equal(app.exitCode, null, "Moomux exited before its WebView started");
    const ready = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(1000) })
      .then(reply => reply.ok, () => false);
    if (ready) return chromium.connectOverCDP(endpoint, { timeout: 10_000, noDefaults: true });
    await delay(200);
  }
  throw Error("Timed out waiting for WebView2");
}

const expected = `Moomux clipboard ✓ ${randomUUID()}`;
const profile = await mkdtemp(path.join(os.tmpdir(), "moomux-release-"));
const port = await loopbackPort();
let core, trace, app, browser;
try {
  let address = remote;
  if (address === undefined) {
    const fixture = fileURLToPath(new URL("demo_core.py", import.meta.url));
    core = spawn("python", [fixture, "--loopback", "--port", "0"], {
      env: { ...process.env, PYTHONIOENCODING: "utf-8", MOOMUX_DEMO_CLIPBOARD: expected },
      stdio: ["ignore", "pipe", "inherit"],
    });
    trace = createInterface({ input: core.stdout });
    trace.on("line", line => console.log(line));
    const deadline = AbortSignal.timeout(15_000);
    const [ready] = await Promise.race([once(trace, "line", { signal: deadline }),
      once(core, "exit", { signal: deadline }).then(([code]) => { throw Error(`Fixture exited (${code})`); })]);
    assert.match(ready, /^port:\d+$/);
    address = `127.0.0.1:${ready.slice(5)}`;
  }
  app = spawn(path.resolve(binary), [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
      WEBVIEW2_USER_DATA_FOLDER: profile,
    },
    stdio: "inherit",
  });
  await once(app, "spawn");
  browser = await connectWebView(app, `http://127.0.0.1:${port}`);
  const [context] = browser.contexts();
  const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 10_000 });
  page.setDefaultTimeout(15_000);
  await page.locator("#computer").waitFor({ state: "attached" });
  await page.evaluate(() => {
    localStorage.setItem("xtermWebgl", "false");
    localStorage.setItem("WhatsNew.lastSeenVersion", "9999.0.0");
    // Exercise the native handler even if this version of WebView2 allows the fallback.
    if (navigator.clipboard) navigator.clipboard.writeText = () => Promise.reject(Error("No user gesture"));
  });
  const notes = page.locator("#mac-notes-sheet");
  if (await notes.isVisible()) await notes.getByRole("button", { name: "Done" }).click();
  if (!(await page.locator("#chooser").isVisible())) {
    if (!(await page.locator("#computer").isVisible())) await page.locator("#mac-workspace-options").click();
    await page.locator("#computer").click();
  }
  await page.locator("#host").fill(address);
  await page.locator("#save-computer").click();
  await page.locator('#computers button[data-host]:not([data-host=""])').last().click();
  await page.locator('[data-session-id="0"]').click();
  if (core) await page.getByText("Disposable echo pane.", { exact: false }).waitFor();
  const marker = `smoke ${randomUUID().slice(0, 8)}`;
  const terminal = page.locator(".terminal-surface:not([inert]) .xterm-helper-textarea");
  await terminal.focus();
  await page.keyboard.type(marker);
  await page.keyboard.press("Enter");
  await page.waitForFunction(marker => document.querySelector(".xterm-rows")?.textContent.includes(marker), marker);
  console.log(`PASS: WebView2 connected to ${address}, attached, and echoed keyboard input.`);
  if (core) {
    await page.getByText(`Copied text from the terminal: ${expected}`).waitFor();
    const { stdout } = await promisify(execFile)("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Clipboard -Raw)))",
    ], { timeout: 10_000 });
    assert.equal(Buffer.from(stdout.trim(), "base64").toString("utf8"), expected);
    console.log("PASS: OSC 52 copied text to the Windows clipboard.");
  }
} finally {
  core?.kill();
  trace?.close();
  try {
    await browser?.close();
  } finally {
    app?.kill();
  }
}
