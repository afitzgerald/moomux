import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { appUrl, fakeMic, gotoStoredApp, launchBrowser, phoneUserAgents, touchscreen, waitForRecentMessage } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";
import { agentLabel } from "../ui/labels.js";
const modelLabel = id => id === "default" ? "Default" : id;

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test("iPhone Create keeps actions visible and fields reachable at large text sizes", async t => {
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, hasTouch: true });
  t.after(() => page.close());
  await installDemoBrowser(page);
  await gotoStoredApp(page);
  await page.getByRole("button", { name: "New session", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "New session" });
  const submit = sheet.getByRole("button", { name: "Create session" });
  const fields = sheet.locator(".create-body");
  await sheet.getByLabel("First prompt", { exact: true }).waitFor();
  const shot = async name => {
    if (process.env.IPHONE_CREATE_FINISH) await page.screenshot({ path: `${process.env.IPHONE_CREATE_FINISH}/${name}.png` });
  };
  await shot("create");
  assert.equal(await sheet.getByLabel("Project", { exact: true }).inputValue(), "");
  assert.ok(await submit.isDisabled());
  assert.equal(await sheet.getByLabel("Base branch").inputValue(), "");
  const groups = sheet.locator(".create-group");
  const help = sheet.locator("#create-project-help");
  const projectBox = await groups.first().boundingBox();
  const helpBox = await help.boundingBox();
  const promptBox = await groups.nth(1).boundingBox();
  // Swift's standard-size footer sits 8pt below Project, with 22pt before the prompt. That gap follows the body
  // text (17px at the standard size; WebKit takes it from Apple's body style, the macOS size in Playwright's WebKit).
  const bodySize = await sheet.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(Math.abs(helpBox.y - projectBox.y - projectBox.height - 8) <= 1);
  const promptGap = promptBox.y - helpBox.y - helpBox.height;
  assert.ok(Math.abs(promptGap - 22 * bodySize / 17) <= 2, `prompt gap ${promptGap} at ${bodySize}px text`);
  await sheet.getByLabel("Project", { exact: true }).selectOption("Moomux");
  assert.ok(await submit.isEnabled());
  assert.equal(await sheet.getByLabel("Base branch").inputValue(), "main");
  const attach = sheet.getByRole("button", { name: "Attach", exact: true });
  const box = await attach.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.tap()]);
  assert.equal(await chooser.element().getAttribute("id"), "files");
  assert.ok(chooser.isMultiple());
  await chooser.setFiles([]);
  await page.setViewportSize({ width: 320, height: 600 });
  // Browser fixture for the inherited iOS body font at an accessibility size.
  await sheet.evaluate(el => { el.style.fontSize = "30px"; });
  await sheet.getByLabel("Project", { exact: true }).selectOption("");
  const largeHelp = await help.boundingBox();
  assert.ok(largeHelp.height > helpBox.height * 2, "enlarged project help wraps");
  assert.ok(largeHelp.y + largeHelp.height < (await groups.nth(1).boundingBox()).y);
  await sheet.getByLabel("Project", { exact: true }).selectOption("MergeRight");
  assert.ok(await submit.isDisabled());
  assert.equal(await sheet.getByLabel("Agent and model").evaluate(el => getComputedStyle(el).fontSize), "30px");
  await sheet.getByLabel("Agent and model").selectOption("codex");
  await sheet.getByLabel("Ticket", {exact:true}).scrollIntoViewIfNeeded();
  assert.ok(await fields.evaluate(el => el.scrollTop > 0 && el.scrollWidth === el.clientWidth));
  await shot("large");
  const actions = await submit.boundingBox();
  const content = await fields.boundingBox();
  assert.ok(actions.y >= 0 && actions.y + actions.height <= content.y && actions.height >= 44);
  await sheet.getByRole("button", { name: "Cancel" }).tap();
  assert.ok(await sheet.isHidden());
});

async function createPage(t, desktop = false, userAgent = desktop ? "Macintosh" : "iPhone") {
  const page = await browser.newPage({
    userAgent, viewport: { width: desktop ? 1000 : 393, height: 852 }, hasTouch: true,
  });
  t.after(() => page.close());
  await page.addInitScript(desktop => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "fixture.example");
    window.creates = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        window.publish = args.snapshots.onmessage;
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (command === "take_pairing_links") return [];
      if (command === "attach") {
        (window.attachments ??= []).push(args.request.id);
        const label = args.request.id === "new" ? "New work" : "In progress";
        args.bytes.onmessage(new TextEncoder().encode(`${label} terminal\r\n$ `));
        return new Promise(() => {});
      }
      if (command === "keys") (window.inputs ??= []).push(args);
      if (command === "detach") window.detaches = (window.detaches || 0) + 1;
      if (command === "session_action") {
        switch (args.action.method) {
          case "Config": return { cfg: window.fixtureConfig ?? { projects: {
            App: { agent: "claude", base_branch: "main" }, Tools: { prompt_agent: true, base_branch: "main", dangerous: true },
            Plain: { kind: "plain", agent: "retired" }, Repo: { no_worktree: true, agent: "opencode", base_branch: "trunk" },
          }, auto_submit_default: true } };
          case "AgentOptions": return { agents: window.fixtureAgents ?? [
            { name: "claude", models: ["default", "sonnet"], thinking: ["default", "deep"] },
            { name: "codex", models: ["default", "fixture-model"], thinking: ["default"],
              model_names: {"fixture-model":"Fixture model"}, model_thinking: {"fixture-model":["default","high"]} },
            { name: "opencode", thinking: [] },
          ] };
          case "OpenCodeOptions":
            (window.calls ??= []).push(args.action.method);
            if (window.holdDiscovery) return new Promise(resolve => window.finishDiscovery = resolve);
            if (window.oldCore) throw Error('unknown method "OpenCodeOptions"');
            return { opencode: { models: ["provider/6.2", "provider/6.10"], default_model: "provider/6.2",
              agents: [{id:"build", name:"Build"}, {id:"plan",name:"Plan",model:"provider/6.10"}],
              variants: {"provider/6.10":["medium","high"]} } };
          case "Transcribe":
            (window.transcribes ??= []).push(args.action.args);
            return window.transcribeReply ?? { text: "check the logs" };
          case "CreateSession":
            window.creates.push(args.action.args.req);
            return new Promise((resolve, reject) => {
              window.completeCreate = resolve;
              window.failCreate = reject;
            });
          default: throw Error(`Unexpected action: ${args.action.method}`);
        }
      }
    } } };
  }, desktop);
  await gotoStoredApp(page);
  return page;
}

