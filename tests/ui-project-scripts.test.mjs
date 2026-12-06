import assert from "node:assert/strict";
import test from "node:test";
import { mkdir } from "node:fs/promises";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

// Set to a folder to save screenshots of the project form with its scripts.
const shots = process.env.PROJECT_SCRIPTS_EVIDENCE;

async function openPage(browser, userAgent, oldCore) {
  const phone = phoneUserAgents.some(([, agent]) => agent === userAgent);
  const page = await browser.newPage(phone
    ? { userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } }
    : { userAgent, viewport: { width: 1100, height: 980 } });
  await page.addInitScript(oldCore => {
    if (!navigator.userAgent.includes("Mobile") && !navigator.userAgent.includes("iPhone")) {
      window.moomuxDesktop = true;
      window.moomuxLocalSocket = !navigator.userAgent.includes("Windows");
    }
    localStorage.setItem("host", "studio.test");
    window.moomuxAndroidClipboard = { postMessage() {} };
    window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage?.({ data: "[]" })); } };
    window.moomuxAndroidTerminalPreview = { postMessage() {} };
    const projects = { alpha: { repo: "/work/alpha", base_branch: "main", kind: "git" }, beta: { repo: "/work/beta", kind: "git" } };
    const order = ["alpha", "beta"];
    const files = {
      "/worktree-create/10-env.sh": { data: btoa("#!/bin/sh\ncp .env.example .env\n"), mode: 0o755 },
      "alpha/worktree-create/seed.sh": { data: btoa("#!/bin/sh\necho seed\n"), mode: 0o755 },
    };
    window.writes = [];
    window.scriptFiles = files;
    const key = a => `${a.project || ""}/${a.event}/${a.name}`;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (command === "list_font_families" || command === "take_pairing_links") return [];
      if (command !== "session_action") return [];
      const { method, args: input } = args.action;
      if (method === "Config") return { cfg: structuredClone({ projects, order }) };
      if (method === "AgentOptions" || method === "Themes") return {};
      if (/Userscript|RenameProject/.test(method)) {
        window.probed = true;
        if (oldCore) throw Error(`unknown method "${method}"`);
        if (method !== "ListUserscripts" && method !== "ReadUserscript") writes.push([method, input]);
      }
      if (method === "ListUserscripts") {
        const userscripts = Object.entries(files).filter(([k]) => k.startsWith("/") || k.startsWith(`${input.project}/`))
          .map(([k, f]) => { const [project, event, name] = k.split("/"); return { ...(project && { project }), event, name, executable: !!(f.mode & 0o111), size: atob(f.data).length }; });
        return userscripts.length ? { userscripts } : {};
      }
      if (method === "ReadUserscript") return { data: files[key(input)].data };
      if (method === "WriteUserscript") { files[key(input)] = { data: input.data, mode: files[key(input)]?.mode ?? 0o755 }; return { ok: true }; }
      if (method === "DeleteUserscript") { delete files[key(input)]; return { ok: true }; }
      if (method === "RenameProject") {
        if (projects[input.new_name]) throw Error(`project "${input.new_name}" already exists`);
        projects[input.new_name] = projects[input.name];
        delete projects[input.name];
        order[order.indexOf(input.name)] = input.new_name;
        for (const k of Object.keys(files)) if (k.startsWith(`${input.name}/`)) {
          files[`${input.new_name}/${k.slice(input.name.length + 1)}`] = files[k];
          delete files[k];
        }
        return { cfg: structuredClone({ projects, order }) };
      }
      if (method === "UpdateProject") { writes.push([method, input]); projects[input.name] = input.proj; }
      return {};
    } } };
  }, oldCore);
  await page.goto(appUrl);
  let list;
  if (phone) {
    await page.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
    const sheet = page.locator("#phone-settings");
    await sheet.getByRole("button", { name: "Projects", exact: true }).click();
    list = sheet;
  } else {
    await page.locator("#mac-workspace-options").click();
    await page.getByRole("button", { name: "Settings…", exact: true }).click();
    list = page.getByRole("dialog", { name: "Settings", exact: true });
  }
  const editProject = async name => {
    await list.locator("#settings-project").getByRole("radio", { name, exact: true }).check({ force: true });
    await list.getByRole("button", { name: "Edit project…" }).click();
  };
  return { page, list, editProject, form: page.locator("#project-sheet") };
}

