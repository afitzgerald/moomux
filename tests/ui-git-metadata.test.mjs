import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("Watch updates the selected Git details and row indicators", async t => {
  const snapshot = JSON.parse(execFileSync("python3", ["-Bc",
    `import json, runpy; d = runpy.run_path("tests/demo_core.py"); print(json.dumps(dict(sessions=d["SESSIONS"], views=d["VIEWS"])))`,
  ]));
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 393, height: 852 } });
  await page.addInitScript(snapshot => {
    localStorage.setItem("host", "fixture.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        window.updateGit = fields => {
          snapshot.views["0"] = { state: "needs-input", ...fields };
          args.snapshots.onmessage(snapshot);
        };
        args.snapshots.onmessage(snapshot);
        return new Promise(() => {});
      }
    } } };
  }, snapshot);
  await page.goto(appUrl);
  await openPhoneRowDetails(page, "Compare terminal renderers");
  const details = page.locator("#placeholder");
  const row = page.locator(".row").first();
  assert.match(await details.innerText(), /Branch\s+terminal\/render-trial/);
  for (const field of ["State Open", "Checks Passing", "Mergeable Yes", "Unresolved 1"]) {
    assert.ok((await details.innerText()).replace(/\s+/g, " ").includes(field), field);
  }
  const badge = title => row.getByTitle(title, { exact: true }).count();
  assert.equal(await badge("Uncommitted changes"), 1);
  assert.equal(await badge("Unpushed commits"), 1);
  assert.equal(await badge("Pull request has unresolved review comments — open · checks passing · 1 open comment"), 1);
  await page.evaluate(() => window.updateGit({
    git_ok: false, dirty: true, unpushed: true, pr: { state: "MERGED", ci: "FAILING" },
  }));
  assert.equal(await badge("Pull request merged — merged · checks failing"), 1);
  assert.equal(await badge("Uncommitted changes"), 0);
  assert.equal(await badge("Unpushed commits"), 0);
  await page.evaluate(() => window.updateGit({ pr: { state: "OPEN" } }));
  assert.match(await details.innerText(), /Checks\s+Unknown/);
  assert.match(await details.innerText(), /Mergeable\s+Unknown/);
  assert.doesNotMatch(await details.innerText(), /PASSING|Mergeable\s+MERGEABLE|clean|Unresolved/i);
  await page.evaluate(() => window.updateGit({}));
  assert.doesNotMatch(await details.innerText(), /State\s+OPEN|Checks|clean/i);
});

const desktopPlatforms = [["Mac", "Macintosh"], ["Windows", "Windows NT 10.0"], ["Ubuntu", "X11; Linux x86_64"]];
for (const [platform, userAgent] of [...desktopPlatforms, ...phoneUserAgents]) {
  test(`${platform} shows completed and live check times in Session Details`, async t => {
    const desktop = desktopPlatforms.some(([name]) => name === platform);
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const viewport = desktop ? { width: 1100, height: 760 } : { width: 393, height: 852 };
    const page = await browser.newPage({ userAgent, viewport, hasTouch: !desktop });
    page.setDefaultTimeout(6000);
    await page.clock.setFixedTime(new Date("2026-12-06T03:24:00Z"));
    await page.addInitScript(({ snapshot, desktop }) => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "take_pairing_links") return [];
        if (method === "watch") {
          window.updateChecks = (checks, ci) => {
            Object.assign(snapshot.views["0"].pr, { checks, ci });
            args.snapshots.onmessage(structuredClone(snapshot));
          };
          args.snapshots.onmessage(structuredClone(snapshot));
          return new Promise(() => {});
        }
        if (method === "attach") return new Promise(() => {});
      } } };
    }, { snapshot: demoBrowserFixture({ desktop }), desktop });
    await page.goto(appUrl);
    if (desktop) {
      await page.locator('#sessions .row[data-session-id="0"]').click();
      await page.locator("#detach").click();
    } else {
      await openPhoneRowDetails(page, "Compare terminal renderers");
    }
    const timings = page.getByRole("list", { name: "Check times" });
    assert.equal(await timings.count(), 0);

    const checks = [
      { name: "build", workflow: "CI", started_at: "2026-12-06T03:21:00Z", completed_at: "2026-12-06T03:22:30Z" },
      { name: "browser tests", workflow: "CI", started_at: "2026-12-06T03:23:45Z" },
      { name: "missing timestamp" },
    ];
    await page.evaluate(checks => window.updateChecks(checks, "PENDING"), checks);
    await timings.getByText("15s running", { exact: true }).waitFor();
    const build = timings.getByRole("listitem").filter({ hasText: "CI / build" });
    assert.equal(await build.locator(".check-elapsed").textContent(), "1m 30s");
    assert.equal(await timings.getByRole("listitem").count(), 2);
    await page.clock.setFixedTime(new Date("2026-12-06T03:24:01Z"));
    await timings.getByText("16s running", { exact: true }).waitFor();
    assert.equal(await build.locator(".check-elapsed").textContent(), "1m 30s");
    // A snapshot that leaves the checks as they were keeps the same list rather than rebuilding it.
    await timings.evaluate(element => { element.dataset.sameList = ""; });
    await page.evaluate(checks => window.updateChecks(checks, "PENDING"), checks);
    await page.waitForTimeout(100);
    assert.equal(await timings.getAttribute("data-same-list"), "");
    if (process.env.CHECK_TIMING_SHOTS) {
      await timings.evaluate(element => element.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: `${process.env.CHECK_TIMING_SHOTS}/checks-${platform.toLowerCase()}.png` });
    }

    checks[1].completed_at = "2026-12-06T03:24:02Z";
    await page.evaluate(checks => window.updateChecks(checks, "PASSING"), checks);
    await page.clock.setFixedTime(new Date("2026-12-06T03:25:00Z"));
    await timings.getByText("17s", { exact: true }).waitFor();
    assert.equal(await timings.getByText(/running/).count(), 0);
    await page.evaluate(() => window.updateChecks(undefined, "PASSING"));
    await timings.waitFor({ state: "detached" });
  });
}