for (const [platform, userAgent, desktop = false] of [
  ["Mac", "Macintosh", true], ["Windows", "Windows NT 10.0", true], ["Ubuntu", "X11; Ubuntu; Linux x86_64", true],
  ...phoneUserAgents,
]) test(`${platform}: New session follows the appearance and transparency settings`, async t => {
  const page = await createPage(t, desktop, userAgent);
  await page.evaluate(() => { window.fixtureConfig = { projects: { App: { agent: "codex" }, Tools: { prompt_agent: true } } }; });
  await page.locator("#new").click();
  const sheet = page.getByRole("dialog", { name: "New session" });
  const project = sheet.getByLabel("Project", { exact: true });
  await project.selectOption("App");
  await sheet.getByLabel("First prompt").fill("Check the preview");
  const mark = sheet.locator(".brand-codex:visible");
  const create = sheet.getByRole("button", { name: "Create session" });
  const cancel = sheet.getByRole("button", { name: "Cancel" });
  const fill = element => element.evaluate(el => getComputedStyle(el).backgroundColor);
  const blur = element => element.evaluate(el => getComputedStyle(el).backdropFilter);
  assert.ok(await create.isEnabled());
  const colors = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme });
    // The agent mark is an SVG mask painted with the element's background.
    const color = await fill(mark);
    assert.equal(color, await sheet.evaluate(el => getComputedStyle(el).color), "The agent uses the sheet foreground");
    colors.push(color);
    assert.doesNotMatch(await fill(sheet), /rgba\(|\//, "Workspace text cannot show through the form");
    assert.equal(await fill(sheet.locator(".create-body")), "rgba(0, 0, 0, 0)", "No second panel behind the fields");
    if (desktop) {
      const surface = await sheet.evaluate(el => {
        const probe = el.appendChild(document.createElement("i"));
        probe.style.background = "var(--mac-compact-surface)";
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      assert.equal(await fill(sheet), surface, "New session matches the other compact dialogs");
    }
    assert.notEqual(await fill(create), await fill(cancel), "Create is the primary action");
  }
  assert.notEqual(colors[0], colors[1], "The icon changes while the sheet is open");
  const solid = await sheet.evaluate(el => getComputedStyle(el).getPropertyValue("--chrome-nofilter").trim() === "none");
  const controls = [cancel, create, sheet.locator(".prompt-pickers")];
  for (const control of controls) {
    if (solid) assert.equal(await blur(control), "none");
    else assert.match(await blur(control), /blur/);
  }
  await page.evaluate(() => { document.documentElement.dataset.transparency = "reduce"; });
  for (const control of controls) assert.equal(await blur(control), "none");
  await project.selectOption("Tools");
  assert.ok(await create.isDisabled());
  assert.equal(await fill(create), await fill(cancel), "An unavailable action loses its accent");
});

test("iPhone Create follows the visible viewport when the keyboard pans it", async t => {
  const page = await createPage(t);
  await page.getByRole("button", { name: "New session", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "New session" });
  const create = sheet.getByRole("button", { name: "Create session" });
  const before = await create.boundingBox();
  await page.evaluate(() => {
    Object.defineProperties(window.visualViewport, {
      height: { value: 420, configurable: true },
      offsetTop: { value: 112, configurable: true },
    });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  assert.equal((await create.boundingBox()).y, before.y + 112);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "offsetTop", { value: 144, configurable: true });
    window.visualViewport.dispatchEvent(new Event("scroll"));
  });
  assert.equal((await create.boundingBox()).y, before.y + 144);
});

test("Mac Create uses grouped body-size fields and keeps actions reachable in a short window", async t => {
  const page = await createPage(t, true);
  await page.locator("#new").click();
  const sheet = page.getByRole("dialog", { name: "New session" });
  const project = sheet.getByLabel("Project", { exact: true });
  const name = sheet.getByLabel("Name", { exact: true });
  const body = sheet.locator(".create-body");
  const groups = body.locator(".create-group");
  assert.equal(await groups.first().evaluate(el => getComputedStyle(el).borderRadius), "12px");
  for (const selector of ["#project-sheet", "#edit-session-sheet", "#action-confirmation",
    "#mac-notes-sheet", "#hidden-models-sheet", "#diff-sheet"]) {
    assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).padding), "16px", selector);
  }
  if (process.env.MAC_CREATE_CAPTURE) await sheet.screenshot({ path: process.env.MAC_CREATE_CAPTURE });
  const outer = await sheet.boundingBox();
  const inset = await body.boundingBox();
  const firstGroup = await groups.first().boundingBox();
  const footer = await sheet.locator(".buttons").boundingBox();
  assert.equal(outer.width, 460);
  assert.ok(Math.abs(outer.height - 532) <= 1);
  assert.deepEqual([inset.x - outer.x, inset.y - outer.y, inset.width], [20, 20, 420]);
  assert.deepEqual([firstGroup.x, firstGroup.y, firstGroup.width], [inset.x, inset.y, inset.width]);
  assert.deepEqual([footer.x, footer.width], [firstGroup.x, firstGroup.width]);
  assert.equal(footer.y - inset.y - inset.height, 12);
  const label = await name.locator("..").boundingBox();
  const input = await name.boundingBox();
  assert.ok(input.x > label.x && input.y + input.height <= label.y + label.height);
  assert.equal(input.width, 200);
  assert.equal(await name.evaluate(el => getComputedStyle(el).fontSize), "13px");
  const firstRow = await project.locator("..").boundingBox();
  const bar = await sheet.locator(".prompt-tools").boundingBox();
  const prompt = await sheet.getByLabel("First prompt").boundingBox();
  assert.ok(prompt.y > firstRow.y && bar.y >= prompt.y + prompt.height && label.y >= bar.y + bar.height);

  await page.setViewportSize({ width: 480, height: 420 });
  await project.selectOption("Tools");
  await sheet.getByRole("button", { name: "Agent and model" }).click();
  await sheet.getByRole("group", { name: "Codex", exact: true }).getByRole("menuitemradio", { name: "Default" }).click();
  await sheet.getByLabel("PR", { exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await body.evaluate(el => el.scrollTop > 0 && el.scrollWidth === el.clientWidth));
  const fields = await body.boundingBox();
  const submit = await sheet.getByRole("button", { name: "Create session" }).boundingBox();
  assert.ok(submit.y >= fields.y + fields.height && submit.y + submit.height <= 420);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  assert.ok(await sheet.isHidden());
});

