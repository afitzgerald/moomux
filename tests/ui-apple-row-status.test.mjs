import assert from "node:assert/strict";
import { setListFilter } from "./ui-list-filter-controls.mjs";
import { after, before, test } from "node:test";
import { appUrl, gotoStoredApp, launchBrowser, revealSearch } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test("iPhone portrait row spans the inset card and exposes Details on keyboard focus", async t => {
  // The native fixture is 1206 × 2622 physical pixels at 3×.
  const page = await browser.newPage({ userAgent: "iPhone", viewport: { width: 402, height: 874 }, colorScheme: "light" });
  t.after(() => page.close());
  await installDemoBrowser(page);
  await gotoStoredApp(page);
  const first = page.locator('#sessions [data-session-id="0"]');
  const next = page.locator('#sessions [data-session-id="1"]');
  const details = page.getByRole("button", { name: "Details for Compare terminal renderers", exact: true });
  const group = await first.locator("..").boundingBox();
  const row = await first.boundingBox();
  assert.ok(Math.abs(group.x - 16) <= 1 && Math.abs(group.width - 370) <= 1, "the row group spans the inset card");
  assert.ok(Math.abs((await next.boundingBox()).y - row.y - 54.5) <= 1);
  const mark = await first.locator(".agent-state").boundingBox();
  assert.equal(mark.x - row.x, 16);
  assert.equal((await first.locator(".name").boundingBox()).x, mark.x + mark.width + 5);
  assert.ok(await next.locator(".name").evaluate(el => el.scrollWidth <= el.clientWidth));
  const more = page.getByRole("button", { name: "Actions for Compare terminal renderers", exact: true });
  const action = await more.boundingBox();
  assert.ok(row.width >= 44 && row.height >= 44);
  assert.ok(action.width >= 44 && action.height >= 44);
  assert.equal(row.x, group.x);
  assert.equal(row.x + row.width, action.x);
  assert.equal(action.x + action.width, group.x + group.width);
  assert.ok(await more.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.right - 12, r.y + r.height / 2));
  }));
  assert.ok(await first.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.right - 12, r.y + r.height / 2));
  }));
  await first.focus();
  await page.keyboard.press("Tab");
  assert.ok(await details.evaluate(el => el === document.activeElement && el.matches(":focus-visible") &&
    getComputedStyle(el).outlineStyle !== "none"));
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#heading").innerText(), "Compare terminal renderers");
});

