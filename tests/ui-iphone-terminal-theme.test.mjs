import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const { result } = JSON.parse(await readFile(new URL("./fixtures/ghostty-config.json", import.meta.url)));

for (const [platform, userAgent] of phoneUserAgents) {
  for (const scenario of ["delayed", "old core", "missing", "empty", "path theme", "retry"]) {
    test(`${platform} served Ghostty config: ${scenario}`, async t => {
      const browser = await launchBrowser();
      t.after(() => browser.close());
      const page = await browser.newPage({ userAgent, colorScheme: "dark", isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
      const outbound = [];
      await page.route(/^https?:/, route => { outbound.push(route.request().url()); return route.abort(); });
      await page.addInitScript(({ scenario, result }) => {
        localStorage.setItem("host", "fixture");
        localStorage.setItem("terminalFontSize", "16");
        window.calls = []; window.reads = 0;
        window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
          calls.push(args?.action || { method, ...args });
          if (method === "take_pairing_links") return [];
          if (method === "watch") args.snapshots.onmessage({ sessions: [{ id: "1", name: "Theme", project: "Fixture" }], views: { 1: { state: "working" } } });
          if (method === "attach") {
            args.bytes.onmessage(new TextEncoder().encode("plain \x1b[31mred \x1b[38;5;201mextended\x1b[0m\r\n").buffer);
            return new Promise(() => {});
          }
          if (args?.action?.method === "GhosttyConfig") {
            reads++;
            if (scenario === "delayed") await new Promise(resolve => { window.releaseTheme = resolve; });
            if (scenario === "old core") throw Error('unknown method "GhosttyConfig"');
            if (scenario === "retry" && reads === 1) throw Error("temporarily unavailable");
            if (scenario === "missing") return {};
            if (scenario === "empty") return { ghostty: { files: [], text: "" } };
            if (scenario === "path theme") return { ghostty: { text: "theme = /synthetic/custom\nconfig-file = https://fixture.invalid/ignored" } };
            return result;
          }
        } } };
      }, { scenario, result });
      await page.goto(appUrl);
      const button = name => page.getByRole("button", { name, exact: true });
      await button("Theme: working").tap();
      const background = color => page.waitForFunction(rgb => getComputedStyle(document.querySelector(".xterm-viewport")).backgroundColor === rgb, color);
      await page.locator(".xterm-rows").getByText("extended").waitFor();
      await page.keyboard.type("x");
      if (scenario === "delayed") {
        await background("rgb(26, 27, 38)");
        await page.evaluate(() => releaseTheme());
      }
      if (["retry", "delayed"].includes(scenario)) {
        await background("rgb(40, 42, 54)");
        const rows = page.locator(".xterm-rows");
        for (const [label, color] of [["plain", "rgb(171, 205, 239)"], ["red", "rgb(18, 52, 86)"], ["extended", "rgb(101, 67, 33)"]]) {
          await page.waitForFunction(([label, color]) => [...document.querySelectorAll(".xterm-rows span")]
            .some(el => el.textContent.trim() === label && getComputedStyle(el).color === color), [label, color]);
        }
        const cursor = rows.locator(".xterm-cursor-bar");
        assert.match(await cursor.evaluate(el => getComputedStyle(el).boxShadow), /238, 240, 17/);
        if (scenario === "delayed" && process.env.THEME_SHOT) await page.screenshot({ path: process.env.THEME_SHOT });
        await page.emulateMedia({ colorScheme: "light" });
        await background("rgb(255, 255, 255)");
      } else {
        await background("rgb(26, 27, 38)");
        await button("‹ Sessions").tap();
        await button("Theme: working").tap();
      }
      // Engines round the computed size differently (Chromium 20.9455px, WebKit 20.945454px).
      const gridFont = await page.locator(".xterm-rows").evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(Math.abs(gridFont - 20.9455) < .001, `grid font ${gridFont}px`);
      await page.keyboard.type("y");
      const methods = await page.evaluate(() => calls.map(c => c.method));
      assert.ok(methods.every(m => ["Config", "Themes", "watch", "take_pairing_links", "switch_computer", "sweep_phone_browsers",
        "attach", "detach", "keys", "resize", "GhosttyConfig"].includes(m)), methods.join(","));
      assert.equal(await page.evaluate(() => reads), scenario === "retry" ? 2 : 1);
      if (scenario === "delayed" || scenario === "retry") {
        assert.equal(methods.filter(m => m === "attach").length, 1);
        assert.ok(!methods.includes("detach"));
        assert.ok(await page.evaluate(() => calls.filter(c => c.method === "keys").every(c => c.instance === calls.find(c => c.method === "attach").request.instance)));
      }
      assert.deepEqual(await page.evaluate(() => calls.filter(c => c.method === "keys").flatMap(c => c.data)), [120, 121]);
      // Android's app update check (app-update.js) is its only request off the device.
      assert.deepEqual(outbound.filter(url => !url.startsWith("https://api.github.com/repos/afitzgerald/moomux-tauri/releases")), []);
    });
  }
}
