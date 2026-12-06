// Invoked by the Rust hunkwork_viewer test; stdin contains actual Endpoint::action replies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

const replies = JSON.parse(readFileSync(0, "utf8"));
const browser = await launchBrowser();
try {
  const page = await browser.newPage({
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, hasTouch: true,
  });
  await page.addInitScript(replies => {
    localStorage.setItem("host", "fixture.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "switch_computer") return;
      if (command === "sweep_phone_browsers") return;
      if (command === "take_pairing_links") return [];
      if (command === "watch") {
        args.snapshots.onmessage({
          sessions: [{ id: "7", name: "Git fixture", project: "Tools", worktree_path: "/work/fixture" }],
          views: { 7: { state: "parked" } },
        });
        return new Promise(() => {});
      }
      if (command === "session_action") {
        switch (args.action.method) {
          case "Config": return { cfg: { projects: { Tools: {} } } };
          case "Themes": return { themes: [] };
          case "WorktreeStatus":
          case "ChangeSummary": return { ok: false };
          case "Changes": throw 'unknown method "Changes"';
          case "Diff": return replies.shift();
        }
      }
      throw Error(`Unexpected invocation: ${command} ${args?.action?.method ?? ""}`);
    } } };
  }, replies);
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Git fixture: parked").tap();
  await button("Actions…").tap();
  await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
  const sheet = page.locator("#diff-sheet");
  await button("Show diff for copy.swift").tap();
  // The legacy unified-file fallback cannot represent a copy or render this binary.
  await sheet.locator("#changed-files").getByText("Copied from main.swift", { exact: true }).waitFor();
  const deferred = await sheet.locator("[data-review-path]").evaluateAll(rows => {
    const dialog = rows[0].closest("dialog");
    const top = dialog.querySelector("#diff-heading").getBoundingClientRect().bottom;
    const bottom = dialog.getBoundingClientRect().bottom;
    return rows.filter(row => !row.querySelector(".diff-lines")).map(row => {
      const rect = row.getBoundingClientRect();
      return rect.bottom <= top || rect.top >= bottom;
    });
  });
  assert.ok(deferred.length && deferred.every(Boolean), "visible patches are mounted and distant patches are deferred");
  const copiedRows = sheet.getByRole("region", { name: "Changes in copy.swift" });
  assert.equal(await copiedRows.locator(".diff-row.added .diff-code").innerText(), "extra");
  assert.equal(await sheet.locator("[data-review-path]").count(), 12);
  const raw = sheet.locator("#patch");
  assert.ok(await raw.isHidden());
  await button("Back to changed files").tap();
  await button("Show diff for blob.bin").tap();
  await sheet.getByText("Binary file.", { exact: true }).waitFor();
  await button("Back to changed files").tap();
  await button("Show diff for copy.swift").tap();

  await button("Refresh Changes").tap();
  await sheet.waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector("#diff-refresh").disabled);
  assert.equal(await copiedRows.locator(".diff-row.added .diff-code").innerText(), "extra");
  await button("Back to changed files").tap();
  assert.equal(await sheet.locator("[data-list-path]").count(), 12);
  assert.ok(await sheet.getByText("Too large to send whole — the files after these were left out.").isVisible());

  await button("Refresh Changes").tap();
  await raw.waitFor();
  assert.equal(await raw.innerText(), replies[2].patch);
  assert.ok(await sheet.getByText("The patch was truncated. The received text is shown below.").isVisible());
  assert.equal(await sheet.locator(".diff-lines").count(), 0);
  assert.ok(await raw.evaluate(el => getComputedStyle(el).whiteSpace.startsWith("pre")));
} finally {
  await browser.close();
}
