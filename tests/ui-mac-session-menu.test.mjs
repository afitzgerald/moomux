import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { engine } from "./ui-browser.mjs";

// One native run covers the AppKit menu. Both browser engines exercise its bridge.
test("Mac session menu routes shortcuts to the current view", {
  skip: process.platform !== "darwin" || engine !== "chromium",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "moomux-session-menu-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const binary = join(dir, "menu");
  execFileSync("clang", ["-fobjc-arc", "-framework", "AppKit", "-framework", "WebKit", "-framework", "Foundation",
    "tests/mac_session_commands.m", "src-tauri/src/inspector_routing.m", "-o", binary]);
  execFileSync(binary);
});
