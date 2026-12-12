import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser, revealSearch } from "./ui-browser.mjs";

test("attached Mac menu commands and Info preserve the active pane and terminal input", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1200, height: 750 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.moomuxNativeMacMenus = true;
    if (localStorage.getItem("macTerminalRenderer") === null) localStorage.setItem("macTerminalRenderer", "web");
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
    window.nativeInput = (instance, data) => window.dispatchEvent(new CustomEvent("ghostty-input", { detail: { instance, data } }));
    window.nativeModal = [];
    window.webkit.messageHandlers.moomuxGhostty = { postMessage({ op, instance, blocked }) {
      if (op === "open") queueMicrotask(() => nativeInput(instance, { cols: 80, rows: 24 }));
      if (op === "show") window.focusedNative = instance;
      if (op === "modal") nativeModal.push({ instance, blocked });
    } };
    window.attaches = [];
    window.detaches = [];
    window.inputs = [];
    window.diffCalls = [];
    window.resizes = [];
    window.refreshes = 0;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.publish = (ids = ["One", "Two", "Parked"]) => args.snapshots.onmessage({
          sessions: ids.map(id => ({ id, name: id, project: "Demo", branch: `topic/${id}`, worktree_path: `/fixture/${id}` })),
          views: Object.fromEntries(ids.map(id => [id, {
            state: id === "Parked" ? "parked" : "working",
            quip: id === "Parked" ? "out to pasture" : "milking this for progress",
          }])),
        });
        publish();
        return new Promise(() => {});
      }
      if (cmd === "attach") {
        attaches.push(args.request);
        if (!args.request.native) args.bytes.onmessage(new TextEncoder().encode(`Attached to ${args.request.id}\r\n$ `).buffer);
        return new Promise(() => {});
      }
      if (cmd === "keys") inputs.push([args.instance, new TextDecoder().decode(Uint8Array.from(args.data))]);
      if (cmd === "detach") detaches.push(args.instance);
      if (cmd === "resize") resizes.push(args);
      if (cmd === "refresh_watch") refreshes++;
      if (cmd === "open_local_diff_tool") diffCalls.push(args);
      if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (cmd === "session_action" && args.action.method === "AgentOptions") return { agents: [{ name: "claude" }] };
      return [];
    } } };
  });
  await page.goto(appUrl);
  const info = page.locator("#terminal-info");
  const fields = page.locator("#mac-inspector-fields");
  const row = id => page.locator(`.row[data-session-id="${id}"]`);
  const route = (command, instance = "", revision) => page.evaluate(([cmd, pane, rev]) =>
    moomuxSessionCommand(cmd, rev ?? menu.revision, pane), [command, instance, revision]);
  const shortcut = () => route("info");
  const focusIsTerminal = () => page.evaluate(() => document.activeElement.matches(".xterm-helper-textarea"));
  assert.ok(await info.isHidden());
  await row("One").click();
  assert.ok(await focusIsTerminal());
  assert.equal(await route("refresh"), true);
  await page.waitForFunction(() => refreshes === 1 && menu.actions.refresh);
  assert.equal(await route("new"), true);
  const create = page.getByRole("dialog", { name: "New session" });
  await create.waitFor();
  if (process.env.MAC_MENU_EVIDENCE) {
    await page.screenshot({ path: `${process.env.MAC_MENU_EVIDENCE}/shortcut-create.png` });
  }
  assert.equal(await route("detach"), false);
  await create.getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea"));
  assert.equal(await route("show-archived"), true);
  assert.ok(await page.locator("#archived").isChecked());
  await page.waitForFunction(() => menu.actions["show-archived"] === "on");
  assert.equal(await route("show-archived"), true);
  assert.ok(!(await page.locator("#archived").isChecked()));
  // The menu's check follows the filter both ways.
  await page.waitForFunction(() => menu.actions["show-archived"] === "off");
  assert.equal(await route("sidebar"), true);
  assert.ok(await page.locator("#sessions").isHidden());
  assert.equal(await route("sidebar"), true);
  assert.ok(await page.locator("#sessions").isVisible());
  assert.ok(await focusIsTerminal());
  assert.equal(await route("zoom-in"), true);
  await page.waitForFunction(() => resizes.length > 0 && menu.actions["zoom-reset"]);
  if (process.env.MAC_MENU_EVIDENCE) {
    await page.screenshot({ path: `${process.env.MAC_MENU_EVIDENCE}/shortcut-zoom.png` });
  }
  assert.equal(await route("zoom-reset"), true);
  assert.equal(await page.locator("#mac-workspace-options").count(), 0);
  assert.ok(await page.locator("#mac-workspace-menu").isHidden());
  if (process.env.MAC_MENU_EVIDENCE) {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.locator("#detail > header").screenshot({ path: `${process.env.MAC_MENU_EVIDENCE}/toolbar-${colorScheme}.png` });
    }
  }
  const one = await page.evaluate(() => attaches[0].instance);
  await page.keyboard.type("i");
  await page.keyboard.press("Control+i"); // Terminal Tab; distinct from macOS Command-I.
  assert.ok(await fields.isHidden());
  await shortcut();
  await fields.getByText("topic/One").waitFor();
  assert.ok(await focusIsTerminal());
  assert.equal(await info.getAttribute("aria-expanded"), "true");
  assert.ok(await page.locator("#attach").isHidden());
  const bounds = await page.locator("#terminal").boundingBox();
  assert.ok(bounds.x + bounds.width <= (await page.locator("#placeholder").boundingBox()).x + 1);
  await page.evaluate(() => publish(["Two", "One", "Parked"]));
  await page.keyboard.type("x");
  if (process.env.MAC_INFO_EVIDENCE) await page.screenshot({ path: `${process.env.MAC_INFO_EVIDENCE}/info.png` });
  await info.click();
  assert.ok(await fields.isHidden());
  assert.ok(await focusIsTerminal());
  await page.keyboard.type("y");
  assert.equal(await route("diff"), false);
  assert.equal(await route("tags"), true);
  await page.locator("#edit-session-sheet").getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => menu.actions.computer);
  assert.equal(await route("computer"), true);
  await page.getByRole("dialog", { name: "Computers" }).getByRole("button", { name: "Close" }).click();
  await page.waitForFunction(() => menu.actions.about);
  assert.equal(await route("about"), true);
  await page.locator("#about-sheet").getByRole("button", { name: "Done" }).click();
  await page.waitForFunction(() => menu.actions["select-sessions"] === "start");
  assert.equal(await route("select-sessions"), true);
  await page.getByRole("region", { name: "Selected session actions" }).waitFor();
  await page.waitForFunction(() => menu.actions["select-sessions"] === "finish");
  assert.equal(await route("select-sessions"), true);
  await page.getByRole("region", { name: "Selected session actions" }).waitFor({ state: "hidden" });
  await page.waitForFunction(() => menu.actions.settings);
  assert.equal(await route("settings"), true);
  const settings = page.locator("#settings-sheet");
  await settings.waitFor();
  await settings.getByRole("button", {name: "General"}).click();
  await settings.locator("#diff-tool-path").fill("  /fixture/diff  ");
  await settings.locator("#diff-tool-args").fill("--label\ntwo words; $HOME");
  if (process.env.MAC_MENU_EVIDENCE) await settings.screenshot({path: `${process.env.MAC_MENU_EVIDENCE}/settings.png`});
  assert.equal(await route("diff"), false);
  assert.equal(await route("settings"), false);
  await settings.getByRole("button", {name: "Done"}).click();
  await page.waitForFunction(() => !document.getElementById("settings-sheet").open);
  assert.ok(await focusIsTerminal(), await page.evaluate(() => document.activeElement.outerHTML.slice(0, 250)));
  await page.waitForFunction(() => menu.actions.diff?.id === "One");
  const previous = await page.evaluate(() => menu.revision);
  assert.equal(await route("diff"), true);
  assert.ok(await focusIsTerminal());
  await page.keyboard.type("d"); // Ordinary d still goes to the same pane.
  assert.deepEqual(await page.evaluate(() => diffCalls), [
    { id: "One", executable: "/fixture/diff", arguments: ["--label", "two words; $HOME"] },
  ]);
  await revealSearch(page);
  await page.locator("#search").focus();
  assert.equal(await route("diff", "", previous), false);
  assert.equal(await route("diff"), false);
  await shortcut();
  assert.ok(await fields.isHidden());
  assert.equal(await page.evaluate(() => document.activeElement.id), "search");
  await info.click();
  assert.equal(await route("about"), true);
  await shortcut();
  assert.equal(await info.getAttribute("aria-expanded"), "true");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await row("Two").click();
  assert.ok(await fields.isHidden());
  await shortcut();
  await fields.getByText("topic/Two").waitFor();
  await row("One").click();
  assert.ok(await fields.isHidden());
  assert.ok(await focusIsTerminal());
  assert.deepEqual(await page.evaluate(() => inputs), [[one,"i"],[one,"\t"],[one,"x"],[one,"y"],[one,"d"]]);
  assert.deepEqual(await page.evaluate(() => attaches.map(a => a.id)), ["One", "Two"]);
  assert.deepEqual(await page.evaluate(() => detaches), []);
  await shortcut();
  assert.equal(await route("detach"), true);
  assert.ok(await info.isHidden());
  await fields.getByText("topic/One").waitFor(); // Detached landing page.
  await row("Parked").click();
  assert.equal(await route("attach"), false, "Attach does not start a parked session");
  if (process.env.MAC_MENU_EVIDENCE) {
    await page.locator("#detail > header").screenshot({ path: `${process.env.MAC_MENU_EVIDENCE}/toolbar-parked.png` });
  }
  await shortcut();
  assert.ok(await info.isHidden());
  assert.deepEqual(await page.evaluate(() => detaches), [one]);

  // A late callback from a retained trial renderer cannot open Info on another session.
  assert.equal(await route("settings"), true);
  await settings.getByRole("button", { name: "Terminal", exact: true }).click();
  await settings.getByRole("combobox", { name: "Terminal renderer" }).selectOption("native");
  await settings.getByRole("button", { name: "Done" }).click();
  await row("One").click();
  // A manual Detach is forgotten once the selection moves away (Swift re-attaches).
  await page.waitForFunction(() => attaches.at(-1)?.native);
  const native = await page.evaluate(() => attaches.at(-1).instance);
  await page.evaluate(() => {
    window.unmanagedModal = document.body.appendChild(document.createElement("dialog"));
    unmanagedModal.showModal();
  });
  await page.waitForFunction(instance => nativeModal.at(-1)?.instance === instance && nativeModal.at(-1)?.blocked, native);
  await page.evaluate(() => {
    const nested = document.body.appendChild(document.createElement("dialog"));
    nested.showModal();
    unmanagedModal.close();
    window.remainingModal = nested;
  });
  assert.equal(await page.evaluate(() => nativeModal.length), 1);
  await page.evaluate(() => remainingModal.close());
  await page.waitForFunction(instance => nativeModal.at(-1)?.instance === instance && nativeModal.at(-1)?.blocked === false, native);
  assert.equal(await route("diff", "stale-pane"), false);
  assert.equal(await route("diff", native), true);
  await page.waitForFunction(() => menu.terminal?.actions.diff?.id === "One");
  // The menu's check follows the filter while the native terminal has focus, too.
  const archivedCheck = () => page.evaluate(() => menu.terminal?.actions["show-archived"]);
  assert.equal(await archivedCheck(), "off");
  assert.equal(await route("show-archived", native), true);
  await page.waitForFunction(() => menu.terminal?.actions["show-archived"] === "on");
  assert.equal(await route("show-archived", native), true);
  await page.waitForFunction(() => menu.terminal?.actions["show-archived"] === "off");
  assert.equal(await route("settings", native), true);
  await settings.getByRole("button", {name: "Done"}).click();
  assert.equal(await page.evaluate(() => focusedNative), native);
  assert.deepEqual(await page.evaluate(() => diffCalls.map(call => call.id)), ["One", "One"]);
  await page.evaluate(id => nativeInput(id, { toggleInfo: true }), native);
  await fields.getByText("topic/One").waitFor();
  assert.equal(await page.evaluate(() => focusedNative), native);
  assert.equal(await route("settings", native), true);
  await settings.getByRole("button", { name: "Terminal", exact: true }).click();
  const renderer = settings.getByRole("combobox", { name: "Terminal renderer" });
  assert.equal(await renderer.inputValue(), "native");
  await renderer.selectOption("web");
  assert.equal(await page.evaluate(() => localStorage.getItem("macTerminalRenderer")), "web");
  assert.ok(await page.evaluate(() => !detaches.includes(attaches.at(-1).instance)));
  if (process.env.MAC_MENU_EVIDENCE) await settings.screenshot({ path: `${process.env.MAC_MENU_EVIDENCE}/renderer.png` });
  await settings.getByRole("button", { name: "Done" }).click();
  assert.equal(await page.evaluate(() => focusedNative), native);
  await row("Two").click();
  assert.equal(await route("diff", native), false);
  assert.equal(await page.locator("#renderer").inputValue(), "web");
  await page.evaluate(id => nativeInput(id, { toggleInfo: true }), native);
  assert.ok(await fields.isHidden());
  assert.ok(await focusIsTerminal());
});

