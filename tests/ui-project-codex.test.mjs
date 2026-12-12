import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { engine, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const desktops = [["Mac", "Macintosh"], ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]];
const shots = process.env.PROJECT_CODEX_EVIDENCE;

async function openProjectSettings(t, userAgent, supported) {
  const phone = phoneUserAgents.some(([, agent]) => agent === userAgent);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage(phone
    ? { userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } }
    : { userAgent, viewport: { width: 1100, height: 760 } });
  await page.addInitScript(({ phone, supported }) => {
    if (!phone) {
      window.moomuxDesktop = true;
      window.moomuxLocalSocket = !navigator.userAgent.includes("Windows");
    }
    localStorage.setItem("host", "studio.test");
    window.moomuxAndroidClipboard = { postMessage() {} };
    window.moomuxAndroidLinks = { postMessage() { queueMicrotask(() => this.onmessage?.({ data: "[]" })); } };
    window.moomuxAndroidTerminalPreview = { postMessage() {} };
    const projects = {
      alpha: { repo: "/work/alpha", base_branch: "main", kind: "git" },
      beta: { repo: "/work/beta", kind: "plain" },
    };
    if (supported) {
      projects.alpha.codex_no_daemon = null;
      projects.beta.codex_no_daemon = true;
    }
    window.projectWrites = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") {
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      if (command !== "session_action") return [];
      const { method, args: input } = args.action;
      if (method === "Config") return { cfg: structuredClone({ projects, order: Object.keys(projects) }) };
      if (method === "ListUserscripts" && !supported) throw Error('unknown method "ListUserscripts"');
      if (method === "UpdateProject") {
        projectWrites.push(structuredClone(input));
        const previous = projects[input.name];
        projects[input.name] = input.proj;
        if (supported && !Object.hasOwn(input.proj, "codex_no_daemon")) {
          projects[input.name].codex_no_daemon = previous.codex_no_daemon;
        }
      }
      return {};
    } } };
  }, { phone, supported });
  await gotoStoredApp(page);
  const activate = locator => phone ? locator.tap() : locator.click();
  await activate(phone ? page.getByRole("button", { name: "List options" }) : page.locator("#mac-workspace-options"));
  await activate(page.getByRole("button", { name: "Settings…", exact: true }));
  const settings = phone ? page.locator("#phone-settings") : page.getByRole("dialog", { name: "Settings", exact: true });
  if (phone) await activate(settings.getByRole("button", { name: "Projects", exact: true }));

  const form = page.locator("#project-sheet");
  const option = form.getByLabel("Run Codex separately");
  const openOptions = () => activate(form.getByText("More options", { exact: true }));
  async function edit(name) {
    await settings.locator("#settings-project").getByRole("radio", { name, exact: true }).check({ force: true });
    await activate(settings.getByRole("button", { name: "Edit project…" }));
    await openOptions();
  }
  async function save(name) {
    await activate(form.getByRole("button", { name: "Save", exact: true }));
    await settings.locator("#project-status").getByText(`${name}: saved.`, { exact: true }).waitFor();
  }
  return { page, phone, settings, form, option, activate, openOptions, edit, save };
}

for (const [platform, userAgent] of [...desktops, ...phoneUserAgents]) {
  test(`${platform}: Codex project option round-trips for Git and plain projects`, async t => {
    const { page, phone, settings, form, option, activate, openOptions, edit, save } =
      await openProjectSettings(t, userAgent, true);

    await edit("alpha");
    assert.ok(await option.isVisible());
    assert.equal(await option.isChecked(), false);
    await activate(option);
    await save("alpha");

    await edit("alpha");
    assert.ok(await option.isChecked());
    if (shots && ["Mac", "iPhone"].includes(platform)) {
      await mkdir(shots, { recursive: true });
      const viewport = page.viewportSize();
      if (phone) await page.setViewportSize({ width: 430, height: 932 });
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${shots}/${engine}-${phone ? "phone" : "desktop"}-${colorScheme}.png` });
      }
      if (phone) await page.setViewportSize(viewport);
    }
    await form.getByLabel("Project emoji").fill("🚀");
    await save("alpha");
    await edit("alpha");
    assert.ok(await option.isChecked());
    await activate(form.getByRole("button", { name: "Cancel", exact: true }));

    await edit("beta");
    assert.ok(await option.isChecked());
    await activate(option);
    await save("beta");
    await edit("beta");
    assert.ok(await option.isVisible());
    assert.equal(await option.isChecked(), false);
    await activate(form.getByRole("button", { name: "Cancel", exact: true }));
    const writes = await page.evaluate(() => window.projectWrites);
    assert.deepEqual(writes.map(({ name, proj }) => [name, proj.codex_no_daemon]),
      [["alpha", true], ["alpha", undefined], ["beta", false]]);
    assert.equal(Object.hasOwn(writes[1].proj, "codex_no_daemon"), false);

    if (!phone) {
      await activate(settings.getByRole("button", { name: "Add project…" }));
      await openOptions();
      assert.equal(await option.count(), 0);
    }
  });

  test(`${platform}: an older core never receives the Codex project option`, async t => {
    const { page, form, option, edit, save } = await openProjectSettings(t, userAgent, false);
    await edit("alpha");
    assert.equal(await option.count(), 0);
    await form.getByLabel("Project emoji").fill("🚀");
    await save("alpha");
    assert.deepEqual(await page.evaluate(() => window.projectWrites), [{ name: "alpha",
      proj: { repo: "/work/alpha", base_branch: "main", kind: "git", emoji: "🚀", dangerous: false, no_worktree: false } }]);
  });
}