test("Mac Create stays in place when delayed OpenCode choices replace the loading row", async t => {
  const page = await createPage(t, true);
  await page.evaluate(() => {
    window.fixtureConfig = { projects: { Repo: { base_branch: "main" } }, last_agent: "opencode" };
    window.holdDiscovery = true;
  });
  await page.locator("#new").click();
  const sheet = page.getByRole("dialog", { name: "New session" });
  await sheet.getByText("Loading OpenCode choices…").waitFor();
  const create = sheet.getByRole("button", { name: "Create session" });
  const before = await sheet.boundingBox();
  const createBefore = await create.boundingBox();
  await page.evaluate(() => finishDiscovery({
    opencode: { models: ["provider/model"], default_model: "provider/model", agents: [{ id: "build", name: "Build" }] },
  }));
  await sheet.getByLabel("OpenCode agent").waitFor();
  assert.deepEqual(await sheet.boundingBox(), before);
  assert.deepEqual(await create.boundingBox(), createBefore);
  if (process.env.MAC_CREATE_SETTLED_CAPTURE) await sheet.screenshot({ path: process.env.MAC_CREATE_SETTLED_CAPTURE });
});

for (const [platform, otherPane, autofocus, lateSnapshot] of [
  ["Mac", true, true, true], ["Mac", true, false, false],
  ["iPhone", true, true, false], ["iPhone", false, false, true], ["iPhone", false, true, true],
  ["Windows", true, true, true], ["Linux", true, true, true],
]) test(`${platform}: slow Create (other pane ${otherPane}, autofocus ${autofocus})`, async t => {
  const desktop = platform !== "iPhone";
  const page = await createPage(t, desktop, platform === "Mac" ? "Macintosh" : platform);
  const old = { id: "old", name: "In progress", project: "App" };
  const created = { id: "new", name: "New work", project: "App" };
  const publish = sessions => page.evaluate(sessions => window.publish({
    sessions, views: Object.fromEntries(sessions.map(s => [s.id, { state: "working" }])),
  }), sessions);
  const settings = page.getByRole("button", { name: "Settings…" });
  if (desktop) {
    const sheet = page.getByRole("dialog", { name: "Settings" });
    const toggle = sheet.getByRole("checkbox", { name: "Open New Sessions" });
    await page.locator("#mac-workspace-options").click();
    await settings.click();
    await sheet.getByRole("button", { name: "General", exact: true }).click();
    assert.equal(await toggle.isChecked(), true);
    await toggle.uncheck();
    if (autofocus) await toggle.check();
    await sheet.getByRole("button", { name: "Done" }).click();
    await page.reload();
    await page.locator("#mac-workspace-options").click();
    await settings.click();
    await sheet.getByRole("button", { name: "General", exact: true }).click();
    assert.equal(await toggle.isChecked(), autofocus);
    if (process.env.MAC_SETTINGS_EVIDENCE && !autofocus) {
      await page.screenshot({ path: `${process.env.MAC_SETTINGS_EVIDENCE}/settings.png` });
    }
    await sheet.getByRole("button", { name: "Done" }).click();
  } else {
    assert.ok(await settings.isHidden());
    const options = page.getByRole("button", {name:"List options"});
    const toggle = page.getByRole("checkbox", {name:"Open New Sessions"});
    await options.click();
    const openSettings = page.getByRole("button", { name: "Settings…", exact: true });
    await openSettings.click();
    assert.ok(await toggle.isChecked());
    if (!autofocus) {
      await toggle.uncheck();
      await page.reload();
      await options.click();
      await openSettings.click();
      assert.ok(!await toggle.isChecked());
    }
    await page.getByRole("dialog", {name:"Settings"}).getByRole("button", {name:"Done"}).click();
  }
  await publish([old]);
  await page.getByRole("button", { name: "New session" }).tap();
  if (platform === "iPhone") await page.locator("#create-sheet").getByLabel("Project", { exact: true }).selectOption("App");
  await page.getByRole("button", { name: "Create session" }).tap();
  await page.locator("#create-sheet").waitFor({ state: "hidden" });
  if (otherPane) {
    const row = page.getByRole("button", { name: "In progress: working", exact: true });
    assert.equal(await row.getAttribute("data-session-id"), old.id);
    await row.tap();
    await page.waitForFunction(() => window.attachments?.includes("old"));
  }
  if (!lateSnapshot) await publish([old, created]);
  const completingInSettings = platform === "iPhone" && !otherPane && autofocus && lateSnapshot;
  if (completingInSettings) {
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
  }
  // A Mac create hint goes to Recent Messages; it must not open the attached info panel.
  const hint = desktop ? "Created New work" : undefined;
  await page.evaluate(([session, hint]) => completeCreate({ session, hint }), [created, hint]);
  await waitForRecentMessage(page, "Created New work");
  if (lateSnapshot) await publish([old, created]);
  if (completingInSettings) {
    assert.deepEqual(await page.evaluate(() => window.attachments || []), []);
    await page.getByRole("dialog", {name:"Settings"}).getByRole("button", {name:"Done"}).click();
  }
  const expected = autofocus && (desktop || !otherPane);
  const active = expected ? created : otherPane ? old : null;
  if (expected) await page.waitForFunction(() => window.attachments?.includes("new"));
  if (platform === "Mac" && expected) {
    assert.equal(await page.locator("#terminal-info").getAttribute("aria-expanded"), "false");
    assert.ok(await page.locator("#placeholder").isHidden());
  }
  assert.equal(await page.locator("#title").textContent(), active?.name || "Workspace");
  assert.deepEqual(await page.locator("#sessions .row[aria-current=true]").evaluateAll(rows =>
    rows.map(row => row.dataset.sessionId)), active ? [active.id] : []);
  assert.deepEqual(await page.evaluate(() => window.attachments || []), [
    ...(otherPane ? ["old"] : []), ...(expected ? ["new"] : []),
  ]);
  assert.equal(await page.evaluate(() => window.detaches || 0), 0);
  if (platform === "iPhone" && otherPane) {
    await page.keyboard.type("x");
    await page.waitForFunction(() => window.inputs?.some(input => input.data[0] === 120));
  }
  if (process.env.CREATE_FOCUS_EVIDENCE) {
    await page.screenshot({ path: `${process.env.CREATE_FOCUS_EVIDENCE}/${platform}-${expected ? "created" : "preserved"}.png` });
  }
});

