import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("Mac detached details fetch once and discard late session and computer results", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: {width:1496, height:939} });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date("2026-11-30T16:00:00Z"));
  await page.addInitScript(fixture => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    localStorage.setItem("computers", JSON.stringify(["other.invalid"]));
    window.actions = [];
    window.pending = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        window.publish = () => args.snapshots.onmessage(structuredClone(fixture));
        window.publish();
      }
      if (method === "watch" || method === "attach") return new Promise(() => {});
      if (method === "switch_computer" && args.host === "other.invalid") return new Promise(() => {});
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "Config") return { cfg: { projects: {} } };
      if (action.method === "Themes") return { themes: [] };
      window.actions.push(action);
      if (action.method === "ChangeSummary") return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      });
      if (action.method === "WorktreeStatus") return fixture.git[action.args.id].WorktreeStatus;
      if (action.method === "Review") return {};
      if (action.method === "Diff") return fixture.git[action.args.id].Diff;
      throw Error(`Unexpected action ${action.method}`);
    } } };
  }, (() => {
    const fixture = demoBrowserFixture({ desktop: true });
    fixture.sessions[0].last_opened = "2026-11-28T16:00:00Z";
    fixture.sessions[2].last_opened = "0001-01-01T00:00:00Z";
    return fixture;
  })());
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
  const fields = page.locator("#mac-inspector-fields");
  const detach = () => page.locator("#detach").click();
  const requests = n => page.waitForFunction(n => window.pending.length === n, n);
  await row(0).click();
  assert.equal(await page.evaluate(() => pending.length), 0);
  await detach();
  await requests(1);
  assert.equal(await fields.locator("dt").filter({hasText: /^Status$/}).count(), 0);
  assert.equal(await fields.getByText("PR status", {exact:true}).locator("+ dd").innerText(),
    "open · checks passing · 1 open comment");
  const expectedDate = await page.evaluate(() => new Intl.DateTimeFormat(undefined,
    { dateStyle: "medium", timeStyle: "short" }).format(new Date("2026-11-28T16:00:00Z")));
  assert.equal(await fields.locator("dt").filter({hasText: /^Created$/}).locator("+ dd").innerText(), expectedDate);
  assert.equal(await fields.getByText("Last opened", {exact:true}).locator("+ dd").innerText(), "2 days ago");
  await page.evaluate(() => publish());
  assert.equal(await page.evaluate(() => pending.length), 1);
  await row(1).click();
  await detach();
  await requests(2);
  await page.evaluate(() => {
    pending[1].reject(Error("Fixture unavailable"));
    pending[0].resolve({ok:true, files:99, commits:99});
  });
  assert.equal(await fields.getByText("Changes", {exact:true}).count(), 0);
  assert.doesNotMatch(await fields.innerText(), /99|DEMO-42|terminal\/render-trial/);
  await row(0).click();
  // Swift re-attaches on the next selection after a manual Detach.
  await page.locator("#detach").waitFor();
  await detach();
  await requests(3);
  await page.evaluate(() => pending[2].resolve({ok:true, commits:2}));
  await fields.getByText("uncommitted changes, 2 commits unpushed").waitFor();
  await page.locator("#inspector-review").click();
  await page.locator("#mac-workspace-options").click();
  await page.locator("#manage").click();
  await page.locator("#changes").click();
  await page.locator("#diff-sheet[open]").waitFor();
  const diff = page.getByRole("region", {name: "Changes in bench/render.toml"});
  assert.equal(await diff.locator(".patch .added .diff-code").textContent(), "frames = 120");
  assert.equal(await page.locator("#diff-sheet .file-review-controls").count(), 0);
  await page.locator("#diff-sheet [data-close]").click();
  await row(2).click(); // Parked; already detached.
  await requests(4);
  await fields.getByText("original-swift-fixture-2  (not running)").waitFor();
  assert.equal(await fields.getByText("Last opened", {exact:true}).count(), 0);
  await page.locator("#manage-sheet").press("Escape");
  await page.locator("#mac-workspace-options").click();
  await page.locator("#computer").click();
  await page.locator('#computers [data-host="other.invalid"]').first().click();
  await page.evaluate(() => pending[3].resolve({ok:true, files:88, commits:88}));
  assert.doesNotMatch(await fields.innerText(), /88/);
  // Terminal colors read GhosttyConfig on their own schedule; this checks the details reads.
  assert.deepEqual(await page.evaluate(() => actions.filter(a => a.method !== "GhosttyConfig").map(a => [a.method, a.args?.id])), [
    ["WorktreeStatus","0"], ["ChangeSummary","0"], ["WorktreeStatus","1"], ["ChangeSummary","1"],
    ["WorktreeStatus","0"], ["ChangeSummary","0"], ["Review","0"], ["Diff","0"],
    ["WorktreeStatus","2"], ["ChangeSummary","2"],
  ]);
});

