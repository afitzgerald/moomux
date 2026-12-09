import assert from "node:assert/strict";
import test from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

const platforms = [
  ["Mac", "Macintosh", "Mac"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "computer"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", "computer"],
];

async function desktop(t, userAgent, { fail } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: 1050, height: 910 } });
  const calls = [];
  await page.exposeFunction("record", call => calls.push(call));
  await page.addInitScript(fail => {
    // Seed once: forgetting the active computer reloads the page.
    if (!localStorage.getItem("seeded")) {
      localStorage.setItem("seeded", "1");
      localStorage.setItem("host", "a.example");
      localStorage.setItem("computers", JSON.stringify(["a.example", "b.example", "c.example"]));
    }
    window.moomuxDesktop = true;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "switch_computer" || command === "sweep_phone_browsers") await record([command, args.host]);
      if (command === "watch") {
        if (fail) throw fail;
        args.snapshots.onmessage({ sessions: [], views: {} });
        return new Promise(() => {});
      }
      return [];
    } } };
  }, fail);
  await gotoStoredApp(page);
  return { page, calls };
}

for (const [name, userAgent, device] of platforms) {
  test(`${name} saved computers can be renamed and forgotten`, async t => {
    const { page, calls } = await desktop(t, userAgent);
    const chooser = page.locator("#chooser");
    const button = (label, root = chooser) => root.getByRole("button", { name: label, exact: true });
    const rows = chooser.locator("[data-host]");
    const open = async () => {
      // The desktop reaches the chooser through Settings > General.
      await page.locator("#mac-workspace-options").click();
      await button("Settings…", page).click();
      await button("General", page).click();
      await button("Change core…", page).click();
      await chooser.waitFor();
    };
    await open();
    assert.deepEqual(await rows.allTextContents(), ["a.example", "b.example", "c.example"]);

    await button("Rename b.example").click();
    const dialog = page.getByRole("dialog", { name: "Rename", exact: true });
    await dialog.getByRole("textbox").fill(" Studio ");
    await button("Save", dialog).click();
    assert.deepEqual(await rows.allTextContents(), ["a.example", "Studio (b.example)", "c.example"]);

    const forget = page.getByRole("dialog", { name: "Forget Studio (b.example)?" });
    await button("Forget Studio (b.example)").click();
    await button("Cancel", forget).click();
    assert.equal(await rows.count(), 3);
    await button("Forget Studio (b.example)").click();
    await button("Forget", forget).click();
    assert.deepEqual(await rows.allTextContents(), ["a.example", "c.example"]);
    const switches = () => calls.filter(([command]) => command === "switch_computer");
    assert.deepEqual(switches(), [["switch_computer", "a.example"]], "forgetting an inactive computer must not reconnect");
    // The desktop session browser keeps data per computer; forgetting one drops it (mac_browser.m, desktop_browser.rs).
    assert.ok(calls.some(call => call.join() === "sweep_phone_browsers,b.example"));

    await button("Forget a.example").click();
    await button("Forget", page.getByRole("dialog", { name: "Forget a.example?" })).click();
    await page.waitForFunction(() => localStorage.getItem("host") === "c.example");
    // Forgetting the active computer reloads, and the reload may restore c.example again.
    assert.deepEqual([...new Set(switches().slice(1).map(([, host]) => host))], ["c.example"]);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("computers")).join() === "c.example");

    const evidence = process.env.MAC_COMPUTERS_EVIDENCE;
    if (evidence && name === "Mac") {
      await page.evaluate(() => localStorage.setItem("computers", JSON.stringify(["a.example", "c.example", "d.example"])));
      await page.reload();
      await open();
      await chooser.screenshot({ path: `${evidence}/chooser.png` });
    }
  });

  test(`${name} shows a friendly connection hint`, async t => {
    const { page } = await desktop(t, userAgent, { fail: "Connection refused (os error 61)" });
    await page.locator("#status").getByText(
      `Can't reach a.example. Check that Tailscale is on, on this ${device} and on a.example, and that it's awake.`,
      { exact: true }).waitFor();
  });
}

test("Mac Save computer stays enabled for an address that does not parse, and explains why", async t => {
  const { page } = await desktop(t, "Macintosh");
  await page.locator("#mac-workspace-options").click();
  await page.getByRole("button", { name: "Settings…", exact: true }).click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Change core…", exact: true }).click();
  await page.locator("#host").fill("not a host");
  const save = page.locator("#save-computer");
  assert.equal(await save.isEnabled(), true);
  await save.click();
  assert.match(await page.locator("#host").evaluate(el => el.validationMessage), /Enter a hostname or IP address/);
});
