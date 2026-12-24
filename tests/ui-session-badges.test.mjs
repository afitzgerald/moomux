import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { androidUserAgent, appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const mac of [true, false]) {
  const platform = mac ? "mac" : "iphone";
  test(`${platform}: ticket numbers, PR status and link targets track Watch`, async t => {
    const fixture = demoBrowserFixture({desktop: mac});
    const page = await browser.newPage({ userAgent: mac ? "Macintosh" : "iPhone",
      viewport: { width: mac ? 1040 : 393, height: 820 } });
    t.after(() => page.close());
    page.on("pageerror", error => t.diagnostic(error.stack));
    await page.addInitScript(({ fixture, mac }) => {
      localStorage.setItem("host", "fixture.example");
      window.moomuxDesktop = mac;
      window.links = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          window.retag = (ticket, pr) => {
            fixture.sessions[0].ticket = ticket;
            fixture.views["0"].pr = pr;
            args.snapshots.onmessage(structuredClone(fixture));
          };
          args.snapshots.onmessage(fixture);
          return new Promise(() => {});
        }
        if (cmd === "open_inspector_tag") links.push(args.url);
        if (cmd === "attach") {
          links.push(`attach:${args.request.id}`);
          return new Promise(() => {});
        }
        if (cmd === "take_pairing_links") return [];
        if (cmd === "session_action") return fixture.git[args.action.args?.id]?.[args.action.method] || {};
      } } };
    }, { fixture, mac });
    await page.goto(appUrl);
    const row = page.locator('.row[data-session-id="0"]');
    const ticket = row.locator(".row-badge").nth(0), pr = row.locator(".row-badge").nth(1);
    const update = (tag, info) => page.evaluate(args => window.retag(...args), [tag, info]);
    const size = await row.boundingBox();
    assert.equal(await ticket.textContent(), "#42");
    const linked = "https://linear.app/demo/issue/ENG-1234/title?ref=7";
    for (const [value, result] of [
      [" #09 ", "#09"], ["123", "#123"], ["https://jira.example/browse/QA2-17", "#17"],
      ["https://github.com/a/b/issues/31", "#31"], ["https://app.asana.com/0/2/915/f", "#915"],
      ["https://app.asana.com/1/12/project/33/task/914", "#914"], ["https://app.asana.com/1/12/project/33", ""],
      ["https://example.test/docs/84", ""], ["follow up", ""], [linked, "#1234"],
    ]) {
      await update(value, {});
      assert.equal(await ticket.textContent(), result);
      assert.equal(await ticket.getAttribute("aria-label"), result ? `Ticket ${result.slice(1)}` : "Ticket");
      assert.equal(await ticket.locator("svg").count(), result ? 0 : 1);
    }
    assert.equal(await pr.getAttribute("aria-label"), "Pull request");
    assert.equal((await row.boundingBox()).height, size.height);
    const a = await ticket.boundingBox(), b = await pr.boundingBox();
    assert.ok(Math.abs(b.x - a.x - a.width - (mac ? 10 : 5)) < 1);
    await update(linked, {ci:"PENDING", unresolved:2});
    assert.equal(await pr.getAttribute("aria-label"), "Pull request has unresolved review comments — checks running · 2 open comments");
    for (const scheme of ["light","dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      const [color, weight] = await ticket.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).fontWeight]);
      assert.deepEqual([color, weight], [scheme === "light" ? "rgb(22, 98, 56)" : "rgb(142, 240, 181)", "600"]);
      if (process.env.SESSION_BADGE_DIR) await page.screenshot({path:`${process.env.SESSION_BADGE_DIR}/${platform}-${scheme}.png`});
    }
    if (mac) {
      await ticket.click();
      await pr.press("Enter");
      assert.deepEqual(await page.evaluate(() => links), [linked, fixture.sessions[0].pr]);
      await update("DEMO-42", null);
      await ticket.click();
    } else {
      assert.equal(await row.locator("button").count(), 0);
      await pr.click();
    }
    assert.equal(await page.evaluate(() => links.at(-1)), "attach:0");
  });
}

const profiles = [
  ["Mac", { userAgent: "Macintosh", viewport: { width: 1040, height: 820 } }],
  ["Windows", { userAgent: "Windows NT 10.0", viewport: { width: 1040, height: 820 } }],
  ["Ubuntu", { userAgent: "X11; Linux x86_64", viewport: { width: 1040, height: 820 } }],
  ["iPhone", { userAgent: "iPhone", viewport: { width: 393, height: 820 } }],
  ["Android", { userAgent: androidUserAgent, viewport: { width: 412, height: 820 } }],
];
for (const [profile, options] of profiles) test(`${profile}: a session row shows its ticket number once`, async t => {
  const desktop = !["iPhone", "Android"].includes(profile);
  const fixture = demoBrowserFixture({ desktop });
  const page = await browser.newPage(options);
  t.after(() => page.close());
  await page.addInitScript(({ fixture, desktop }) => {
    localStorage.setItem("host", "fixture.example");
    window.moomuxDesktop = desktop;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "watch") {
        window.retag = (name, ticket) => {
          Object.assign(fixture.sessions[0], { name, ticket });
          args.snapshots.onmessage(structuredClone(fixture));
        };
        args.snapshots.onmessage(fixture);
        return new Promise(() => {});
      }
      if (cmd === "take_pairing_links") return [];
      if (cmd === "session_action") return fixture.git[args.action.args?.id]?.[args.action.method] || {};
    } } };
  }, { fixture, desktop });
  await page.goto(appUrl);
  const name = page.locator('.row[data-session-id="0"] .name');
  await name.waitFor();
  const linear = "https://linear.app/demo/issue/ENG-10378";
  for (const [full, ticket, shown] of [
    ["eng-10378-partner-users", linear, "partner-users"],
    ["ENG-10378 partner users", `${linear}/partner-users`, "partner users"],
    ["10378-partner-users", linear, "partner-users"],
    // A different ticket, a different key, no ticket or nothing left: keep the whole name.
    ["eng-10331-role-owner", "https://linear.app/demo/issue/ENG-10250", "eng-10331-role-owner"],
    ["fix-10378-partner", linear, "fix-10378-partner"],
    ["eng-10378-partner-users", "", "eng-10378-partner-users"],
    ["eng-10378", linear, "eng-10378"],
  ]) {
    await page.evaluate(args => window.retag(...args), [full, ticket]);
    assert.equal(await name.textContent(), shown);
  }
  // Search still finds the session by the number in its full name.
  await page.evaluate(args => window.retag(...args), ["eng-10378-partner-users", linear]);
  await page.locator("#search").evaluate(el => { el.value = "10378"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.waitForFunction(() => document.querySelectorAll(".row").length === 1);
  assert.equal(await name.textContent(), "partner-users");
});
