import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function actions(t, { desktop = false, parked = false } = {}) {
  const page = await browser.newPage({
    userAgent: desktop ? "Macintosh" : "iPhone",
    viewport: { width: desktop ? 1200 : 393, height: 852 },
  });
  t.after(() => page.close());
  await page.addInitScript(({ desktop, parked }) => {
    localStorage.setItem("host", "fixture.example");
    window.moomuxDesktop = desktop;
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        window.publish = ids => args.snapshots.onmessage({
          sessions: ids.map(id => ({ id, name: "Trial", project: "Demo" })),
          views: Object.fromEntries(ids.map(id => [id, { state: parked ? "parked" : "working" }])),
        });
        window.publish(["original"]);
      }
      if (command !== "session_action") return;
      const { method, args: { id } } = args.action;
      window.calls.push([method, id]);
      if (method === "ChangeSummary") return { files: 2, commits: 3 };
      if (method === "WorktreeStatus") {
        if (window.pauseStatus) return new Promise(resolve => { window.finishStatus = resolve; });
        return { ok: true, dirty: true, unpushed: true };
      }
      return new Promise(resolve => { window.complete = () => resolve({}); });
    } } };
  }, { desktop, parked });
  await page.goto(appUrl);
  // Details behind the Session Actions sheet repeats some labels; the sheet comes later in the DOM.
  const button = name => page.getByRole("button", { name, exact: true }).last();
  if (desktop || parked) await button(`Trial: ${parked ? "parked" : "working"}`).click();
  else await openPhoneRowDetails(page, "Trial");
  if (desktop) {
    await button("Workspace options").click();
    await page.locator("#manage").click();
  } else {
    await button("Actions…").click();
  }
  // Detached Details has already inspected the worktree on both platforms.
  // Count the action's own preflight and mutations from here.
  assert.deepEqual(await page.evaluate(() => window.calls.splice(0)), [
    ["WorktreeStatus", "original"], ["ChangeSummary", "original"],
  ]);
  return { page, button, calls: () => page.evaluate(() => window.calls) };
}

test("iPhone: Park asks before stopping; Cancel sends nothing and confirmation sends once", async t => {
  const { page, button, calls } = await actions(t);
  await button("Kill tmux").click();
  assert.deepEqual(await calls(), []);
  await button("Cancel").click();
  assert.deepEqual(await calls(), []);
  await button("Kill tmux").click();
  await page.evaluate(() => window.publish(["other", "original"]));
  const confirm = button("Stop agent");
  await confirm.click();
  await page.keyboard.press("Escape");
  assert.ok(await confirm.isDisabled());
  await confirm.dispatchEvent("click");
  assert.deepEqual(await calls(), [["KillTmux", "original"]]);
  await page.evaluate(() => window.complete());
  await page.locator("#manage-sheet").waitFor({ state: "hidden" });
});

test("iPhone: Delete warns, cancels, and never removes a same-name replacement", async t => {
  const { page, button, calls } = await actions(t, { parked: true });
  const preflight = [["WorktreeStatus", "original"], ["ChangeSummary", "original"]];
  await button("Delete Session…").click();
  await page.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await calls(), preflight);
  await button("Delete Session…").click();
  await page.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.publish(["other"]));
  await button("Delete worktree and session").click();
  await page.getByText("This session is no longer available for that action.").waitFor();
  assert.deepEqual(await calls(), [...preflight, ...preflight]);
});

test("a cancelled status reply cannot replace a new warning; double confirmation deletes once", async t => {
  const { page, button, calls } = await actions(t);
  await page.evaluate(() => { window.pauseStatus = true; });
  await button("Delete Session…").click();
  const confirm = button("Delete worktree and session");
  assert.ok(await confirm.isDisabled());
  await button("Cancel").click();
  await page.evaluate(() => { window.pauseStatus = false; });
  await button("Delete Session…").click();
  await page.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.finishStatus({ ok: true }));
  await page.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.publish(["other", "original"]));
  await confirm.click();
  await confirm.dispatchEvent("click");
  await page.keyboard.press("Escape");
  assert.ok(await confirm.isDisabled());
  const preflight = [["WorktreeStatus", "original"], ["ChangeSummary", "original"]];
  assert.deepEqual(await calls(), [...preflight, ...preflight, ["DeleteSession", "original"]]);
  await page.evaluate(() => window.complete());
  await page.locator("#manage-sheet").waitFor({ state: "hidden" });
});

for (const [label, options, method] of [
  ["Mac park", { desktop: true }, "KillTmux"],
  ["iPhone start", { parked: true }, "EnsureTmux"],
]) {
  test(`${label} remains a direct action`, async t => {
    const { page, button, calls } = await actions(t, options);
    await button(options.parked ? "Start Session" : "Kill tmux").click();
    assert.deepEqual(await calls(), [[method, "original"]]);
    await page.evaluate(() => window.complete());
  });
}
