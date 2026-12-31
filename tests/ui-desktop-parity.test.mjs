import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Windows and Ubuntu follow the Mac (docs/platform-parity.md). Windows always has a remote core;
// Mac and Ubuntu also have a local one.
const desktops = [
  { name: "Mac", ua: "Macintosh", modifier: "Meta", local: true },
  { name: "Windows", ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", modifier: "Control", local: false },
  { name: "Ubuntu", ua: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", modifier: "Control", local: true },
];
const pr = "https://github.com/o/r/pull/7";
const ticket = "https://linear.app/demo/issue/ENG-42/fix?view=a+b#notes";
const mergeLink = `mergeright://open?url=${encodeURIComponent(pr)}`;

// `installed` is what the native side answers about MergeRight (mergeright_installed off the Mac).
async function open(t, { ua, local }, { installed = true } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: ua, viewport: { width: 1060, height: 800 } });
  await page.addInitScript(({ local, installed, pr, ticket }) => {
    window.moomuxDesktop = true;
    if (local) window.moomuxLocalSocket = true;
    else localStorage.setItem("host", "fixture.invalid");
    window.calls = []; window.listeners = {}; window.keys = [];
    window.open = () => { throw Error("links must open through the Tauri command"); };
    const osc = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    window.__TAURI__ = {
      event: { async listen(name, callback) { listeners[name] = callback; return () => delete listeners[name]; } },
      core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") args.snapshots.onmessage({
          sessions: [{ id: "7", project: "Test", name: "Links", pr, ticket, agent: "claude" }],
          views: { 7: { state: "working" } },
        });
        if (method === "take_pairing_links") return [];
        if (method === "attach") {
          args.bytes.onmessage(new TextEncoder().encode(["\x1b[?2004hReady","/fixture/report.txt", "src/big.bin",
            osc("https://example.invalid/web", "web target")].join("\r\n")).buffer);
          return new Promise(() => {});
        }
        if (method === "keys") keys.push(args.data);
        calls.push([method, args]);
        if (method === "mergeright_link") return true;
        if (method === "mergeright_installed") return installed;
        if (method === "read_dropped_file") {
          if (args.path.endsWith("missing.txt")) throw "No such file or directory";
          return new TextEncoder().encode(`bytes of ${args.path}`).buffer;
        }
        const action = args?.action;
        if (action?.method === "SaveFile") return { path: `/remote/${action.args.name}` };
        if (action?.method === "ReadFile") {
          if (action.args.path === "src/big.bin") return { path: "/fixture/big.bin", truncated: true };
          return { path: "/fixture/report.txt", data: btoa("fixture only\n") };
        }
      } },
    };
  }, { local, installed, pr, ticket });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Links: working" }).click();
  return page;
}
const calls = (page, method) => page.evaluate(method => calls.filter(c => c[0] === method).map(c => c[1]), method);

for (const desktop of desktops) {
  test(`${desktop.name}: ${desktop.modifier}-click opens file paths in the preview and web links outside`, async t => {
    const page = await open(t, desktop);
    async function click(text, modifiers = [desktop.modifier]) {
      const row = page.locator(".xterm-rows > div").filter({ hasText: text });
      // xterm.js 6 puts its interactive screen above the text rows. Use the row's cell position.
      await row.hover({ position: { x: 10, y: 5 }, force: true });
      await row.click({ position: { x: 10, y: 5 }, modifiers, force: true });
    }
    const reads = () => page.evaluate(() => calls.filter(c => c[1]?.action?.method === "ReadFile").length);
    await click("/fixture/report.txt", []);
    assert.equal(await reads(), 0);
    await click("/fixture/report.txt");
    assert.equal(await page.locator("#file-content").textContent(), "fixture only\n");
    await page.getByRole("button", { name: "Back to terminal", exact: true }).click();
    assert.equal(await reads(), 1);

    await click("web target");
    const web = desktop.name === "Mac" ? "open_mac_terminal_url" : "open_external_url";
    await page.waitForFunction(method => calls.some(c => c[0] === method), web);
    assert.equal((await calls(page, web))[0].url, "https://example.invalid/web");

    // A file that cannot be previewed: a local core reveals it (the folder on Ubuntu); a remote one says so.
    await click("src/big.bin");
    if (desktop.local) {
      await page.waitForFunction(() => calls.some(c => c[0] === "reveal_mac_terminal_file"));
      assert.equal((await calls(page, "reveal_mac_terminal_file"))[0].path, "src/big.bin");
    } else {
      await page.getByRole("alertdialog").getByText(/Incomplete file reply/).waitFor();
    }
  });

  test(`${desktop.name}: MergeRight is detected and opens pull requests`, async t => {
    const mac = desktop.name === "Mac";
    const page = await open(t, desktop);
    await page.locator("#detach").click();
    const button = page.locator("#inspector-mergeright");
    await button.waitFor();

    await button.click();
    if (mac) await page.waitForFunction(() => calls.some(c => c[0] === "mergeright_link" && c[1].open === true));
    else {
      await page.waitForFunction(() => calls.some(c => c[0] === "open_external_url"));
      assert.deepEqual(await calls(page, "open_external_url"), [{ url: mergeLink }]);
    }

    // Disabling PR routing leaves tickets enabled.
    const prLink = page.locator("#mac-inspector-fields button").filter({ hasText: "pull/7" });
    const ticketLink = page.locator("#mac-inspector-fields button").filter({ hasText: "ENG-42" });
    await prLink.click();
    await ticketLink.click();
    await page.locator("#mac-workspace-options").click();
    await page.locator("#settings").click();
    await page.getByRole("button", { name: "General", exact: true }).click();
    const prs = page.getByLabel("Open PRs in MergeRight");
    assert.ok(await prs.isChecked());
    assert.ok(await page.getByLabel("Open tickets in MergeRight").isChecked());
    await prs.uncheck();
    if (mac && process.env.MERGE_SCREEN) await page.screenshot({ path: process.env.MERGE_SCREEN });
    await page.locator("#settings-sheet").getByRole("button", { name: "Done" }).click();
    await prLink.click();
    await ticketLink.click();
    if (mac) {
      await page.waitForFunction(() => calls.filter(c => c[0] === "open_inspector_tag").length === 4);
      assert.deepEqual((await calls(page, "open_inspector_tag")).map(a => a.mergeRight), [true, true, false, true]);
    } else {
      await page.waitForFunction(() => calls.filter(c => c[0] === "open_external_url").length === 5);
      const issue = `mergeright://open?url=${encodeURIComponent(ticket)}`;
      assert.deepEqual((await calls(page, "open_external_url")).map(a => a.url), [mergeLink, mergeLink, issue, pr, issue]);
    }
  });

  if (desktop.name !== "Mac") test(`${desktop.name}: without a mergeright: handler the MergeRight controls stay hidden`, async t => {
    const page = await open(t, desktop, { installed: false });
    await page.locator("#detach").click();
    await page.locator("#mac-inspector-fields button").filter({ hasText: "pull/7" }).waitFor();
    assert.ok(await page.locator("#inspector-mergeright").isHidden());
    await page.locator("#mac-workspace-options").click();
    await page.locator("#settings").click();
    await page.getByRole("button", { name: "General", exact: true }).click();
    assert.ok(await page.getByLabel("Open PRs in MergeRight").isHidden());
  });
}

