import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Export from the same disposable Python fixture the app captures use.
// No core process, persistent storage, or native Tauri commands are needed.
const fixture = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path.insert(0, "tests")
from demo_core import SESSIONS, VIEWS, GIT, git_reply
actions = {}
for session in SESSIONS:
    sid = session["id"]
    actions[sid] = {method: git_reply(method, {"id": sid})["result"]
                    for method in ("Diff", "WorktreeStatus", "ChangeSummary")}
    reads = {}
    for name in GIT[sid].files:
        path = session["worktree_path"] + "/" + name
        reads[path] = git_reply("ReadFile", {"id": sid, "path": path})["result"]
    actions[sid]["ReadFile"] = reads
print(json.dumps({"snapshot": {"sessions": SESSIONS, "views": VIEWS}, "actions": actions}))
`], { encoding: "utf8" }));

const out = ".build/web-git";
await mkdir(out, { recursive: true });
const browser = await launchBrowser();
try {
  for (const phone of [false, true]) {
    const platform = phone ? "phone" : "desktop";
    const page = await browser.newPage({
      viewport: phone ? { width: 393, height: 852 } : { width: 1100, height: 760 },
      userAgent: phone ? "iPhone" : "Macintosh", hasTouch: phone,
    });
    await page.addInitScript(({ fixture, phone }) => {
      localStorage.setItem("host", "demo.invalid");
      window.moomuxDesktop = !phone;
      window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
        if (command === "switch_computer") return;
        if (command === "take_pairing_links") return [];
        if (command === "watch") {
          args.snapshots.onmessage(fixture.snapshot);
          return new Promise(() => {});
        }
        if (command === "session_action") {
          const { method, args: params } = args.action;
          const result = fixture.actions[params.id]?.[method];
          const reply = method === "ReadFile" ? result?.[params.path] : result;
          if (reply) return reply;
        }
        throw Error(`Unsupported preview command: ${args?.action?.method || command}`);
      } } };
    }, { fixture, phone });
    const shot = stage => page.screenshot({ path: `${out}/${platform}-${stage}.png`, animations: "disabled" });
    await page.goto(appUrl);
    const name = phone ? "Compare terminal renderers" : "Restore connection after sleep";
    const row = page.locator("#sessions .row").filter({ hasText: name });
    await row.waitFor();
    await shot("list");
    if (phone) await openPhoneRowDetails(page, name);
    else await row.click();
    // The Mac workspace attaches the terminal and hides the heading; it stays in the DOM.
    await page.locator("#heading").waitFor({ state: "attached" });
    assert.equal(await page.locator("#heading").textContent(), name);
    await shot("details");
    if (!phone) await page.locator("#mac-workspace-options").click();
    await page.locator("#manage").click();
    await page.locator("#changes").click();
    if (phone) await page.getByRole("button", {name:"Show diff for terminal.toml"}).click();
    const patch = page.getByRole("region", { name: `Changes in ${phone ? "terminal.toml" : "reconnect.txt"}` });
    await patch.waitFor();
    assert.equal(await page.locator("#diff-summary").textContent(), "Against main");
    assert.equal(await patch.locator(".added .diff-code").textContent(), phone ? 'renderer = "webgl"' : "restored");
    await shot("changes");
    if (phone) {
      await page.getByRole("button", { name: "terminal.toml", exact: true }).click();
      await page.locator("#file-content").getByText('renderer = "webgl"').waitFor();
      assert.equal((await page.locator("#file-content").innerText()).trim(), 'renderer = "webgl"');
      await shot("file");
    }
    console.log(`PASS ${platform}: ${name}, diff against main${phone ? ", terminal.toml" : ""}`);
    await page.close();
  }
} finally {
  await browser.close();
}