test("Mac Session commands only open the current eligible selection’s editor", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh" });
  await page.addInitScript(() => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) {
      window.menuId = state?.id ?? null;
      window.menu = state;
    } } } };
    window.calls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.send = ids => args.snapshots.onmessage({
          sessions: ids.map(id => ({ id, name: id, project: "Fixture", ticket: `${id}-ticket` })),
          views: Object.fromEntries(ids.map(id => [id, { state: "parked" }])),
        });
        window.send(["One", "Two"]);
        return new Promise(() => {});
      }
      if (cmd === "session_action") {
        calls.push(args.action.method);
        if (args.action.method === "Config") return { cfg: { projects: {} } };
        if (args.action.method === "AgentOptions") return { agents: [{ name: "claude" }] };
      }
      return [];
    } } };
  });
  await page.goto(appUrl);
  const row = page.locator('[data-session-id="One"].row');
  const sheet = page.locator("#edit-session-sheet");
  const route = (command, revision) => page.evaluate(([command, revision]) =>
    window.moomuxSessionCommand(command, revision ?? menu.revision), [command, revision]);
  const enabled = id => page.waitForFunction(id => window.menuId === id, id);
  await enabled(null);
  const stale = await page.evaluate(() => menu.revision);
  await route("tags");
  assert.ok(await sheet.isHidden());
  await row.click();
  await enabled("One");
  await route("edit", stale);
  assert.ok(await sheet.isHidden());
  await route("tags");
  await enabled(null);
  assert.equal(await sheet.getByLabel("Ticket", { exact: true }).inputValue(), "One-ticket");
  assert.equal(await page.evaluate(() => document.activeElement.name), "ticket");
  if (process.env.MAC_COMMANDS_EVIDENCE) await page.screenshot({ path: `${process.env.MAC_COMMANDS_EVIDENCE}/tags.png` });
  await route("edit");
  assert.ok(await sheet.getByLabel("Name").isHidden());
  await page.evaluate(() => window.send(["Two", "One"]));
  await page.keyboard.press("Escape");
  await enabled("One");
  await page.waitForFunction(() => document.activeElement.matches('.row[data-session-id="One"]'));
  // The list keeps its row nodes, so the browser can restore focus before the sheet's close event runs.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
  await route("edit");
  assert.equal(await sheet.getByLabel("Name").inputValue(), "One");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await revealSearch(page);
  await page.locator("#search").focus();
  await enabled(null);
  await route("tags");
  assert.ok(await sheet.isHidden());
  // Focus a terminal text sink without attaching a real session.
  await page.evaluate(() => {
    const terminal = document.getElementById("terminal");
    terminal.hidden = false;
    const sink = document.createElement("textarea");
    terminal.append(sink);
    sink.focus();
  });
  await enabled(null);
  await page.keyboard.type("rt");
  await route("tags");
  assert.equal(await page.evaluate(() => document.activeElement.value), "rt");
  assert.ok(await sheet.isHidden());
  await row.focus();
  await enabled("One");
  await page.evaluate(() => window.send(["Two"]));
  await enabled(null);
  await route("edit");
  assert.ok(await sheet.isHidden());
  const calls = await page.evaluate(() => window.calls);
  assert.equal(calls.filter(m => m === "AgentOptions").length, 1);
  assert.ok(!calls.some(m => /^(Set|Rename|Delete|Kill|Review|Ensure)/.test(m)));
});