for (const [platform, behavior] of [
  ["iPhone", "open"], ["iPhone", "disabled"], ["iPhone", "navigated"], ["Android", "open"],
]) test(`${platform}: Create from terminal Actions (${behavior})`, async t => {
  const page = await createPage(t, false, platform);
  const old = { id: "old", name: "In progress", project: "Tools" };
  const fresh = { id: "new", name: "New work", project: "Tools" };
  const other = { id: "other", name: "Other work", project: "Tools" };
  if (behavior === "disabled") await page.evaluate(() => localStorage.setItem("autoFocusNewSession", "false"));
  await page.evaluate(sessions => publish({
    sessions, views: { old: { state: "working" }, other: { state: "working" } },
  }), [old, other]);
  await page.getByRole("button", { name: "In progress: working", exact: true }).tap();
  await page.getByRole("button", { name: "More", exact: true }).tap();
  await page.locator("#manage-sheet").getByRole("button", { name: "New Session", exact: true }).tap();
  const form = page.locator("#create-form");
  assert.equal(await form.locator('[name="Project"]').inputValue(), "");
  await form.locator('[name="Project"]').selectOption("Tools");
  await form.locator('[name="Agent"]').selectOption("codex");
  if (platform === "iPhone" && behavior === "open") {
    await form.getByRole("textbox", { name: "First prompt" }).fill("Check terminal layout");
    await page.evaluate(() => {
      Object.defineProperties(visualViewport, {
        height: { value: 450, configurable: true },
        offsetTop: { value: 120, configurable: true },
      });
      visualViewport.dispatchEvent(new Event("resize"));
      visualViewport.dispatchEvent(new Event("scroll"));
    });
  }
  await form.getByRole("button", { name: "Create session" }).tap();
  await page.evaluate(session => completeCreate({ session }), fresh);
  await waitForRecentMessage(page, "Created New work");
  if (behavior === "navigated") {
    await page.getByRole("button", { name: "‹ Sessions" }).tap();
    await page.getByRole("button", { name: "Other work: working", exact: true }).tap();
  }
  for (const state of ["parked", "working"]) {
    await page.evaluate(({ sessions, state }) => publish({
      sessions, views: { old: { state: "working" }, other: { state: "working" }, new: { state } },
    }), { sessions: [old, other, fresh], state });
    if (state === "parked" && behavior === "open") {
      assert.equal(await page.locator("#title").textContent(), fresh.name);
      assert.deepEqual(await page.evaluate(() => attachments), ["old"]);
    }
  }
  const expected = behavior === "open" ? fresh : behavior === "navigated" ? other : old;
  await page.waitForFunction(id => window.attachments?.includes(id), expected.id);
  assert.equal(await page.locator("#title").textContent(), expected.name);
  assert.deepEqual(await page.evaluate(() => [attachments, window.detaches || 0]),
    expected === old ? [["old"], 0] : [["old", expected.id], 1]);
  await page.keyboard.type("x");
  await page.waitForFunction(() => window.inputs?.some(input => input.data[0] === 120));
  if (platform === "iPhone" && behavior === "open") {
    const checkDockedBar = async offsetTop => {
      const { headerTop, gap } = await page.evaluate(() => ({
        headerTop: document.querySelector("#detail > header").getBoundingClientRect().top - visualViewport.offsetTop,
        gap: visualViewport.offsetTop + visualViewport.height -
          document.querySelector(".terminal-keybar").getBoundingClientRect().bottom,
      }));
      assert.ok(headerTop >= 0, `terminal toolbar clipped at offset ${offsetTop}`);
      assert.equal(gap, 8, `key bar off the keyboard at offset ${offsetTop}`);
    };
    await checkDockedBar(120);
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "offsetTop", { value: 0 });
      visualViewport.dispatchEvent(new Event("scroll"));
    });
    await checkDockedBar(0);
  }
  if (behavior === "open" && process.env.CREATE_FOCUS_EVIDENCE) {
    await page.getByText("New work terminal", { exact: true }).waitFor();
    await page.screenshot({ path: `${process.env.CREATE_FOCUS_EVIDENCE}/${platform}-actions.png` });
  }
});

