import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { helpUrl, issuesUrl } from "../ui/brand.mjs";
import { androidUserAgent, appUrl, launchBrowser } from "./ui-browser.mjs";

const links = [["help-link", helpUrl], ["report-issue", issuesUrl]];
const clients = [
  { name: "Mac", userAgent: "Macintosh", phone: false },
  { name: "Windows", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/146.0.0.0 Safari/537.36", phone: false },
  { name: "Ubuntu", userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15", phone: false },
  { name: "iPhone", userAgent: "iPhone", phone: true },
  { name: "Android", userAgent: androidUserAgent, phone: true, android: true },
];

async function open(t, { userAgent, phone, android }, init) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, viewport: { width: phone ? 390 : 960, height: 790 } });
  await page.addInitScript(([phone, android]) => {
    window.moomuxDesktop = window.moomuxLocalSocket = !phone;
    localStorage.setItem("host", "fixture.invalid");
    window.opened = [];
    // Android opens links over the preview bridge; every other client invokes open_external_url.
    if (android) window.moomuxAndroidTerminalPreview = { postMessage(data) {
      const request = JSON.parse(data);
      opened.push(request.url);
      this.onmessage({ data: JSON.stringify({ id: request.id }) });
    } };
    window.__TAURI__ = { core: { Channel: class {}, invoke: async (cmd, args) => {
      if (cmd === "open_external_url") opened.push(args.url);
      else return new Promise(() => {});
    } } };
  }, [phone, !!android]);
  if (init) await page.addInitScript(init);
  await page.goto(appUrl);
  return page;
}

for (const client of clients) test(`${client.name} Help and Report an Issue open their pages`, async t => {
  const page = await open(t, client);
  const trigger = page.getByRole("button", { name: client.phone ? "List options" : "Workspace options" });
  const [help, report] = client.phone ? ["Help", "Report an Issue…"] : ["Moomux Help", "Report an Issue…"];
  for (const [id, url] of links) {
    await trigger.click();
    await page.getByRole("button", { name: id === "help-link" ? help : report, exact: true }).click();
    await page.waitForFunction(count => opened.length === count, links.findIndex(([x]) => x === id) + 1);
    assert.equal(await page.evaluate(() => opened.at(-1)), url);
  }
  assert.deepEqual(await page.evaluate(() => opened), [helpUrl, issuesUrl]);
});

test("Report an Issue leads to the issue forms", () => {
  assert.match(issuesUrl, /\/issues\/new\/choose$/);
  const folder = new URL("../.github/ISSUE_TEMPLATE/", import.meta.url);
  const forms = readdirSync(folder).filter(name => name !== "config.yml");
  assert.notEqual(forms.length, 0);
  // GitHub leaves a form without one of these keys out of the chooser, and says nothing.
  for (const name of forms) for (const key of ["name", "description", "body"]) {
    assert.match(readFileSync(new URL(name, folder), "utf8"), new RegExp(`^${key}:`, "m"), `${name} needs "${key}"`);
  }
});

test("the Mac menu bar commands open Help and Report an Issue", async t => {
  const page = await open(t, clients[0], () => {
    window.moomuxNativeMacMenus = true;
    window.webkit = { messageHandlers: { moomuxSessionMenu: { postMessage(state) { window.menu = state; } } } };
  });
  await page.waitForFunction(() => window.menu?.actions.help && window.menu.actions["report-issue"]);
  for (const command of ["help", "report-issue"]) {
    assert.equal(await page.evaluate(c => moomuxSessionCommand(c, menu.revision, ""), command), true);
  }
  await page.waitForFunction(() => opened.length === 2);
  assert.deepEqual(await page.evaluate(() => opened), [helpUrl, issuesUrl]);
});
