import { openPhoneRowDetails } from "./ui-phone-row-details.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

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