test("Mac New Session submits the current core default or the draft's explicit choice", async t => {
  const page = await createPage(t, true);
  const sheet = page.locator("#create-sheet");
  const picker = sheet.locator('[name="Agent"]');
  const submit = sheet.getByRole("button", { name: "Create session" });
  await page.evaluate(() => {
    window.fixtureConfig = { last_agent: "codex", projects: { Alpha: {}, Beta: {} } };
    localStorage.setItem("prompt:fixture.example", "Keep the draft");
  });
  const expected = [];
  for (const [last, initial, explicit, excluded, offered] of [
    ["codex", "codex", null],                      // untouched, no agent interaction
    ["codex", "codex", "opencode"],                // explicit choice across projects and reconnect
    ["opencode", "opencode", null],                // freshly read core choice
    [undefined, "claude", null],                   // unset default
    [undefined, "claude", null, [], ["codex","claude"]],
    ["retired", "claude", null],                   // absent from AgentOptions
    ["codex", "opencode", null, ["codex","claude"]], // hidden by the core's picker settings
    ["retired", "codex", null, [], ["codex","claude"]], // fallback follows served order
    ["agy", "antigravity", null, [], ["claude","antigravity"]],
  ]) {
    await page.evaluate(([last, excluded, offered]) => {
      fixtureConfig.last_agent = last;
      fixtureConfig.excluded_agents = excluded;
      window.fixtureAgents = offered?.map(name => ({ name }));
    }, [last, excluded, offered]);
    await page.locator("#new").click();
    await sheet.waitFor();
    assert.equal(await picker.inputValue(), initial);
    if (!expected.length) {
      assert.equal(await sheet.locator('[name="Prompt"]').inputValue(), "Keep the draft");
      if (process.env.CREATE_AGENT_EVIDENCE) {
        await page.screenshot({ path: `${process.env.CREATE_AGENT_EVIDENCE}/default.png` });
      }
    }
    if (explicit) {
      await sheet.getByRole("button", { name: "Agent and model" }).click();
      await sheet.getByRole("group", { name: agentLabel(explicit), exact: true }).getByRole("menuitemradio", { name: "Default" }).click();
    }
    await sheet.locator('[name="Project"]').selectOption("Beta");
    assert.equal(await picker.inputValue(), explicit ?? initial);
    if (explicit) {
      await page.evaluate(() => publish({ err: "offline", sessions: [], views: {} }));
      assert.ok(await submit.isDisabled());
      await page.locator("#create-form").evaluate(form => form.requestSubmit());
      assert.equal(await page.evaluate(() => creates.length), expected.length);
      await page.evaluate(() => publish({ sessions: [], views: {} }));
      assert.equal(await picker.inputValue(), explicit);
    }
    await submit.click();
    expected.push({ Project: "Beta", Agent: explicit ?? initial });
    assert.deepEqual(await page.evaluate(() => creates.map(({ Project, Agent }) => ({ Project, Agent }))), expected);
    await page.evaluate(() => completeCreate({ session: { name: "fixture" } }));
    await waitForRecentMessage(page, "Created fixture");
  }
  if (process.env.CREATE_AGENT_EVIDENCE) await writeFile(`${process.env.CREATE_AGENT_EVIDENCE}/requests.json`,
    JSON.stringify(await page.evaluate(() => creates), null, 2));
});

test("iPhone: cancelling New preserves the prompt through reload without creating a session", async t => {
  const page = await createPage(t);
  const open = page.getByRole("button", { name: "New session" });
  const prompt = page.getByRole("textbox", { name: "First prompt", exact: true });
  const draft = "Check the iPhone workflow\nand report back.";
  await open.tap();
  const project = page.locator("#create-form").getByLabel("Project", { exact: true });
  await project.selectOption("Repo");
  await prompt.fill(draft);
  await page.getByRole("button", { name: "Cancel", exact: true }).tap();
  await page.locator("#create-sheet").waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.creates), []);
  await page.reload();
  await open.tap();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(await project.inputValue(), "Repo");
  assert.deepEqual(await page.evaluate(() => window.creates), []);
});

test("OpenCode discovery belongs to its project; older cores create with native defaults", async t => {
  const page = await createPage(t);
  await page.evaluate(() => {
    window.fixtureConfig = { projects: { Alpha: {}, Beta: {} }, last_agent: "opencode",
      excluded_models: { codex: ["fixture-model", "default"] } };
    window.holdDiscovery = true;
  });
  await page.locator("#new").click();
  const sheet = page.locator("#create-sheet");
  const project = sheet.getByLabel("Project", {exact:true});
  const picker = sheet.getByLabel("Agent and model");
  await project.selectOption("Alpha");
  await sheet.getByText("Loading OpenCode choices…").waitFor();
  await page.evaluate(() => { window.holdDiscovery = false; window.oldCore = true; });
  await project.selectOption("Beta");
  const unavailable = sheet.getByText(/This core is too old/);
  await unavailable.waitFor();
  await page.evaluate(() => finishDiscovery({ opencode: { models:["stale"], agents:[{id:"stale"}] } }));
  assert.ok(await unavailable.isVisible());
  assert.ok(await sheet.getByLabel("OpenCode agent", {exact:true}).isHidden());
  assert.deepEqual(await picker.locator('optgroup[label="Codex"] option').allTextContents(), ["Default"]);
  assert.deepEqual(await picker.locator('optgroup[label="OpenCode"] option').allTextContents(), ["Default"]);
  await sheet.getByRole("button", {name:"Create session"}).tap();
  const [req] = await page.evaluate(() => creates);
  assert.deepEqual([req.Project, req.Agent, req.Model, req.Thinking, req.AutoSubmit],
    ["Beta", "opencode", "default", "", false]);
  assert.ok(!Object.hasOwn(req, "OpenCodeAgent"));
});

