import assert from "node:assert/strict";
import { test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

const uuid = n => `00000000-0000-4000-8000-00000000000${n}`;
async function launch(t, defaults, seeded = {}, phone = false, globals = {}) {
  const browser = await launchBrowser({ swiftImport: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: phone ? "iPhone" : "Macintosh", viewport: { width: phone ? 393 : 1040, height: 840 } });
  await page.addInitScript(({ defaults, seeded, phone, globals }) => {
    window.moomuxDesktop = !phone;
    Object.assign(window, globals);
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      for (const [key, value] of Object.entries(seeded)) localStorage.setItem(key, value);
    }
    // An import that writes anything reloads the page. This document stays if it started after the
    // import, or if the import wrote nothing but its marker.
    const marker = "swiftSettingsImported";
    const others = () => JSON.stringify(Object.entries(localStorage).filter(([key]) => key !== marker).sort());
    const before = localStorage.getItem(marker) === null && others();
    window.importSettled = () => localStorage.getItem(marker) !== null && (!before || others() === before);
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "swift_defaults") return JSON.stringify(defaults);
      if (cmd === "watch") return new Promise(() => {});
      if (cmd === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  }, { defaults, seeded, phone, globals });
  await gotoStoredApp(page);
  await page.waitForFunction(() => window.importSettled());
  return page;
}
const stored = (page, keys) => page.evaluate(keys => Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)])), keys);

test("iPhone computers and snippets import with order, names and the current computer", async t => {
  const computers = { currentID: uuid(2), list: [
    { id: uuid(1), host: "100.64.0.1", port: 45876, codeName: "Studio", customName: "" },
    { id: uuid(2), host: "mac.example", port: 8765, codeName: "", customName: "Desk" }] };
  const snippets = [{ id: uuid(3), text: "/spawn ", submit: false }, { id: uuid(4), text: "y", submit: true, skill: false }];
  const page = await launch(t, { computers: JSON.stringify(computers), snippets: JSON.stringify(snippets),
    terminalFontSize: 13.4, hidesWhitespaceChanges: true, showFreeQuota: false }, {}, true);
  const got = await stored(page, ["computers", "host", "computer-name:100.64.0.1", "computer-nickname:mac.example:8765",
    "snippets", "terminalFontSize", "hidesWhitespaceChanges", "showFreeQuota"]);
  assert.deepEqual(JSON.parse(got.computers), ["100.64.0.1", "mac.example:8765"]);
  assert.equal(got.host, "mac.example:8765");
  assert.equal(got["computer-name:100.64.0.1"], "Studio");
  assert.equal(got["computer-nickname:mac.example:8765"], "Desk");
  assert.deepEqual(JSON.parse(got.snippets), snippets);
  assert.deepEqual([got.terminalFontSize, got.hidesWhitespaceChanges, got.showFreeQuota], ["13", "true", "false"]);
});

test("Mac preferences import; existing values win, malformed values are skipped, and it runs once", async t => {
  const page = await launch(t, { coreHost: "Core.Example.", corePort: 9000, sidebarOnRight: true, showProjectEmoji: false,
    listFontSize: 99, listFontFamily: "Menlo", autoFocusNewSession: "yes", mergeRightLinks: true,
    promptSnippets: JSON.stringify([{ id: uuid(5), text: "/review", submit: false }]) }, { showProjectEmoji: "true" });
  const keys = ["host", "sidebarOnRight", "showProjectEmoji", "listFontSize", "listFontFamily", "autoFocusNewSession", "mergeRightLinks"];
  assert.deepEqual(await stored(page, keys), { host: "core.example:9000", sidebarOnRight: "true", showProjectEmoji: "true",
    listFontSize: null, listFontFamily: "Menlo", autoFocusNewSession: null, mergeRightLinks: "true" });
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("promptSnippets"))),
    [{ id: uuid(5), text: "/review", submit: false }]);
  await page.evaluate(() => localStorage.removeItem("sidebarOnRight"));
  await page.reload();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => localStorage.getItem("sidebarOnRight")), null);
});

test("a loopback Mac core is not imported: the app reaches this Mac through the local socket", async t => {
  const page = await launch(t, { coreHost: "127.0.0.1", corePort: 45876, sidebarOnRight: true });
  assert.deepEqual(await stored(page, ["host", "sidebarOnRight"]), { host: null, sidebarOnRight: "true" });
});

test("the sandboxed App Store build keeps a loopback core: it has no local socket", async t => {
  const page = await launch(t, { coreHost: "localhost", corePort: 9000 }, {}, false, { moomuxSandboxed: true });
  assert.equal(await page.evaluate(() => localStorage.getItem("host")), "localhost:9000");
});

test("an unusable computer is skipped; the rest of the list still imports", async t => {
  const computers = { currentID: uuid(2), list: [
    { id: uuid(1), host: "fe80::1%en0", port: 45876, codeName: "Scoped", customName: "" },
    { id: uuid(2), host: "mac.example", port: 8765, codeName: "Studio" }] };
  const page = await launch(t, { computers: JSON.stringify(computers) }, {}, true);
  const got = await stored(page, ["computers", "host", "computer-name:mac.example:8765"]);
  assert.deepEqual(JSON.parse(got.computers), ["mac.example:8765"]);
  assert.equal(got.host, "mac.example:8765");
  assert.equal(got["computer-name:mac.example:8765"], "Studio");
});

test("a bracketed IPv6 core and a computer saved without a port both import", async t => {
  const mac = await launch(t, { coreHost: "[fd7a:115c::1]", corePort: 45877 });
  assert.equal(await mac.evaluate(() => localStorage.getItem("host")), "[fd7a:115c::1]:45877");
  const computers = { currentID: uuid(1), list: [{ id: uuid(1), host: "mac.example", codeName: "", customName: "" }] };
  const phone = await launch(t, { computers: JSON.stringify(computers) }, {}, true);
  assert.deepEqual(await stored(phone, ["computers", "host"]), { computers: JSON.stringify(["mac.example"]), host: "mac.example" });
});

test("a malformed computers list imports nothing", async t => {
  const page = await launch(t, { computers: JSON.stringify({ list: [{ id: uuid(1), host: "x y", port: 1, codeName: "", customName: "" }] }), snippets: "nope" });
  assert.deepEqual(await stored(page, ["computers", "host", "snippets"]), { computers: null, host: null, snippets: null });
});
