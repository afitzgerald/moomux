import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function waitForDevToolsPort(child, { timeout = 10_000, pause = delay } = {}) {
  const prefix = "--user-data-dir=";
  const profile = child.spawnargs.find(arg => arg.startsWith(prefix))?.slice(prefix.length);
  if (!profile) throw new Error("Chromium was launched without a profile directory");

  const file = join(profile, "DevToolsActivePort");
  const deadline = performance.now() + timeout;
  for (;;) {
    let port;
    try {
      const contents = await readFile(file, "utf8");
      // The HTTP CDP client needs the completed port line only.
      port = Number(contents.match(/^(\d{1,5})\r?\n/)?.[1]);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Chromium exited (${child.signalCode ?? child.exitCode}) before publishing its DevTools port`);
    }
    if (port > 0 && port <= 65535) return port;

    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error(`Timed out waiting for Chromium to write ${file}`);
    await pause(Math.min(25, remaining));
  }
}