// Windows uploads from the page's drop. Ubuntu gets only the window's drag-drop event: it types a
// local core's paths and uploads the files to a remote one.
const ubuntu = desktops.find(d => d.name === "Ubuntu");
for (const desktop of [...desktops.filter(d => d.name !== "Mac"), { ...ubuntu, local: false }]) {
  test(`${desktop.name}: dropping files ${desktop.local ? "types their local paths" : "uploads them to the remote computer"}`, async t => {
    const page = await open(t, desktop);
    await page.locator(".xterm-rows").getByText("Ready", { exact: true }).waitFor();
    const typed = index => page.evaluate(index => new TextDecoder().decode(new Uint8Array(keys[index])), index);
    const saves = () => page.evaluate(() => calls.filter(c => c[1]?.action?.method === "SaveFile").map(c => c[1].action.args));
    if (desktop.name === "Windows") {
      assert.deepEqual(await page.evaluate(() => Object.keys(listeners)), []);
      await page.locator(".terminal-surface").evaluate(el => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(["x"], "up.txt"));
        el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
      });
      await page.waitForFunction(() => keys.length === 1);
      assert.equal(await typed(0), "\x1b[200~/remote/up.txt \x1b[201~");
      return;
    }
    await page.waitForFunction(() => !!listeners["tauri://drag-drop"]);
    const rect = await page.locator(".terminal-surface").boundingBox();
    const drop = (paths, x = rect.x + 40, y = rect.y + 30) => page.evaluate(([paths, x, y]) => {
      const position = { x: x * devicePixelRatio, y: y * devicePixelRatio };
      listeners["tauri://drag-drop"]({ payload: { paths, position } });
    }, [paths, x, y]);
    // Outside the terminal nothing is typed; a control character is refused.
    await drop(["/a"], 1, 1);
    if (!desktop.local) {
      await drop(["/home/u/one.txt", "/home/u/missing.txt"]);
      await page.getByRole("alertdialog").getByText("missing.txt: No such file or directory").waitFor();
      assert.equal(await typed(0), "\x1b[200~/remote/one.txt \x1b[201~");
      assert.deepEqual(await saves(), [{ name: "one.txt", data: btoa("bytes of /home/u/one.txt") }]);
      assert.deepEqual((await calls(page, "read_dropped_file")).map(a => a.path), ["/home/u/one.txt", "/home/u/missing.txt"]);
      return;
    }
    await drop(["/home/u/one file.txt", "/tmp/it's $(x).txt"]);
    await page.waitForFunction(() => keys.length === 1);
    assert.equal(await typed(0), "\x1b[200~'/home/u/one file.txt' '/tmp/it'\\''s $(x).txt'\x1b[201~");
    await drop(["/tmp/bad\rpath"]);
    await page.getByRole("alertdialog").getByText(/not usable/).waitFor();
    assert.equal(await page.evaluate(() => keys.length), 1);
    assert.equal((await saves()).length, 0);
  });
}
