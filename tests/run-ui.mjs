import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { chromium } from "playwright-core";
import { appCsp, appUrl, chromeLaunchOptions } from "./ui-browser.mjs";
import { selectUiShard, uiTestFiles, uiWorkers } from "./ui-shards.mjs";

const args = process.argv.slice(2);
const testOptions = ["--test", `--test-concurrency=${uiWorkers}`];
const shard = process.env.MOOMUX_TEST_SHARD;
if (args[0] === "--suite") {
  const files = uiTestFiles();
  if (!files.length) throw new Error("No UI test files found");
  testOptions.push(...args.slice(1), ...(shard ? selectUiShard(files, shard) : files));
} else {
  if (shard) testOptions.push(`--test-shard=${shard}`);
  testOptions.push(...args);
}

const host = "127.0.0.1";
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

// Reload tests share the static server rather than transferring the bundle
// and font through Playwright on every navigation. Their storage is still
// isolated by browser context.
const assets = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${host}`);
  const name = url.pathname.slice(1);
  if (!/^[\w.-]+\.(html|css|js|ttf|txt)$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  let body;
  try {
    body = await readFile(new URL(name, appUrl));
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    return;
  }
  const headers = { "content-type": contentTypes[extname(name)] };
  if (name === "index.html" && url.searchParams.has("csp")) {
    headers["content-security-policy"] = appCsp;
  }
  response.writeHead(200, headers).end(body);
});
try {
  assets.listen(0, host);
  await once(assets, "listening");
  // Playwright isolates each connection's contexts; closing a worker's
  // browser disconnects just that worker.
  const browser = await chromium.launchServer({ ...chromeLaunchOptions, host });
  try {
    const runner = spawn(process.execPath, testOptions, {
      stdio: "inherit",
      env: {
        ...process.env,
        MOOMUX_TEST_BROWSER: browser.wsEndpoint(),
        MOOMUX_TEST_ORIGIN: `http://${host}:${assets.address().port}`,
      },
    });
    const [code] = await once(runner, "close");
    process.exitCode = code ?? 1;
  } finally {
    await browser.close();
  }
} finally {
  assets.close();
  assets.closeAllConnections();
}
