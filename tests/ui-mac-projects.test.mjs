import assert from "node:assert/strict";
import { connect } from "node:net";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("Mac Projects: deliberate adds, edits, init choices and protected removal", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1100, height: 980 } });
  const trace = [];
  const socket = process.env.MOOMUX_DISPOSABLE_PROJECT_SOCKET;
  const root = process.env.MOOMUX_DISPOSABLE_PROJECT_ROOT || "/synthetic";
  const projects = { occupied: { repo: `${root}/occupied`, collapsed: true } };
  const order = [];
  const git = new Set();
  const evidence = process.env.MAC_PROJECT_EVIDENCE;
  if (evidence) t.after(() => writeFile(`${evidence}/wire.json`, JSON.stringify(trace, null, 2)));
  await page.exposeFunction("projectRPC", async action => {
    const { method, args } = action;
    if (args?.proj) assert.ok(args.proj.repo.startsWith(`${root}/`));
    trace.push(action);
    if (socket) {
      const peer = connect(socket);
      peer.setEncoding("utf8");
      peer.end(`${JSON.stringify(action)}\n`);
      let body = "";
      for await (const chunk of peer) body += chunk;
      const { result, code, err } = JSON.parse(body);
      if (method === "AddProject" && code === "not_git_repo" && err) return { code };
      if (err) throw Error(err);
      return result;
    }
    if (method === "Config") return { cfg: { projects, order } };
    // An older core: no rename and no setup scripts (tests/ui-project-scripts.test.mjs has the new one).
    if (method === "ListUserscripts") throw Error('unknown method "ListUserscripts"');
    if (method === "AgentOptions" || method === "Themes") return {};
    if (method === "MoveProject") {
      const names = [...new Set([...order, ...Object.keys(projects).sort()])];
      const index = names.indexOf(args.name);
      [names[index], names[index + args.delta]] = [names[index + args.delta], names[index]];
      order.splice(0, order.length, ...names);
      return {};
    }
    if (method === "RemoveProject") {
      if (args.name === "occupied") throw Error("project has sessions");
      delete projects[args.name];
    } else {
      if (method === "AddProject" && !git.has(args.proj.repo)) return { code: "not_git_repo" };
      if (method === "InitProjectAndAdd") git.add(args.proj.repo);
      projects[args.name] = { ...args.proj, kind: method === "AddPlainProject" ? "plain" : (args.proj.kind || "git") };
    }
    return {};
  });
  await page.addInitScript(root => {
    const local = new URL(location.href).searchParams.has("local-project-picker");
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = true;
    localStorage.setItem("host", local ? "" : "disposable.invalid");
    const folderSelections = [null, `${root}/trial`];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (command === "session_action") return window.projectRPC(args.action);
      if (command === "choose_project_folder") return folderSelections.shift();
      if (command === "list_font_families" || command === "take_pairing_links") return [];
    } } };
  }, root);
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  const picker = page.locator("#settings-project");
  const selectProject = name => picker.getByRole("radio", { name, exact: true }).locator("..").click();
  const sheet = page.locator("#project-sheet");
  const submit = async () => {
    await sheet.locator("#project-form").evaluate(f => { f.requestSubmit(); f.requestSubmit(); });
  };
  const writes = () => trace.filter(a => /^(Add|Init|Update|Remove)/.test(a.method));
  async function startAdd(name, folder = name) {
    await button("Add project…").click();
    await sheet.getByLabel("Repo path on the core").fill(`${root}/${folder}`);
    await sheet.getByLabel("Project name").fill(name);
    assert.ok(await sheet.getByLabel("Branch prefix").isHidden());
    assert.ok(await sheet.getByRole("button", { name: "Choose…", exact: true }).isHidden());
    if (evidence && name === "occupied") await sheet.screenshot({ path: `${evidence}/add.png` });
    await submit();
  }
  await page.locator("#mac-workspace-options").click();
  await button("Settings…").click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  assert.ok(await settings.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === "none"));
  if (evidence) {
    await page.emulateMedia({ colorScheme: "dark" });
    const { x, y, width, height } = await settings.boundingBox();
    await page.screenshot({ path: `${evidence}/settings-focus.png`,
      clip: { x: x - 8, y: y - 8, width: width + 16, height: height + 16 } });
    await page.emulateMedia({ colorScheme: "light" });
  }
  await startAdd("occupied");
  await sheet.getByText("That project name already exists.").waitFor();
  await button("Cancel").click();
  assert.equal(writes().length, 0);
  await startAdd("cancelled");
  await button("Init a git repo").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(writes().map(a => a.method), ["AddProject"]);
  await startAdd("plain");
  await button("Add as plain folder").click();
  await selectProject("plain");
  await button("Edit project…").click();
  assert.ok(await sheet.getByLabel("Base branch").isHidden());
  assert.ok(await sheet.getByLabel("Project name").isDisabled());
  await button("Cancel").click();
  await startAdd("trial");
  await button("Init a git repo").waitFor();
  if (evidence) await page.screenshot({ path: `${evidence}/choice.png` });
  await button("Init a git repo").click();
  await selectProject("trial");
  await button("Move project up").click();
  await picker.getByRole("radio").nth(1).and(picker.getByRole("radio", { name: "trial" })).waitFor();
  assert.ok(await picker.getByRole("radio", { name: "trial" }).isChecked());
  assert.deepEqual(trace.filter(a => a.method === "MoveProject"), [
    { method: "MoveProject", args: { name: "trial", delta: -1 } },
  ]);
  await button("Edit project…").click();
  await sheet.getByLabel("Base branch").fill("release");
  const disclosure = sheet.getByText("More options", { exact: true });
  await disclosure.click();
  assert.equal(await disclosure.evaluate(el => getComputedStyle(el).outlineStyle), "none");
  assert.equal(await disclosure.evaluate(el => getComputedStyle(el).boxShadow), "none");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.ok(await disclosure.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).boxShadow !== "none"));
  await sheet.getByLabel("Branch prefix").fill("work/");
  await sheet.getByLabel("Project emoji").fill("🌱");
  await sheet.getByLabel("Skip permission prompts").check();
  await submit();
  await sheet.waitFor({ state: "hidden" });
  await button("Edit project…").click();
  assert.equal(await sheet.getByLabel("Base branch").inputValue(), "release");
  assert.ok(await sheet.getByLabel("Branch prefix").isHidden());
  await sheet.getByText("More options", { exact: true }).click();
  assert.equal(await sheet.getByLabel("Branch prefix").inputValue(), "work/");
  assert.equal(await sheet.getByLabel("Project emoji").inputValue(), "🌱");
  assert.ok(await sheet.getByLabel("Skip permission prompts").isChecked());
  if (evidence) await page.screenshot({ path: `${evidence}/edit.png` });
  if (evidence) {
    await page.emulateMedia({ colorScheme: "dark" });
    await disclosure.click();
    await sheet.screenshot({ path: `${evidence}/project-focus.png` });
    await page.emulateMedia({ colorScheme: "light" });
  }
  await button("Cancel").click();
  await button("Remove project…").click();
  await button("Cancel").click();
  assert.equal(writes().filter(a => a.method === "RemoveProject").length, 0);
  await button("Remove project…").click();
  await button("Remove project").click();
  await picker.getByRole("radio", {name:"trial"}).waitFor({ state: "detached" });
  // Removing the config kept the initialized repository; no second init needed.
  await startAdd("existing", "trial");
  await selectProject("existing");
  await selectProject("occupied");
  await button("Remove project…").click();
  if (evidence) await page.screenshot({ path: `${evidence}/remove.png` });
  await button("Remove project").click();
  await page.locator("#project-status").getByText(/occupied:.*session/i).waitFor();
  assert.ok(await picker.getByRole("radio", {name:"occupied"}).isChecked());
  assert.deepEqual(writes().map(a => a.method), [
    "AddProject", "AddProject", "AddPlainProject", "AddProject", "InitProjectAndAdd",
    "UpdateProject", "RemoveProject", "AddProject", "RemoveProject",
  ]);
  const remoteWrites = writes().length;
  const localUrl = new URL(appUrl);
  localUrl.searchParams.set("local-project-picker", "1");
  await page.goto(localUrl.href);
  await page.locator("#mac-workspace-options").click();
  await button("Settings…").click();
  await button("Add project…").click();
  const repo = sheet.getByLabel("Repo path on the core");
  const choose = sheet.getByRole("button", { name: "Choose…" });
  await repo.fill(`${root}/manual`);
  await choose.click();
  assert.equal(await repo.inputValue(), `${root}/manual`);
  await choose.click();
  assert.equal(await repo.inputValue(), `${root}/trial`);
  if (evidence) await sheet.screenshot({ path: `${evidence}/add-local.png` });
  await sheet.getByRole("button", { name: "Cancel" }).click();
  assert.equal(writes().length, remoteWrites);
});