test("Mac Info and current-file view preserve live terminal output and input", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1496, height: 939 } });
  await page.addInitScript(fixture => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    window.wire = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        window.updateRecoveredPrompt = prompt => {
          fixture.views[0].prompt = prompt;
          args.snapshots.onmessage(structuredClone(fixture));
        };
        updateRecoveredPrompt(fixture.views[0].prompt);
        return new Promise(() => {});
      }
      if (method === "attach") {
        wire.push([method, args.request.instance]);
        window.output = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
        output("Original output\r\n");
        return new Promise(() => {});
      }
      if (method === "keys" || method === "detach") wire.push([method, args.instance, ...(args.data ?? [])]);
      const action = args?.action;
      if (action?.method === "Config") return { cfg: { projects: {} } };
      if (action?.method === "WorktreeStatus" || action?.method === "ChangeSummary") return { ok: true };
      if (action?.method === "Diff") return fixture.git[action.args.id].Diff;
      if (action?.method === "ReadFile") return fixture.git[action.args.id].ReadFile[action.args.path];
    } } };
  }, (() => {
    const fixture = demoBrowserFixture({ desktop: true });
    Object.assign(fixture.sessions[0], { prompt: "Original prompt", pr: "", ticket: "" });
    Object.assign(fixture.views[0], { prompt: "check network errors", pr: null, dirty: false, unpushed: false });
    return fixture;
  })());
  await page.goto(appUrl);
  await page.locator('#sessions .row[data-session-id="0"]').click();
  const rows = page.locator(".xterm-rows");
  await rows.getByText("Original output").waitFor();
  const terminal = await page.locator(".terminal-surface .xterm").elementHandle();
  await page.keyboard.type("k");
  const info = page.locator("#terminal-info");
  await info.click();
  const fields = page.locator("#mac-inspector-fields");
  await fields.getByText("clean", { exact: true }).waitFor();
  assert.deepEqual(await fields.locator("dt").allTextContents(),
    ["Project", "Agent", "Branch", "Worktree", "tmux", "Changes", "Created", "Renderer"]);
  const prompt = page.getByRole("region", { name: "First prompt" });
  assert.equal(await prompt.locator("p").innerText(), "check network errors");
  assert.ok(await page.locator("#heading").isHidden());
  assert.ok(await page.getByRole("heading", { name: "Last action" }).isHidden());
  assert.ok(await page.locator("#mac-inspector-actions").isHidden());
  assert.ok(await terminal.evaluate(el => el === document.querySelector(".terminal-surface .xterm")));
  if (process.env.MAC_INFO_EVIDENCE) await page.screenshot({ path: `${process.env.MAC_INFO_EVIDENCE}/attached.png` });
  await page.evaluate(() => updateRecoveredPrompt(""));
  assert.equal(await prompt.locator("p").innerText(), "Original prompt");
  await info.click();
  assert.ok(await prompt.isHidden());
  await page.locator("#mac-workspace-options").click();
  await page.locator("#manage").click();
  await page.locator("#changes").click();
  await page.getByRole("region", { name: "Changes in bench/render.toml" }).waitFor();
  await page.locator('#changed-files button[title="Open current file: bench/render.toml"]').click();
  await page.locator("#file-content").getByText("frames = 120").waitFor();
  await page.evaluate(() => output("Output while the file was open\r\n"));
  await page.locator("#file-back").click();
  await page.locator("#diff-sheet [data-close]").click();
  await rows.getByText("Output while the file was open").waitFor();
  assert.ok(await terminal.evaluate(el => el === document.querySelector(".terminal-surface .xterm")));
  assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
  await page.keyboard.type("x");
  await page.waitForFunction(() => wire.length === 3);
  const trace = await page.evaluate(() => wire);
  const instance = trace[0][1];
  assert.deepEqual(trace, [["attach", instance], ["keys", instance, 107], ["keys", instance, 120]]);
});
