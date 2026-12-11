import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

// Every menu closes on a click elsewhere in the page and when the window loses focus.
test("Mac menus close on an outside click and on window blur", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1150, height: 760 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    window.moomuxLocalSocket = true;
    localStorage.setItem("host", "");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "b", name: "Resume work", project: "Workbench", agent: "claude" }],
          views: { b: { state: "parked" } } });
        return new Promise(() => {});
      }
      if (method === "session_action") {
        if (args.action.method === "AgentOptions") return { agents: [{ name: "claude" }] };
        return {};
      }
    } } };
  });
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="b"]').click();
  const picker = page.locator(".parked-picker");
  const blur = () => page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const outside = () => page.mouse.click(5, 400);

  for (const close of [outside, blur]) {
    await picker.locator("summary").click();
    await picker.getByRole("button", { name: "claude" }).waitFor();
    // Let the details' toggle event reach the component before closing it.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
    await close();
    await page.waitForFunction(() => !document.querySelector(".parked-picker").open);


    await page.locator("#mac-workspace-options").click();
    await page.waitForFunction(() => document.querySelector("#mac-workspace-menu").matches(":popover-open"));
    await close();
    await page.waitForFunction(() => !document.querySelector("#mac-workspace-menu").matches(":popover-open"));
  }
});
