import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("Android pickers open the app's sheet: proper title, no placeholder row, picking changes the select", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/146.0.0.0 Mobile Safari/537.36",
    viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true,
  });
  await page.addInitScript(() => {
    localStorage.setItem("host", "a.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(m, a) {
      if (m === "watch") { a.snapshots.onmessage({ sessions: [{ id: "0", name: "T", project: "alpha" }], views: { 0: { state: "working" } } }); return new Promise(() => {}); }
      if (m === "take_pairing_links") return [];
      if (m !== "session_action") return;
      if (a.action.method === "Config") return { cfg: { projects: { alpha: {}, beta: {} } } };
      if (a.action.method === "AgentOptions") return { agents: [
        { name: "claude", models: ["default", "opus"], model_names: { opus: "Opus 5.5" }, thinking: ["low", "xhigh"] }] };
      return {};
    } } };
  });
  await page.goto(appUrl);
  await page.locator("#new").tap();
  const sheet = page.locator("#select-sheet");
  const rows = () => sheet.locator(".select-sheet-rows button").allTextContents();

  await page.locator('select[name="Project"]').tap();
  await sheet.waitFor({ state: "visible" });
  assert.equal(await sheet.locator("h2").textContent(), "Project");
  assert.deepEqual(await rows(), ["alpha", "beta"], "the 'choose one' prompt is not a row");
  await sheet.getByRole("button", { name: "beta" }).tap();
  assert.equal(await page.locator('select[name="Project"]').inputValue(), "beta");

  await page.locator('select[name="Thinking"]').tap();
  await sheet.waitFor({ state: "visible" });
  assert.deepEqual(await rows(), ["Default", "Low", "Extra High"]);
  await sheet.getByRole("button", { name: "Extra High" }).tap();
  assert.equal(await page.locator('select[name="Thinking"]').inputValue(), "xhigh");
});
