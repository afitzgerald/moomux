import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function open(t, desktop, userAgent = desktop ? "Macintosh" : "iPhone") {
  const page = await browser.newPage({ userAgent, hasTouch: !desktop,
    viewport: { width: desktop ? 1100 : 393, height: 820 } });
  t.after(() => page.close());
  await page.addInitScript(desktop => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "forms.test");
    window.calls = [];
    const sessions = [
      { id: "a", name: "Fix navigation", project: "Demo", ticket: "T" },
      { id: "b", name: "Update dashboard", project: "Demo", ticket: "T" },
    ];
    window.sessions = sessions;
    const views = { a: { state: "parked" }, b: { state: "parked" } };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "take_pairing_links") return [];
      if (cmd === "watch") {
        window.publish = () => args.snapshots.onmessage(structuredClone({ sessions, views }));
        window.drop = () => args.snapshots.onmessage({ err: "offline" });
        window.publish();
        return new Promise(() => {});
      }
      if (cmd !== "session_action") return;
      const { method, args: a } = args.action;
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "AgentOptions") return { agents: [{ name: "claude" }] };
      window.calls.push([method, a.id]);
      if (method === "WorktreeStatus" && window.statusFails) throw Error("status refused");
      if (method === "WorktreeStatus") {
        if (window.pauseStatus) await new Promise(resolve => { window.finishStatus = resolve; });
        return { ok: true, dirty: a.id === "b" };
      }
      if (method === "ChangeSummary") return a.id === "b" ? { files: 2 } : {};
      if (method === "DeleteSession") {
        if (window.pauseDelete) await new Promise((resolve, reject) => {
          window.finishDelete = fail => fail ? reject(Error("Worktree is busy.")) : resolve();
        });
        sessions.splice(sessions.findIndex(s => s.id === a.id), 1);
        window.publish();
      }
      return {};
    } } };
  }, desktop);
  await page.goto(appUrl);
  return page;
}

test("Mac: row-menu Delete cancels or confirms once for the nonselected row after a failed status check", async t => {
  const page = await open(t, true);
  const row = id => page.locator(`[data-session-id="${id}"].row`);
  const shell = page.locator("#action-confirmation");
  const dialog = shell.locator(".pilot-confirm");
  const confirm = dialog.getByRole("button", { name: "Delete Session", exact: true });
  const deletes = () => page.evaluate(() => window.calls.filter(c => c[0] === "DeleteSession"));
  async function ask() {
    await row("b").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete Session…" }).click();
    await dialog.getByText(/Couldn’t check.*work may be lost/).waitFor();
  }
  await row("a").click();
  await page.evaluate(() => { window.statusFails = true; window.pauseDelete = true; });
  await ask();
  assert.ok(await dialog.getByRole("button", { name: "Cancel" }).evaluate(el => el === document.activeElement));
  if (process.env.MOOMUX_CONFIRM_CAPTURE) await page.screenshot({ path: `${process.env.MOOMUX_CONFIRM_CAPTURE}/session.png` });
  await page.keyboard.press("Escape");
  await shell.waitFor({ state: "hidden" });
  assert.ok(await row("b").evaluate(el => el === document.activeElement));
  assert.deepEqual(await deletes(), []);
  await ask();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await shell.waitFor({ state: "hidden" });
  assert.deepEqual(await deletes(), []);
  await ask();
  assert.ok(await confirm.isEnabled());
  await confirm.evaluate(el => { el.click(); el.click(); });
  await page.waitForFunction(() => window.finishDelete);
  await page.keyboard.press("Escape");
  assert.ok(await shell.isVisible());
  assert.deepEqual(await deletes(), [["DeleteSession", "b"]]);
  await page.evaluate(() => window.finishDelete());
  await shell.waitFor({ state: "hidden" });
});

test("iPhone: a successful delete returns to the session list", async t => {
  const page = await open(t, false);
  await page.locator('[data-session-id="a"].row').click();
  await page.locator("#manage").click();
  await page.locator("#delete").click();
  await page.locator(".pilot-confirm").getByRole("button", { name: "Delete Session", exact: true }).click();
  await page.locator("#action-confirmation").waitFor({ state: "hidden" });
  await page.waitForFunction(() => !document.body.classList.contains("selected"));
});

