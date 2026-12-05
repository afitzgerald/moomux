import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { chromeLaunchOptions } from "./ui-browser.mjs";

// Only the Chrome process is shared. Playwright isolates each connection's
// contexts, and closing a worker's browser disconnects just that worker.
const server = await chromium.launchServer({ ...chromeLaunchOptions, host: "127.0.0.1" });
try {
  const runner = spawn(process.execPath, ["--test", "--test-concurrency=4", ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, MOOMUX_TEST_BROWSER: server.wsEndpoint() },
  });
  const [code] = await once(runner, "close");
  process.exitCode = code ?? 1;
} finally {
  await server.close();
}
