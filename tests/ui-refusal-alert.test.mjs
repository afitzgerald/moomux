import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, dismissRefusal, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { sendTouches } from "./ui-phone-row-details.mjs";

// A refused action reads the same everywhere: a modal alert with the core's reason, and the
// Base branch field outlined when the core blames it. REFUSAL_SHOT saves the iPhone alert.
const desktops = [["Mac", "Macintosh"], ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/146.0"],
  ["Ubuntu", "Mozilla/5.0 (X11; Linux x86_64) Chrome/146.0"]];
const platforms = [...desktops, ...phoneUserAgents];

async function launch(t, platform, userAgent) {
  const desktop = desktops.some(([name]) => name === platform);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage(desktop ? { userAgent, viewport: { width: 1200, height: 750 } }
    : { userAgent, isMobile: true, hasTouch: true, viewport: { width: 393, height: 852 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(desktop => {
    localStorage.setItem("host", "fixture");
    window.refusals = 0;
    if (desktop) { window.moomuxDesktop = window.moomuxLocalSocket = true; localStorage.setItem("macTerminalRenderer", "web"); }
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "take_pairing_links") return [];
      if (cmd === "watch") {
        args.snapshots.onmessage({ sessions: [{ id: "a", name: "Row A", project: "Demo", worktree_path: "/demo/a" }],
          views: { a: { state: "working" } } });
        return new Promise(() => {});
      }
      if (cmd === "attach") return new Promise(() => {});
      if (cmd !== "session_action") return [];
      const { method } = args.action;
      if (method === "SetSessionPinned" || method === "SetProjectCollapsed") throw Error(window.refusals++ ? "Fixture refusal again" : "Fixture refusal");
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "CreateSession" && window.refuseCreate) throw Error(window.refuseCreate);
      if (method === "AgentOptions") return { agents: [{ name: "claude" }] };
      return {};
    } } };
  }, desktop);
  await page.goto(appUrl);
  return { page, desktop, mac: platform === "Mac" };
}

for (const [platform, userAgent] of platforms) {
  test(`${platform}: a refused action raises the shared alert and a refused base branch is outlined`, async t => {
    const { page, mac, desktop } = await launch(t, platform, userAgent);
    const row = page.locator('#sessions .row[data-session-id="a"]');
    await row.waitFor();
    if (mac) {
      await row.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Pin to Top", exact: true }).click();
    } else if (!desktop) {
      const box = await row.boundingBox();
      const cdp = await page.context().newCDPSession(page);
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await sendTouches(cdp, [["touchStart", [{ x, y }]],
        ...[0.25, 0.5, 0.75, 1].map(step => ["touchMove", [{ x: x - 84 * step, y }]]), ["touchEnd"]]);
      await page.getByRole("group", { name: "Actions for Row A", exact: true }).getByRole("button", { name: "Pin", exact: true }).tap();
    } else {
      // Windows and Ubuntu have no native menu: the shared project fold is their refused write.
      await page.locator(".list-disclosure", { hasText: "Demo" }).first().click();
    }
    const alert = page.getByRole("alertdialog");
    await alert.getByText("Fixture refusal").waitFor();
    assert.ok(await page.locator("#notice").isHidden(), "a refusal is not a passing notice");
    if (platform === "iPhone" && process.env.REFUSAL_SHOT) await page.screenshot({ path: process.env.REFUSAL_SHOT });
    if (!desktop) {
      const box = await alert.boundingBox(), ok = await alert.getByRole("button", { name: "OK" }).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 393 && ok.height >= 44, "the alert fits the phone and has a touch target");
    }
    await dismissRefusal(page, "Fixture refusal");

    const sheet = page.locator("#create-sheet");
    const base = sheet.locator('input[name="BaseBranch"]');
    const create = async message => {
      await page.evaluate(message => { window.refuseCreate = message; }, message);
      if (!await sheet.isVisible()) await page.getByRole("button", { name: "New session" }).click();
      if (!desktop) await sheet.getByLabel("Project", { exact: true }).selectOption("Demo");
      await sheet.getByRole("button", { name: "Create session" }).click();
      await sheet.getByRole("alert").filter({ hasText: message }).waitFor();
    };
    await create("fix the base branch field: unknown revision");
    assert.equal(await base.getAttribute("aria-invalid"), "true");
    assert.ok(await base.evaluate(el => document.activeElement === el), "the refused field takes focus");
    await create("Fixture refusal elsewhere");
    assert.equal(await base.getAttribute("aria-invalid"), null);
  });

  // The folder, organization and fold writes share one refusal path with the other converted areas.
  test(`${platform}: a refused project fold is an alert, not a notice`, async t => {
    const { page } = await launch(t, platform, userAgent);
    await page.locator('#sessions .row[data-session-id="a"]').waitFor();
    await page.locator(".list-disclosure", { hasText: "Demo" }).first().click();
    await dismissRefusal(page, "Fixture refusal");
    assert.ok(await page.locator("#notice").isHidden());
  });
}

test("a second refusal raised right after OK keeps its message while the first alert closes", async t => {
  const { page } = await launch(t, "Windows", desktops[1][1]);
  await page.locator('#sessions .row[data-session-id="a"]').waitFor();
  const fold = page.locator(".list-disclosure", { hasText: "Demo" }).first();
  await fold.click();
  const alert = page.getByRole("alertdialog");
  await alert.getByText("Fixture refusal").waitFor();
  // OK and the second refusal run in one task: the closing first alert must not swallow the second.
  await page.evaluate(() => {
    document.querySelector("[role=alertdialog] [data-pilot-confirm-accept]").click();
    document.querySelector(".list-disclosure").click();
  });
  await alert.getByText("Fixture refusal again").waitFor();
  await page.waitForTimeout(100);
  assert.equal(await alert.getByText("Fixture refusal again").count(), 1);
});