const deletePlatforms = [
  ["Mac", "Macintosh", true],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", true],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", true],
  ...phoneUserAgents,
];
for (const [platform, userAgent, desktop = false] of deletePlatforms) {
  test(`${platform}: Delete Session shows the check, progress, and a retryable failure`, async t => {
    const page = await open(t, desktop, userAgent);
    const row = id => page.locator(`[data-session-id="${id}"].row`);
    if (!desktop) await row("b").tap(); // A parked session opens Details.
    await page.evaluate(() => { window.pauseStatus = window.pauseDelete = true; });
    if (desktop) {
      await row("b").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete Session…" }).click();
    } else {
      await page.locator("#detail-delete").tap();
    }

    const dialog = page.getByRole("dialog", { name: "Delete “Update dashboard”?" });
    const status = dialog.getByRole("status");
    const confirm = dialog.getByRole("button", { name: "Delete Session", exact: true });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await dialog.getByText(/permanently removes the session/).waitFor();
    await status.getByText("Checking for changed files and unpushed commits…").waitFor();
    assert.ok(await confirm.isDisabled());
    assert.ok(await cancel.evaluate(el => document.activeElement === el));
    await page.evaluate(() => window.finishStatus());
    await status.getByText("Work that will be lost: 2 changed files.").waitFor();
    if (process.env.DELETE_SESSION_SHOTS)
      await page.screenshot({ path: `${process.env.DELETE_SESSION_SHOTS}/delete-${platform.toLowerCase()}.png` });

    await confirm.click();
    await status.getByText("Working…").waitFor();
    assert.ok(await confirm.isDisabled());
    assert.ok(await cancel.isDisabled());
    if (platform === "Android") await page.evaluate(() => window.moomuxAndroidBack());
    else await page.keyboard.press("Escape");
    assert.ok(await dialog.isVisible());
    await page.evaluate(() => window.finishDelete(true));
    await dialog.getByRole("alert").getByText(/Couldn’t delete the session: Worktree is busy/).waitFor();
    await status.getByText("Work that will be lost: 2 changed files.").waitFor();
    assert.ok(await cancel.isEnabled());

    await confirm.click();
    await status.getByText("Working…").waitFor();
    await page.evaluate(() => window.finishDelete(false));
    await dialog.waitFor({ state: "hidden" });
    await row("b").waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => calls.filter(([method]) => method === "DeleteSession")),
      [["DeleteSession", "b"], ["DeleteSession", "b"]]);
    await page.locator("#notice").getByText("Deleted Update dashboard", { exact: true }).waitFor();
  });
}

test("New Session blocks prompts over 4000 characters and shows the count", async t => {
  const page = await open(t, true);
  await page.locator("#new").click();
  const sheet = page.locator("#create-sheet");
  const prompt = sheet.locator("textarea[name=Prompt]");
  const submit = page.locator("#submit-create");
  await prompt.fill("x".repeat(4000));
  assert.ok(await submit.isEnabled());
  await prompt.fill("x".repeat(4001));
  await sheet.getByText("The prompt is 4001 characters; the limit is 4000.", { exact: false }).waitFor();
  assert.ok(await submit.isDisabled());
  await prompt.fill("x".repeat(10));
  assert.ok(await submit.isEnabled());
  assert.equal(await sheet.locator("#prompt-limit").isVisible(), false);
});

test("Edit keeps typed text and recovers when Watch drops and returns", async t => {
  const page = await open(t, true);
  await page.locator('[data-session-id="a"].row').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit Session…" }).click();
  const name = page.locator("#apple-session-fields").getByLabel("Name");
  const save = page.locator("#save-session-edit");
  await name.fill("typed name");
  await page.evaluate(() => window.drop());
  await page.locator("#edit-session-sheet .error").getByText(/no longer available/).waitFor();
  assert.ok(await save.isDisabled());
  await page.evaluate(() => window.publish());
  await page.waitForFunction(() => !document.querySelector("#edit-session-sheet .error").textContent);
  assert.equal(await name.inputValue(), "typed name");
  assert.ok(await save.isEnabled());
});

test("iPhone folder delete asks first and counts the sessions", async t => {
  const page = await open(t, false);
  await page.evaluate(() => { sessions[0].folder = sessions[1].folder = "F"; window.publish(); });
  await page.getByRole("button", { name: "Folder actions for F" }).click();
  await page.getByRole("button", { name: "Delete folder", exact: true }).click();
  await page.locator("#folder-controls").getByText(/2 sessions lose this folder/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls.filter(c => c[0] === "DeleteFolder")), []);
});