for (const mac of [true, false]) {
  test(`${mac ? "Mac" : "iPhone"}: state shapes, theme colors, selected quip, and compact rows`, async t => {
    const device = { userAgent: mac ? "Macintosh" : "iPhone",
      viewport: { width: mac ? 1080 : 393, height: mac ? 720 : 852 }, colorScheme: mac ? "dark" : "light" };
    let page = await browser.newPage(device);
    t.after(() => page.close());
    const canonical = await installDemoBrowser(page, { desktop: mac });
    await gotoStoredApp(page);
    let list = page.locator("#sessions");
    await list.getByRole("button", { name: /Compare terminal renderers/ }).first().waitFor();
    assert.deepEqual(await list.locator(".row svg use").evaluateAll(nodes => nodes.map(n => n.getAttribute("href"))),
      ["#glyph-needs-input", "#glyph-working", "#glyph-parked", "#glyph-done"]);
    const capture = async suffix => {
      if (process.env.ROW_STATUS_DIR) {
        await page.screenshot({ path: `${process.env.ROW_STATUS_DIR}/${mac ? "mac" : "iphone"}-${suffix}.png` });
      }
    };
    await capture("canonical");
    await page.close();
    page = await browser.newPage(device);
    list = page.locator("#sessions");
    const long = "Compare terminal renderers " + "in the review workspace ".repeat(12);
    await page.addInitScript(({ mac, canonical, long }) => {
      window.moomuxDesktop = mac;
      localStorage.setItem("host", "fixture.example");
      const { sessions, views } = canonical;
      sessions[0].name = long;
      sessions[0].pinned = true;
      views["0"].quip = "Keeping the herd moving.";
      views["0"].label = "Waiting for a decision";
      views["0"].unpushed = true;
      sessions.push({ id: "bg", name: "Background task", project: "Moomux" },
        { id: "old", name: "Old core", project: "Moomux" });
      views.bg = { state: "background" };
      views.old = { state: "future" };
      const def = { name: "default", working: { light: "#214365", dark: "#abcdef" } };
      const custom = { name: "test", needs_input: { light: "#765432", dark: "#f1d2c3" },
        warn: { light: "#804000", dark: "#ffbb66" },
        done: { system: "green", light: "#ffffff", dark: "#000000" }, background: { light: "42", dark: "#fff" } };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "take_pairing_links" || cmd === "list_font_families") return [];
        if (cmd === "watch") {
          window.publish = () => args.snapshots.onmessage(structuredClone({ sessions, views, usage: { status: "signed_out" },
            codex_usage: { status: "signed_out" } }));
          window.clearQuip = () => { delete views["0"].quip; window.publish(); };
          window.setProtected = enabled => { sessions[0].protected = enabled; window.publish(); };
          window.publish();
          return new Promise(() => {});
        }
        if (cmd === "attach") return new Promise(() => {});
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: {
          projects: { Moomux: {}, MergeRight: {} }, theme: localStorage.getItem("theme") || "test" } };
        if (cmd === "session_action" && args.action.method === "Themes") return { themes: [def, custom, { name: "terminal", ansi: true }] };
      } } };
    }, { mac, canonical, long });
    await gotoStoredApp(page);
    const target = list.locator('[data-session-id="0"]');
    const color = state => list.locator(`.state-${state}`).first().evaluate(el => getComputedStyle(el).color);
    await target.waitFor();
    assert.equal(await color("needs-input"), mac ? "rgb(241, 210, 195)" : "rgb(118, 84, 50)");
    const dirty = target.getByTitle("Uncommitted changes");
    assert.equal(await dirty.evaluate(el => getComputedStyle(el).color), mac ? "rgb(255, 187, 102)" : "rgb(128, 64, 0)");
    await page.emulateMedia({ colorScheme: mac ? "light" : "dark" });
    await page.waitForFunction(expected =>
      getComputedStyle(document.querySelector(".state-needs-input")).color === expected,
    mac ? "rgb(118, 84, 50)" : "rgb(241, 210, 195)");
    assert.equal(await color("done"), "rgb(52, 168, 83)");
    assert.equal(await dirty.evaluate(el => getComputedStyle(el).color), mac ? "rgb(128, 64, 0)" : "rgb(255, 187, 102)");
    assert.equal(await color("background"), "rgb(24, 142, 146)");
    assert.equal(await list.locator(".state-unknown use").getAttribute("href"), "#glyph-unknown");
    assert.equal(await target.locator(".agent-state").getAttribute("title"), "Waiting for a decision");
    assert.ok(await target.locator(".name").evaluate(el => el.clientWidth < el.scrollWidth &&
      getComputedStyle(el).textOverflow === "ellipsis"));
    assert.ok(await target.locator("[title='Pinned']").isVisible());
    const lock = target.getByTitle("Protected from deletion");
    assert.equal(await lock.count(), 0);
    await page.evaluate(() => window.setProtected(true));
    await lock.locator("svg.filled").waitFor();
    assert.equal(await lock.evaluate(el => el.tagName), "SPAN");
    assert.match(await target.getAttribute("aria-description"), /^Protected from deletion,/);
    assert.ok((await lock.boundingBox()).x < (await dirty.boundingBox()).x);
    if (!mac) {
      const lockBox = await lock.locator("svg").boundingBox();
      for (const badge of [dirty, target.getByTitle("Unpushed commits")]) {
        const box = await badge.locator("svg").boundingBox();
        assert.equal(box.width, lockBox.width);
        assert.equal(box.height, lockBox.height);
        assert.equal(box.y, lockBox.y);
      }
      await capture("git-badges");
    }
    assert.ok(await target.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await list.locator(".agent-brand").count(), 0);
    assert.equal(await page.locator("#usage-line .agent-brand").count(), 2);
    assert.ok(await page.locator("#usage-line .brand-codex").evaluate(el => getComputedStyle(el).maskImage !== "none"));
    const quip = page.locator("#selected-quip");
    await target.click();
    await quip.waitFor();
    if (mac) {
      // The matched 2× native list has a 64px row pitch with or without
      // metadata. Selection draws outside the label/badges' layout columns.
      const bare = list.locator('[data-session-id="old"]');
      assert.equal(await bare.getAttribute("aria-description"), null);
      assert.ok(await target.getAttribute("aria-description"));
      for (const scheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: scheme });
        const bounds = await target.boundingBox();
        assert.equal(bounds.height, 32);
        assert.equal((await bare.boundingBox()).height, bounds.height);
        // Rows sit 8pt inside the list on each side; the name keeps its place in the list.
        const listBox = await list.boundingBox();
        assert.equal(bounds.width, listBox.width - 16);
        assert.ok(Math.abs((await target.locator(".name").boundingBox()).x - listBox.x - 38) < 2);
        assert.ok(await target.evaluate(el => {
          const tint = getComputedStyle(el, "::before");
          return tint.content === '""' && tint.inset === "0px" && tint.pointerEvents === "none" &&
            tint.backgroundColor !== "rgba(0, 0, 0, 0)" && el.scrollWidth <= el.clientWidth;
        }));
        assert.equal(await bare.evaluate(el => getComputedStyle(el, "::before").content), "none");
      }
    }
    assert.equal(await quip.innerText(), "Keeping the herd moving.");
    assert.ok(await quip.locator("span").evaluate(el => el.clientWidth >= el.scrollWidth));
    assert.ok(!(await list.textContent()).includes("Keeping the herd moving."));
    await capture("quip");
    await page.evaluate(() => window.setProtected(false));
    await lock.waitFor({ state: "detached" });
    assert.equal(await target.getAttribute("aria-current"), "true");
    await page.evaluate(() => window.clearQuip());
    if (mac) assert.ok(await quip.isHidden());
    else assert.equal(await quip.innerText(), "Waiting for a decision");
    if (!mac) await page.locator("#back").click();
    await setListFilter(page, "Archived Only", true);
    assert.equal(await list.getByTitle("Archived", { exact: true }).count(), 0);
    await revealSearch(page);
    await page.getByRole("searchbox").fill("archive search");
    assert.ok(await list.getByTitle("Archived", { exact: true }).isVisible());
    await page.evaluate(() => localStorage.setItem("theme", "terminal"));
    await page.reload();
    await page.waitForFunction(expected => {
      const mark = document.querySelector(".state-working");
      return mark && getComputedStyle(mark).color === expected;
    }, mac ? "rgb(33, 67, 101)" : "rgb(171, 205, 239)");
  });
}
