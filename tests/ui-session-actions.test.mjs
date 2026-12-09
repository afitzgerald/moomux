import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function actions(t, { desktop = false, parked = false, fromTerminal = false,
  userAgent = desktop ? "Macintosh" : "iPhone" } = {}) {
  const page = await browser.newPage({
    userAgent,
    viewport: { width: desktop ? 1200 : 393, height: 852 },
  });
  t.after(() => page.close());
  await page.addInitScript(({ desktop, parked, fromTerminal }) => {
    localStorage.setItem("host", "fixture.example");
    window.moomuxDesktop = desktop;
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        window.publish = ids => args.snapshots.onmessage({
          sessions: ids.map(id => ({ id, name: id === "remaining" ? "Next session" : "Trial", project: "Demo" })),
          views: Object.fromEntries(ids.map(id => [id, { state: parked ? "parked" : "working" }])),
        });
        window.publish(["original"]);
      }
      if (command === "attach" && fromTerminal) return new Promise(() => {});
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
  }, { desktop, parked, fromTerminal });
  await page.goto(appUrl);
  // Details behind the Session Actions sheet repeats some labels; the sheet comes later in the DOM.
  const button = name => page.getByRole("button", { name, exact: true }).last();
  if (desktop || parked || fromTerminal) await button(`Trial: ${parked ? "parked" : "working"}`).click();
  else await openPhoneRowDetails(page, "Trial");
  if (fromTerminal) {
    await button("More").click();
    await button("Details").click();
  } else if (desktop) {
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

for (const desktop of [false, true]) test(`${desktop ? "Mac" : "iPhone"}: Kill tmux asks first, and confirmation sends once`, async t => {
  const { page, button, calls } = await actions(t, { desktop });
  await button("Kill tmux").click();
  assert.deepEqual(await calls(), []);
  await button("Cancel").click();
  assert.deepEqual(await calls(), []);
  await button("Kill tmux").click();
  await page.evaluate(() => window.publish(["other", "original"]));
  const confirm = page.locator(".pilot-confirm").getByRole("button", { name: "Kill tmux", exact: true });
  await confirm.click();
  await page.keyboard.press("Escape");
  const pending = page.locator("[data-pilot-confirm-cancel]");
  assert.ok(await pending.isDisabled());
  await pending.dispatchEvent("click");
  assert.deepEqual(await calls(), [["KillTmux", "original"]]);
  await page.evaluate(() => window.complete());
  await page.locator("#manage-sheet").waitFor({ state: "hidden" });
});

test("iPhone: Delete warns, cancels, and never removes a same-name replacement", async t => {
  const { page, button, calls } = await actions(t, { parked: true });
  const confirmation = page.locator(".pilot-confirm");
  const preflight = [["WorktreeStatus", "original"], ["ChangeSummary", "original"]];
  await button("Delete Session…").click();
  await confirmation.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await calls(), preflight);
  await button("Delete Session…").click();
  await confirmation.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.publish(["other"]));
  await confirmation.getByRole("button", { name: "Delete Session", exact: true }).click();
  await page.getByText("This session is no longer available for that action.").waitFor();
  assert.deepEqual(await calls(), [...preflight, ...preflight]);
});

test("a cancelled status reply cannot replace a new warning; double confirmation deletes once", async t => {
  const { page, button, calls } = await actions(t);
  await page.evaluate(() => { window.pauseStatus = true; });
  await button("Delete Session…").click();
  const pending = page.locator("[data-pilot-confirm-cancel]");
  const confirm = page.locator(".pilot-confirm").getByRole("button", { name: "Delete Session", exact: true });
  assert.ok(await confirm.isDisabled());
  assert.ok(await pending.isEnabled());
  await button("Cancel").click();
  await page.evaluate(() => { window.pauseStatus = false; });
  await button("Delete Session…").click();
  const confirmation = page.locator(".pilot-confirm");
  await confirmation.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.finishStatus({ ok: true }));
  await confirmation.getByText(/2 changed files.*3 unpushed commits/).waitFor();
  await page.evaluate(() => window.publish(["other", "original"]));
  await confirmation.getByRole("button", { name: "Delete Session", exact: true }).click();
  await pending.dispatchEvent("click");
  await page.keyboard.press("Escape");
  assert.ok(await pending.isDisabled());
  const preflight = [["WorktreeStatus", "original"], ["ChangeSummary", "original"]];
  assert.deepEqual(await calls(), [...preflight, ...preflight, ["DeleteSession", "original"]]);
  await page.evaluate(() => window.complete());
  await page.locator("#manage-sheet").waitFor({ state: "hidden" });
});

test("iPhone: Start Session remains a direct action", async t => {
  const { page, button, calls } = await actions(t, { parked: true });
  await button("Start Session").click();
  assert.deepEqual(await calls(), [["EnsureTmux", "original"]]);
  await page.evaluate(() => window.complete());
});

for (const [platform, userAgent] of phoneUserAgents) {
  for (const watchFirst of [false, true]) {
    test(`${platform}: deleting from terminal Details returns to the list (${watchFirst ? "Watch" : "reply"} first)`, async t => {
      const { page, button } = await actions(t, { userAgent, fromTerminal: true });
      await button("Delete Session…").click();
      await button("Delete Session").click();
      await page.getByText("Working…", { exact: true }).waitFor();

      if (watchFirst) await page.evaluate(() => window.publish(["remaining"]));
      await page.evaluate(() => window.complete());
      // The reply can arrive before Watch removes the deleted row.
      await page.waitForFunction(() => !document.body.classList.contains("selected"), null, { timeout: 3000 });
      if (!watchFirst) await page.evaluate(() => window.publish(["remaining"]));
      await button("Next session: working").waitFor();
      assert.ok(await page.getByRole("heading", { name: "Select a session", exact: true }).isHidden());

      if (!watchFirst && process.env.SESSION_DELETE_CAPTURE)
        await page.screenshot({ path: `${process.env.SESSION_DELETE_CAPTURE}/delete-${platform.toLowerCase()}.png` });
      await page.goForward();
      await button("Next session: working").waitFor();
      assert.ok(await page.getByRole("heading", { name: "Select a session", exact: true }).isHidden());
    });
  }
}

for (const [platform, userAgent] of [
  ["Mac", "Macintosh"],
  ["Windows", "Windows NT 10.0"],
  ["Ubuntu", "X11; Ubuntu; Linux x86_64"],
]) {
  test(`${platform}: deleting the selected session leaves the list available`, async t => {
    const { page, button } = await actions(t, { desktop: true, userAgent, parked: true });
    await button("Delete Session…").click();
    await button("Delete Session").click();
    await page.getByText("Working…", { exact: true }).waitFor();
    await page.evaluate(() => {
      window.publish(["remaining"]);
      window.complete();
    });
    await button("Next session: parked").waitFor();
    await button("Trial: parked").waitFor({ state: "hidden" });
    await page.locator("#action-confirmation").waitFor({ state: "hidden" });
    if (process.env.SESSION_DELETE_CAPTURE)
      await page.screenshot({ path: `${process.env.SESSION_DELETE_CAPTURE}/delete-${platform.toLowerCase()}.png` });
  });
}