for (const desktop of [false, true]) test(`${desktop ? "Mac" : "iPhone"}: project and agent choices, resume and successful create warning`, async t => {
  const page = await createPage(t, desktop);
  const sheet = page.locator("#create-sheet");
  const field = name => sheet.locator(name === "Agent" ? 'select[name="Agent"]' : `[name="${name}"]:visible`);
  const agentTrigger = sheet.getByRole("button", { name: "Agent and model" });
  const agentMenu = sheet.getByRole("menu", { name: "Agent and model choices" });
  async function selectAgent(name, model = "default") {
    if (!desktop) return field("Agent").selectOption(model === "default" ? name : { label: model });
    await agentTrigger.click();
    await agentMenu.getByRole("group", { name: agentLabel(name), exact: true })
      .getByRole("menuitemradio", { name: modelLabel(model), exact: true }).click();
  }
  const open = page.getByRole("button", { name: "New session" });
  const submit = sheet.getByRole("button", { name: "Create session" });
  const evidence = process.env.CREATE_FIELDS_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  await open.tap();
  assert.equal(await field("Agent").inputValue(), "claude");
  await selectAgent("claude", "sonnet");
  await field("Thinking").selectOption("deep");
  await field("Project").selectOption("Tools");
  assert.equal(await field("Agent").inputValue(), "");
  assert.equal(await field("Dangerous").isChecked(), false);
  assert.ok(await submit.isDisabled());
  await page.locator("#create-form").evaluate(form => form.requestSubmit());
  assert.deepEqual(await page.evaluate(() => creates), []);
  await selectAgent("codex");
  assert.equal(await field("Thinking").inputValue(), "default");
  await field("Project").selectOption("Plain");
  assert.equal(await field("Agent").inputValue(), "claude");
  assert.ok(await field("Branch").isEnabled());
  assert.ok(await field("BaseBranch").isDisabled());
  await field("Project").selectOption("Repo");
  assert.equal(await field("BaseBranch").inputValue(), "trunk");
  assert.ok(await field("BaseBranch").isEnabled());
  await field("OpenCodeAgent").selectOption("plan");
  assert.deepEqual(await field("Agent").locator('optgroup[label="OpenCode"] option').allTextContents(),
    ["Default","provider/6.10","provider/6.2"]);
  await field("Thinking").selectOption("high");
  await selectAgent("opencode", "provider/6.2");
  assert.deepEqual(await field("Thinking").locator("option").allTextContents(), ["Default"]);
  assert.equal(await field("Thinking").inputValue(), "default");
  await selectAgent("codex");
  await selectAgent("opencode");
  assert.equal(await field("OpenCodeAgent").inputValue(), "plan");
  await field("Thinking").selectOption("high");
  if (evidence) await page.screenshot({ path: `${evidence}/${desktop ? "mac" : "iphone"}-opencode.png` });
  if (desktop) {
    await agentTrigger.focus();
    await page.keyboard.press("ArrowDown");
    await agentMenu.waitFor();
    const checked = agentMenu.getByRole("menuitemradio", { checked: true });
    await page.waitForFunction(() => document.activeElement.matches("#mac-agent-model-menu [aria-checked=true]"));
    await page.keyboard.press("ArrowUp");
    assert.equal(await checked.evaluate(el => el === document.activeElement), false);
    if (evidence) {
      for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${evidence}/mac-picker-${colorScheme}.png` });
      }
    }
    await page.keyboard.press("Escape");
    assert.ok(await agentMenu.isHidden());
    assert.ok(await sheet.isVisible());
    assert.equal(await agentTrigger.evaluate(el => el === document.activeElement), true);
  }
  await field("BaseBranch").fill("release");
  await field("Branch").fill("topic");
  assert.ok(await field("BaseBranch").isDisabled());
  await field("Prompt").fill("Check release");
  await submit.tap();
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await page.getByText("Creating session…").count(), 0, "a pending create is no toast");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("moomuxRecentMessages")), null);
  const hint = "Session created, but the first prompt was not delivered.";
  await page.evaluate(hint => {
    publish({ sessions: [{ id: "s", name: "topic", project: "Repo" }], views: { s: { state: "parked" } } });
    completeCreate({ session: { id: "s", name: "topic" }, hint });
  }, hint);
  await page.waitForFunction(hint => sessionStorage.getItem("moomuxRecentMessages")?.includes(hint), hint);
  await page.locator("#create-form").evaluate(form => form.requestSubmit());
  assert.deepEqual(await page.evaluate(() => creates), [{
    Project: "Repo", Name: "", Agent: "opencode", Branch: "topic", BaseBranch: "", Ticket: "", PR: "",
    Model: "provider/6.10#high", Thinking: "", OpenCodeAgent: "plan", Prompt: "Check release", AutoSubmit: true,
  }]);
  assert.equal(await page.locator("#title").textContent(), "topic");
  await page.locator("#placeholder").getByText(hint, { exact: true }).waitFor();
  await page.locator("#placeholder").getByText(hint, { exact: true }).waitFor();
  if (desktop) await page.getByRole("button", { name: "Workspace options" }).click();
  else {
    await page.getByRole("button", { name: "‹ Sessions" }).tap();
    await page.getByRole("button", { name: "List options" }).click();
  }
  await page.getByRole("button", { name: "Recent Messages…" }).click();
  const history = page.getByRole("dialog", { name: "Recent Messages" });
  await history.getByText(hint, { exact: true }).waitFor();
  assert.equal(await history.locator("time").count(), 1);
  if (evidence && desktop) await history.screenshot({ path: `${evidence}/recent-messages.png` });
  await history.getByRole("button", { name: "Done" }).click();
  if (evidence) {
    const platform = desktop ? "mac" : "iphone";
    await writeFile(`${evidence}/${platform}.json`, JSON.stringify({ requests: await page.evaluate(() => creates), hint }, null, 2));
    if (!desktop) await page.screenshot({ path: `${evidence}/hint.png` });
  }
  await open.tap();
  assert.equal(await field("Prompt").inputValue(), "");
  assert.equal(await page.evaluate(() => creates.length), 1);
});

test("new-branch base follows the project until edited; resuming a plain project sends only its branch", async t => {
  const page = await createPage(t);
  const open = page.getByRole("button", { name: "New session" });
  const sheet = page.locator("#create-sheet");
  const project = sheet.getByRole("combobox", { name: "Project", exact: true });
  const base = sheet.getByLabel("Base branch");
  const submit = sheet.getByRole("button", { name: "Create session" });
  for (const [index, expected] of [
    { Project: "App", Branch: "", BaseBranch: "", Agent: "claude" },
    { Project: "Repo", Branch: "", BaseBranch: "release", Agent: "opencode" },
    { Project: "Plain", Branch: "existing", BaseBranch: "", Agent: "claude" },
  ].entries()) {
    await open.tap();
    if (index === 0) {
      await project.selectOption("App");
      await base.fill("edited");
      await base.fill("main");
      await project.selectOption("Repo");
      assert.equal(await base.inputValue(), "trunk");
      await project.selectOption("App");
    } else if (index === 1) {
      await base.fill("release");
      await project.selectOption("Repo");
      assert.equal(await base.inputValue(), "release");
    } else {
      await project.selectOption("Plain");
      await sheet.getByLabel("Existing branch").fill("existing");
    }
    await submit.tap();
    const requests = await page.evaluate(() => creates);
    assert.equal(requests.length, index + 1);
    for (const [key, value] of Object.entries(expected)) assert.equal(requests[index][key], value);
    assert.ok(!Object.hasOwn(requests[index], "Dangerous"));
    await page.evaluate(() => completeCreate({ session: { name: "created" } }));
    await waitForRecentMessage(page, "Created created");
  }
});

test("iPhone: failed Create restores all fields and a deliberate retry submits once", async t => {
  const page = await createPage(t);
  const open = page.getByRole("button", { name: "New session" });
  const sheet = page.locator("#create-sheet");
  const field = name => sheet.locator(`[name="${name}"]`);
  const submit = sheet.getByRole("button", { name: "Create session" });
  const creates = () => page.evaluate(() => window.creates);
  const text = {
    Name: "Mobile retry", BaseBranch: "release", Prompt: "Inspect the draft",
    Ticket: "TEST-1", PR: "42", Thinking: "high", Model: "fixture-model",
  };
  const expected = {
    ...text, Project: "Tools", Agent: "codex", Branch: "", AutoSubmit: true, Dangerous: true,
  };
  await open.tap();
  await field("Project").selectOption("Tools");
  await field("Agent").selectOption({label:"Fixture model"});
  for (const [name, value] of Object.entries(text)) {
    if (name === "Model") continue;
    if (name === "Thinking") await field(name).selectOption(value);
    else await field(name).fill(value);
  }
  await field("Dangerous").check();
  await submit.tap();
  await sheet.waitFor({ state: "hidden" });
  // A second submit event and a tap on New while the bridge reply is pending.
  await page.locator("#create-form").evaluate(form => form.requestSubmit());
  await open.tap();
  assert.ok(await sheet.isHidden());
  assert.deepEqual(await creates(), [expected]);
  await page.evaluate(() => window.failCreate("fixture unavailable"));
  await sheet.waitFor();
  assert.match(await sheet.locator(".error").innerText(), /fixture unavailable/);
  for (const [name, value] of Object.entries(expected)) {
    if (name === "Agent" || name === "Model" || name === "AutoSubmit") continue;
    if (typeof value === "boolean") assert.equal(await field(name).isChecked(), value, name);
    else assert.equal(await field(name).inputValue(), value, name);
  }
  await submit.tap();
  await sheet.waitFor({ state: "hidden" });
  assert.deepEqual(await creates(), [expected, expected]);
  await page.evaluate(() => window.completeCreate({ session: { name: "Mobile retry" } }));
  await open.tap();
  await sheet.waitFor();
  assert.equal(await field("Prompt").inputValue(), "");
  assert.deepEqual(await creates(), [expected, expected]);
});

test("iPhone opens a new session that is still parked when Create replies", async t => {
  const page = await createPage(t);
  const created = { id: "new", name: "New work", project: "App" };
  const publish = state => page.evaluate(([s, state]) => window.publish({ sessions: [s], views: { new: { state } } }), [created, state]);
  await page.getByRole("button", { name: "New session" }).tap();
  await page.locator("#create-sheet").getByLabel("Project", { exact: true }).selectOption("App");
  await page.getByRole("button", { name: "Create session" }).tap();
  await page.locator("#create-sheet").waitFor({ state: "hidden" });
  // The core lists the row before tmux starts; the reply can beat the next snapshot.
  await publish("parked");
  await page.evaluate(session => completeCreate({ session, hint: "tmux session started in background" }), created);
  await page.getByText("tmux session started in background", { exact: true }).last().waitFor();
  assert.deepEqual(await page.evaluate(() => window.attachments || []), []);
  if (process.env.CREATE_FOCUS_EVIDENCE) await page.screenshot({ path: `${process.env.CREATE_FOCUS_EVIDENCE}/iphone-parked-wait.png` });
  await publish("working");
  await page.waitForFunction(() => window.attachments?.includes("new"));
  assert.equal(await page.locator("#title").textContent(), "New work");
  assert.ok(await page.locator("#terminal").isVisible());
  if (process.env.CREATE_FOCUS_EVIDENCE) await page.screenshot({ path: `${process.env.CREATE_FOCUS_EVIDENCE}/iphone-parked-create.png` });
});

// The chat's mic, in the first prompt: the words go in at the cursor and stay in the draft, and nothing is created.
for (const [platform, userAgent, desktop = false] of [
  ["Mac", "Macintosh", true], ["Windows", "Windows NT 10.0", true], ["Ubuntu", "X11; Ubuntu; Linux x86_64", true],
  ...phoneUserAgents,
]) test(`${platform}: the mic puts spoken words in the first prompt`, async t => {
  const page = await createPage(t, desktop, userAgent);
  await page.locator("#new").click();
  const sheet = page.getByRole("dialog", { name: "New session" });
  await sheet.getByLabel("Project", { exact: true }).selectOption("App");
  await fakeMic(page);
  const prompt = sheet.getByLabel("First prompt");
  await prompt.fill("hey  please");
  await prompt.evaluate(el => el.setSelectionRange(4, 4));
  const submit = sheet.getByRole("button", { name: "Create session" });
  let release;
  if (desktop) {
    await sheet.getByRole("button", { name: "Click to talk" }).click();
    release = () => sheet.getByRole("button", { name: "Click to stop" }).click();
  } else {
    const b = await sheet.getByRole("button", { name: "Hold to talk" }).boundingBox();
    const touch = await touchscreen(page);
    await touch.send("touchStart", [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }]);
    release = () => touch.send("touchEnd");
  }
  await page.waitForFunction(() => window.mic.recording);
  assert.ok(await sheet.locator("#prompt-mic").evaluate(b => b.classList.contains("recording")));
  assert.ok(await sheet.locator("#prompt-mic-hint").isVisible());
  assert.ok(await submit.isDisabled(), "no Create while the mic is on");
  await page.waitForTimeout(400);
  await release();
  await page.waitForFunction(() => document.querySelector("#create-form textarea").value !== "hey  please");
  assert.equal(await prompt.inputValue(), "hey check the logs please");
  assert.deepEqual(await page.evaluate(() => window.transcribes), [{ data: Buffer.from("clip").toString("base64") }]);
  assert.equal(await page.evaluate(() => window.mic.closed), 1, "the microphone is off once stopped");
  assert.equal(await page.evaluate(() => localStorage.getItem("prompt:fixture.example")), "hey check the logs please");
  assert.ok(await submit.isEnabled());
  assert.deepEqual(await page.evaluate(() => window.creates), []);
  if (!desktop) return;
  // Esc drops a clip and keeps the sheet open; the next Esc closes it.
  await sheet.getByRole("button", { name: "Click to talk" }).click();
  await page.waitForFunction(() => window.mic.recording);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.mic.recording);
  assert.ok(await sheet.isVisible());
  assert.equal(await page.evaluate(() => window.transcribes.length), 1);
  // A core with no voice input says how to set it up, with the README link.
  await page.evaluate(() => { window.transcribeReply = { code: "voice_setup", err: "Transcribe: whisper-cli is not installed" }; });
  await sheet.getByRole("button", { name: "Click to talk" }).click();
  await page.waitForFunction(() => window.mic.recording);
  await sheet.getByRole("button", { name: "Click to stop" }).click();
  await sheet.getByRole("link", { name: "Voice input in the moomux README" }).waitFor();
  assert.match(await sheet.locator(".error").textContent(), /^Whisper-cli is not installed\. Set it up/);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
});

for (const desktop of [false, true]) {
  test(`${desktop ? "Mac" : "iPhone"}: antigravity models, display names, and per-model thinking levels`, async t => {
    const page = await createPage(t, desktop);
    await page.evaluate(() => {
      window.fixtureConfig = { projects: { App: {} }, last_agent: "antigravity" };
      window.fixtureAgents = [
        {
          name: "antigravity",
          models: ["default", "gemini-pro-thinking", "gemini-pro-orchestrator"],
          model_names: {
            "gemini-pro-thinking": "Gemini Pro Thinking",
            "gemini-pro-orchestrator": "Gemini Pro Orchestrator",
          },
          thinking: ["low", "high"],
          model_thinking: {
            "gemini-pro-thinking": ["low", "high"],
            "gemini-pro-orchestrator": [],
          },
        },
        { name: "claude", models: ["default"] },
      ];
    });
    await page.locator("#new").click();
    const sheet = page.locator("#create-sheet");
    const field = name => sheet.locator(name === "Agent" ? 'select[name="Agent"]' : `[name="${name}"]:visible`);
    const agentTrigger = sheet.getByRole("button", { name: "Agent and model" });
    const agentMenu = sheet.getByRole("menu", { name: "Agent and model choices" });
    async function selectAgyModel(label) {
      if (!desktop) return field("Agent").selectOption({ label });
      await agentTrigger.click();
      await agentMenu.getByRole("group", { name: "Antigravity", exact: true })
        .getByRole("menuitemradio", { name: label, exact: true }).click();
    }
    if (!desktop) await sheet.getByLabel("Project", { exact: true }).selectOption("App");
    assert.equal(await field("Agent").inputValue(), "antigravity");
    // Model with per-model thinking levels shows the Thinking picker.
    await selectAgyModel("Gemini Pro Thinking");
    assert.deepEqual(await field("Thinking").locator("option").allTextContents(), ["Default", "Low", "High"]);
    await field("Thinking").selectOption("high");
    // Model with empty model_thinking hides the Thinking picker.
    await selectAgyModel("Gemini Pro Orchestrator");
    assert.equal(await sheet.locator('select[name="Thinking"]').isVisible(), false);
    await sheet.getByRole("button", { name: "Create session" }).click();
    const [req] = await page.evaluate(() => creates);
    assert.deepEqual([req.Agent, req.Model, req.Thinking], ["antigravity", "gemini-pro-orchestrator", "default"]);
  });
}

test("OpenCode options prefetch when opencode is visible, and skip when excluded", async t => {
  const page = await createPage(t, true);
  await page.evaluate(() => {
    window.fixtureConfig = { projects: { App: {} }, last_agent: "claude", excluded_agents: [] };
    window.calls = [];
  });
  await page.locator("#new").click();
  const sheet = page.locator("#create-sheet");
  await sheet.waitFor({ state: "visible" });
  const before = await page.evaluate(() => window.calls.filter(c => c === "OpenCodeOptions").length);
  assert.equal(before, 1, "should prefetch OpenCodeOptions when opencode is visible even though last_agent is claude");
  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });

  // Now exclude opencode in Settings and reopen.
  await page.evaluate(() => {
    window.calls.length = 0;
    window.fixtureConfig = { projects: { App: {} }, last_agent: "claude", excluded_agents: ["opencode"] };
  });
  await page.locator("#new").click();
  await sheet.waitFor({ state: "visible" });
  const after = await page.evaluate(() => window.calls.filter(c => c === "OpenCodeOptions").length);
  assert.equal(after, 0, "should not call OpenCodeOptions when opencode is excluded");
});
