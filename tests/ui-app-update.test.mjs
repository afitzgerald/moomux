import assert from "node:assert/strict";
import { test } from "node:test";
import { appVersion, launchBrowser } from "./ui-browser.mjs";

for (const [name, reply, shown, sandboxed] of [["newer tag", { tag_name: "v99.0.0" }, true], ["newer Mac tag", { tag_name: "mac-v99.0.0" }, true],
  ["same tag", { tag_name: `v${appVersion}` }, false], ["older tag", { tag_name: "mac-v0.0.210" }, false],
  ["not found", null, false], ["App Store build", { tag_name: "v99.0.0" }, false, true]]) test(`Mac update notice: ${name}`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1040, height: 840 } });
  await page.route("https://api.github.com/repos/afitzgerald/moomux-tauri/releases/latest", route =>
    reply ? route.fulfill({ json: reply, headers: { "access-control-allow-origin": "*" } }) : route.fulfill({ status: 404, body: "{}" }));
  await page.addInitScript(sandboxed => {
    window.moomuxDesktop = true;
    window.moomuxSandboxed = sandboxed;
    localStorage.setItem("host", "fixture.invalid");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd) {
      if (cmd === "watch") return new Promise(() => {});
      if (cmd === "session_action") return { cfg: { projects: {} } };
      return [];
    } } };
  }, !!sandboxed);
  await page.goto(new URL("../dist/index.html", import.meta.url).href);
  const notice = page.locator("#mac-app-update");
  if (shown) {
    await notice.locator("summary").waitFor();
    assert.ok((await notice.locator("summary").textContent()).includes(`${appVersion} → 99.0.0`));
    assert.match(await notice.locator("p").textContent(), /brew upgrade/);
    assert.equal(await notice.locator("a").getAttribute("href"),
      `https://github.com/afitzgerald/moomux-tauri/releases/tag/${reply.tag_name}`);
  } else {
    await page.waitForTimeout(500);
    assert.equal(await notice.isHidden(), true);
  }
});
