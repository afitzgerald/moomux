import assert from "node:assert/strict";
import {test} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {engine, gotoStoredApp, launchBrowser, phoneUserAgents} from "./ui-browser.mjs";
import {installDemoBrowser} from "./ui-demo-browser.mjs";

// The Mac and iPhone share src-tauri/src/reduce_transparency.m. A native check with no app page: run it
// once, in the Chromium pass.
test("the system Reduce Transparency bridge marks the open page and every later one", {skip:process.platform !== "darwin" || engine !== "chromium", timeout:60000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "moomux-transparency-"));
  try {
    const binary = join(directory, "check");
    execFileSync("clang", ["-fobjc-arc", "-framework", "AppKit", "-framework", "WebKit",
      "tests/mac_reduce_transparency.m", "src-tauri/src/reduce_transparency.m", "-o", binary]);
    execFileSync(binary, {timeout:50000});
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
});

// The bridge's attribute makes the chrome solid over a lighter in-app level, leaves that level saved,
// and says so under the Transparency picker.
for (const [platform, userAgent] of [["Mac", "Macintosh"], ...phoneUserAgents]) {
  test(`${platform}: the system setting makes the chrome solid and keeps the saved Transparency level`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const desktop = platform === "Mac";
    const page = await browser.newPage({userAgent, viewport: desktop ? {width:1000, height:700} : {width:390, height:844}});
    // Chromium reads the host's setting through the media query, and the CI Mac has it on. Start from
    // glass, so only the attribute turns the chrome solid. WebKit has no such media feature.
    if (engine === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-transparency", value:"no-preference"}]});
    }
    await page.addInitScript(() => localStorage.setItem("moomux.solidChrome", "tinted"));
    await installDemoBrowser(page, {desktop});
    await gotoStoredApp(page);
    const chrome = () => page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        mix: style.getPropertyValue("--chrome-mix").trim(),
        filter: style.getPropertyValue("--chrome-nofilter").trim(),
        level: document.documentElement.dataset.chrome,
        saved: localStorage.getItem("moomux.solidChrome"),
      };
    });
    // Both Settings sheets are in the page; read the one this platform opens.
    const sheet = page.locator(desktop ? "#settings-sheet" : "#phone-settings");
    await sheet.evaluate(d => d.showModal());
    if (desktop) await page.getByRole("button", {name:"Appearance"}).click();
    const note = sheet.getByText("while the system reduces transparency");
    assert.deepEqual(await chrome(), {mix:"97%", filter:"", level:"tinted", saved:"tinted"});
    assert.equal(await note.count(), 0);
    await page.evaluate(() => document.documentElement.dataset.transparency = "reduce");
    assert.deepEqual(await chrome(), {mix:"100%", filter:"none", level:"tinted", saved:"tinted"});
    await note.waitFor();
    assert.equal(await sheet.getByRole("combobox", {name:"Transparency"}).inputValue(), "tinted");
    await page.evaluate(() => delete document.documentElement.dataset.transparency);
    await note.waitFor({state:"detached"});
    assert.equal((await chrome()).mix, "97%");
  });
}