const desktops = [["Mac", "Macintosh"], ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]];
for (const [platform, userAgent] of [...desktops, ...phoneUserAgents]) {
  test(`${platform} renames a project and edits its setup scripts`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const { page, list, editProject, form } = await openPage(browser, userAgent, false);
    const tap = locator => desktops.some(([name]) => name === platform) ? locator.click() : locator.tap();
    await editProject("alpha");
    const name = form.getByLabel("Project name");
    await page.waitForFunction(() => !document.querySelector("#project-form [name=name]").disabled);
    const scripts = form.locator("#project-script-list");
    await scripts.getByText("seed.sh").waitFor();
    await scripts.getByText("10-env.sh").waitFor();
    assert.match(await scripts.locator("li", { hasText: "10-env.sh" }).textContent(), /All projects/);

    // Add a script for this project.
    await tap(form.getByRole("button", { name: "Add Script…" }));
    await form.getByLabel("Script name").fill("20-deps.sh");
    await form.getByLabel("When the script runs").selectOption("worktree-delete");
    await form.getByLabel("Script contents").fill("#!/bin/sh\nnpm ci\n");
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${platform}-add-script.png` }); }
    await tap(form.getByRole("button", { name: "Save Script" }));
    await form.locator("#project-script-status").getByText("20-deps.sh saved.").waitFor();
    await scripts.getByText("20-deps.sh").waitFor();

    // Edit an existing script: its body loads, and only the body changes.
    await tap(form.getByRole("button", { name: "Edit seed.sh" }));
    const body = form.getByLabel("Script contents");
    await page.waitForFunction(() => document.querySelector("[name=script_body]").value.includes("echo seed"));
    assert.ok(await form.getByLabel("Script name").isDisabled());
    await body.fill("#!/bin/sh\necho seeded ✓\n");
    await tap(form.getByRole("button", { name: "Save Script" }));
    await form.locator("#project-script-status").getByText("seed.sh saved.").waitFor();

    // Remove asks for a second tap.
    await tap(form.getByRole("button", { name: "Remove 10-env.sh" }));
    assert.ok(await scripts.getByText("10-env.sh").isVisible());
    await tap(form.getByRole("button", { name: "Confirm removing 10-env.sh" }));
    await scripts.getByText("10-env.sh").waitFor({ state: "detached" });

    const written = await page.evaluate(() => writes);
    assert.deepEqual(written.map(([method, args]) => [method, args.project, args.event, args.name]), [
      ["WriteUserscript", "alpha", "worktree-delete", "20-deps.sh"],
      ["WriteUserscript", "alpha", "worktree-create", "seed.sh"],
      ["DeleteUserscript", "", "worktree-create", "10-env.sh"],
    ]);
    const decoded = await page.evaluate(() => new TextDecoder().decode(
      Uint8Array.from(atob(scriptFiles["alpha/worktree-create/seed.sh"].data), c => c.charCodeAt(0))));
    assert.equal(decoded, "#!/bin/sh\necho seeded ✓\n");
    if (shots) await page.screenshot({ path: `${shots}/${platform}-scripts.png` });

    // A taken name is refused before any write.
    await name.fill("beta");
    await tap(form.getByRole("button", { name: "Save" }));
    await form.getByText("That project name already exists.").waitFor();

    await name.fill("gamma");
    await tap(form.getByRole("button", { name: "Save" }));
    await page.locator("#project-status").getByText("gamma: saved.").waitFor();
    const renames = (await page.evaluate(() => writes)).slice(3);
    assert.deepEqual(renames.map(([method]) => method), ["RenameProject", "UpdateProject"]);
    assert.deepEqual(renames[0][1], { name: "alpha", new_name: "gamma" });
    assert.equal(renames[1][1].name, "gamma");
    const picker = list.locator("#settings-project");
    assert.ok(await picker.getByRole("radio", { name: "gamma" }).isChecked());
    assert.equal(await picker.getByRole("radio", { name: "alpha" }).count(), 0);

    // The scripts moved with the project.
    await editProject("gamma");
    await form.locator("#project-script-list").getByText("seed.sh").waitFor();
  });

  test(`${platform} hides rename and setup scripts on an older core`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const { page, editProject, form } = await openPage(browser, userAgent, true);
    await editProject("alpha");
    await form.getByLabel("Project emoji").waitFor({ state: "attached" });
    await page.waitForFunction(() => window.probed);
    assert.ok(await form.getByLabel("Project name").isDisabled());
    assert.ok(await form.locator("#project-scripts").isHidden());
  });
}
