import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import { engine, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const frame = JSON.parse(readFileSync(new URL("./fixtures/apple-usage.json", import.meta.url)));
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

for (const mac of [true, false]) {
  test(`${mac ? "Mac" : "iPhone"} renders synthetic Watch quota, resets and stale detail`, async t => {
    const page = await browser.newPage({ userAgent: mac ? "Macintosh" : "iPhone",
      viewport: { width: mac ? 1500 : 393, height: 850 } });
    t.after(() => page.close());
    await page.clock.install({ time: new Date("2026-09-30T19:24:00Z") });
    await page.addInitScript(({ mac, frame }) => {
      window.moomuxDesktop = mac;
      localStorage.setItem("host", "fixture.example");
      localStorage.setItem("quotaWarning", "threshold");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "take_pairing_links") return [];
        if (cmd === "watch") {
          window.publish = metadata => args.snapshots.onmessage({ sessions: frame.sessions, views: frame.views, ...metadata });
          window.publish(frame);
          return new Promise(() => {});
        }
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
      } } };
    }, { mac, frame });
    await gotoStoredApp(page);
    const summary = page.locator("#agent-usage summary"), detail = page.locator("#usage-detail");
    const publish = data => page.evaluate(data => window.publish(data), data);
    if (mac) {
      assert.equal(await page.locator("#detail > header #agent-usage").count(), 1);
      const usage = await summary.boundingBox();
      const toolbar = await page.locator("#detail > header").boundingBox();
      assert.ok(usage.y >= toolbar.y && usage.y + usage.height <= toolbar.y + toolbar.height);
      const quota = summary.locator(".quota-window").first();
      assert.deepEqual(await quota.evaluate(el => ({
        label: el.querySelector(".quota-label").textContent,
        value: el.querySelector(".quota-value").textContent,
        trackHeight: getComputedStyle(el, "::after").height,
        trackRadius: getComputedStyle(el, "::after").borderRadius,
      })), { label: "5h", value: "82%", trackHeight: "3px", trackRadius: "999px" });
      if (process.env.MAC_USAGE_CAPTURE) {
        await page.emulateMedia({ colorScheme: "dark" });
        const windowAt = (index, percent) => ({ ...frame.usage.windows[index], percent, level: "ok" });
        await publish({ usage: { status: "ok", windows: [windowAt(0, 2), windowAt(1, 17)] },
          codex_usage: { status: "ok", windows: [windowAt(1, 59)] } });
        await page.screenshot({ path: process.env.MAC_USAGE_CAPTURE });
        await publish(frame);
      }
    }
    await summary.click();
    if (mac) {
      await page.locator("#usage-detail:popover-open").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("#agent-usage:not([open])").waitFor();
      await summary.click();
      await page.locator("#usage-detail:popover-open").waitFor();
      assert.deepEqual(await detail.locator(".quota-row").allInnerTexts(), ["5-hour\n82% used",
        "Weekly\n53% used", "Fable\n0% used"]);
      assert.match(await detail.innerText(), /Resets in 2h 26m/);
      assert.match(await detail.innerText(), /Local tokens \(30 days\): input 1,234, output 56, cache read 78, cache write 90/);
      await publish({ ...frame, usage: { ...frame.usage,
        limit_resets: { available_count: 2, redeemable_count: 1,
          grants: [{ name: "Disposable quota reset", count: 2, is_redeemable: true }] } },
      codex_usage: { ...frame.codex_usage, status: "ok", windows: [frame.usage.windows[1]] } });
      assert.match(await detail.innerText(), /Banked resets · 2 resets \(1 ready\)/);
      assert.match(await detail.innerText(), /Disposable quota reset × 2 · ready/);
      await publish(frame);
    } else {
      assert.deepEqual(await detail.locator(".quota-scoped .quota-row span").allTextContents(), ["Fable", "0% used"]);
      const tokens = detail.getByRole("button", { name: "Codex" });
      assert.equal(await tokens.getAttribute("aria-expanded"), "false");
      await tokens.click();
      assert.match(await detail.innerText(), /Local tokens \(30 days\)/);
    }
    assert.equal(await summary.locator(".quota-warn").innerText(), "5h 82%");
    assert.ok(!(await summary.innerText()).includes("Fable"));
    await page.clock.fastForward("02:26:00");
    if (mac) assert.equal(await detail.locator(".quota-block").first().innerText(), "5-hour\nAwaiting update");
    else assert.equal(await summary.locator(".quota-ok").innerText(), "53%");
    assert.equal(await summary.locator(".quota-warn").count(), 0);
    const windows = structuredClone(frame.usage.windows);
    windows[2] = { ...windows[2], level: "critical", percent: 96, resets_at: windows[1].resets_at };
    await publish({ usage: { status: "ok", windows } });
    if (mac) {
      assert.equal(await summary.locator(".quota-critical").innerText(), "Fable 96%");
      assert.match(await detail.locator(".quota-block").filter({ hasText: "Fable" }).innerText(), /96% used.*Resets in/s);
    } else {
      assert.equal(await summary.locator(".quota-warn").innerText(), "!");
      assert.equal(await detail.locator(".quota-block small:not(.quota-pace-text)").count(), 1);
      const scoped = { ...windows[2], resets_at: "2026-10-03T13:59:59Z" };
      await publish({ usage: { status: "ok", windows: [windows[0], scoped, windows[1]] } });
      assert.match(await detail.locator(".quota-scoped small:not(.quota-pace-text)").innerText(), /Resets in 2d/);
    }
    await publish({ usage: { status: "stale", windows } });
    assert.match(await detail.innerText(), /numbers are old/);
    assert.equal(await summary.locator(".quota-critical,.quota-warn").count(), 0);
    if (mac) assert.match(await summary.innerText(), /Last known/);
    else assert.equal(await summary.locator("[title='Last known']").count(), 1);
    if (process.env.APPLE_USAGE_CAPTURE_DIR) {
      await page.screenshot({ path: `${process.env.APPLE_USAGE_CAPTURE_DIR}/${mac ? "mac" : "iphone"}.png` });
    }
    await publish({ usage: { status: "failed", windows } });
    assert.match(await detail.innerText(), /Last update failed/);
    await publish({ usage: { status: "future-status", windows } });
    assert.match(await detail.innerText(), /numbers are old/);
    await publish({ usage: { status: "signed_out" } });
    assert.match(await detail.innerText(), /Claude is signed out — run claude login/);
    await publish({ usage: { windows: "bad" }, codex_usage: { status: "signed_out" } });
    assert.deepEqual(await detail.locator("p").allTextContents(), ["Codex is signed out — run codex login"]);
    await publish({ usage: { status: "failed", windows: [] } });
    assert.ok(await summary.isHidden());
    await publish({});
    assert.ok(await summary.isHidden());
    assert.ok(await page.getByRole("button", { name: "Usage fixture: parked" }).isVisible());
    if (mac) {
      await page.locator("#mac-workspace-options").click();
      await page.locator("#settings").click();
      await page.getByRole("button", { name: "General", exact: true }).click();
      const advice = page.locator("#usage-advice");
      assert.match(await advice.innerText(), /Not showing/);
      for (const [reason, text, command] of [
        ["not_installed", "Not set up.", "brew install"], ["unsupported", "Update both.", "brew upgrade"],
        ["unreadable", "can't be read", ""], ["no_claude", "give it five minutes", ""],
      ]) {
        await publish({ usage_setup: reason });
        assert.ok((await advice.innerText()).includes(text));
        assert.equal(await page.locator("#usage-command").isVisible(), !!command);
        if (command) assert.ok((await page.locator("#usage-command").innerText()).startsWith(command));
      }
      await publish(frame);
      assert.equal(await advice.innerText(), "Showing in the toolbar.");
      await page.getByLabel("Quota display").selectOption("free");
      await page.getByRole("button", { name: "Done", exact: true }).click();
    } else {
      const inventory = { available_count: 2, redeemable_count: 1, cooldown_until: "2026-10-01T12:00:00Z",
        grants: [{ name: "Bonus", count: 2, windows: ["five_hour", "seven_day"], is_redeemable: false }] };
      await publish({ usage: { status: "ok", limit_resets: inventory }, codex_usage: { status: "ok", windows: [windows[1]] } });
      assert.match(await summary.innerText(), /2 resets \(1 ready\)/);
      assert.match(await summary.innerText(), /53%/);
      await summary.click();
      assert.match(await detail.innerText(), /Bonus × 2 · unavailable · 5-hour, Weekly/);
      assert.match(await detail.innerText(), /Cooldown until/);
      await publish({ usage: { status: "failed", limit_resets: inventory } });
      assert.doesNotMatch(await summary.innerText(), /2 resets/);
      assert.match(await detail.innerText(), /Banked resets · 2 resets/);
      await publish({ usage: { status: "ok", windows: [windows[0], windows[2]],
        limit_resets: { available_count: 2, grants: "bad" } } });
      assert.equal(await detail.locator(".quota-scoped").count(), 0);
      assert.match(await detail.innerText(), /Fable/);
      assert.doesNotMatch(await detail.innerText(), /Banked resets/);
      await publish({ usage: { status: "idle", limit_resets: inventory } });
      assert.ok(await summary.isHidden());
      await publish({ usage_setup: "not_installed" });
      assert.ok(await summary.isHidden());
      await page.getByRole("button", { name: "List options" }).click();
      await page.getByRole("button", { name: "Settings…", exact: true }).click();
      await page.getByRole("button", { name: /^Usage Settings/ }).click();
      const settings = page.getByRole("dialog", { name: "Usage Settings" });
      assert.match(await settings.innerText(), /Not set up/);
      await settings.getByLabel("Show free quota").check();
      if (process.env.PHONE_USAGE_EVIDENCE) await page.screenshot({ path: `${process.env.PHONE_USAGE_EVIDENCE}/settings.png` });
      await settings.getByRole("button", { name: "Done" }).click();
      await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Done" }).click();
      await publish(frame);
      await summary.click();
      assert.ok(await page.locator("#phone-free-quota").isChecked());
      await page.locator("#open-usage-settings").click();
      assert.match(await settings.innerText(), /Showing in the toolbar/);
      await page.evaluate(() => window.publish({ err: "offline", sessions: [] }));
      assert.match(await settings.innerText(), /Connect to fixture.example/);
      await settings.getByRole("button", { name: "Done" }).click();
    }
    assert.match(await summary.innerText(), mac ? /5h Awaiting update.*W 47%/s : /47%/);
    await page.reload();
    assert.match(await summary.innerText(), mac ? /W 47%/ : /47%|5h 18%/);
  });
}

for (const [name, ua, desktop] of [
  ["Mac", "Macintosh", true],
  ["Windows", "Windows NT 10.0", true],
  ["Ubuntu", "X11; Ubuntu; Linux x86_64", true],
  ...phoneUserAgents,
]) {
  test(`${name}: a quota window awaits an update after reset`, async t => {
    const page = await browser.newPage({ userAgent: ua, viewport: { width: desktop ? 1500 : 393, height: 850 } });
    t.after(() => page.close());
    const at = new Date("2026-09-30T21:48:00Z");
    const session = { ...frame.usage.windows[0], percent: 100, resets_at: "2026-09-30T21:50:00Z" };
    const weekly = frame.usage.windows[1];
    const scoped = { ...frame.usage.windows[2], percent: 31, resets_at: "2026-09-30T21:50:15Z" };
    const initial = { ...frame, usage: { status: "ok", windows: [session, weekly, scoped] } };
    await page.clock.install({ time: new Date(+at - 60000) });
    await page.clock.pauseAt(at);
    await page.addInitScript(({ desktop, initial }) => {
      window.moomuxDesktop = desktop;
      window.moomuxNativeMacMenus = false;
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          window.publishQuota = usage => args.snapshots.onmessage({ ...initial, usage });
          window.publishQuota(initial.usage);
          return new Promise(() => {});
        }
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
        return [];
      } } };
    }, { desktop, initial });
    await gotoStoredApp(page);
    const summary = page.locator("#agent-usage summary");
    const usage = page.locator("#usage-detail");
    const fiveHour = usage.locator(".quota-block").filter({ hasText: "5-hour" });
    const capture = async screen => {
      if (!process.env.QUOTA_RESET_CAPTURE || !["Mac", "iPhone"].includes(name)) return;
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        const browserName = engine === "chromium" ? "ch" : "wk";
        await page.screenshot({ path: `${process.env.QUOTA_RESET_CAPTURE}/${browserName}-${screen}-${colorScheme[0]}.png` });
      }
    };
    assert.match(await summary.innerText(), /5h \u26A0/);
    assert.doesNotMatch(await summary.innerText(), /100%/);
    await summary.click();
    await usage.waitFor({ state: "visible" });
    assert.match(await fiveHour.innerText(), /100% used.*Resets in 2m/s);
    await page.clock.fastForward("01:00");
    assert.match(await fiveHour.innerText(), /100% used.*Resets in 1m/s);
    await page.clock.fastForward(59999);
    assert.match(await summary.innerText(), /5h \u26A0/);
    await page.clock.runFor(1);
    assert.equal(await fiveHour.innerText(), "5-hour\nAwaiting update");
    assert.match(await summary.innerText(), /5h Awaiting update/);
    assert.match(await summary.innerText(), /53%/);
    if (desktop) {
      const waiting = summary.locator(".quota-awaiting-update");
      assert.equal(await waiting.evaluate(el => getComputedStyle(el, "::after").content), "none");
    }
    assert.doesNotMatch(await summary.getAttribute("aria-description"), /100%/);
    assert.match(await summary.getAttribute("aria-description"), /5h Awaiting update/);
    assert.match(await usage.innerText(), /Weekly\n53% used/);
    assert.equal(await fiveHour.locator(".quota-pace-track").count(), 0);
    if (!desktop) {
      await page.setViewportSize({ width: 320, height: 850 });
      const toolbar = await summary.boundingBox();
      const computer = await page.locator(".phone-list #computer").boundingBox();
      assert.ok(toolbar.x >= computer.x + computer.width - 1);
      assert.ok(toolbar.x + toolbar.width <= 320);
      await page.setViewportSize({ width: 393, height: 850 });
    }
    await capture(desktop ? "quota" : "sheet");
    if (!desktop && process.env.QUOTA_RESET_CAPTURE && name === "iPhone") {
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await capture("bar");
      await summary.click();
    }
    await page.clock.fastForward(15000);
    assert.match(await usage.innerText(), /Fable\nAwaiting update/);
    assert.match(await usage.innerText(), /Weekly\n53% used/);
    if (!desktop) {
      await page.locator("#phone-free-quota").check();
      assert.equal(await fiveHour.innerText(), "5-hour\nAwaiting update");
      assert.match(await usage.innerText(), /Weekly\n47% free/);
      await page.locator("#phone-free-quota").uncheck();
    }

    const fresh = { ...session, percent: 0, resets_at: "2026-10-01T02:50:00Z" };
    await page.evaluate(windows => window.publishQuota({ status: "ok", windows }), [fresh, weekly, scoped]);
    assert.match(await fiveHour.innerText(), /0% used.*Resets in 5h 0m/s);
    assert.doesNotMatch(await summary.innerText(), /Awaiting update/);
    assert.match(await summary.getAttribute("aria-description"), /5h 0%/);
    assert.match(await usage.innerText(), /Fable\nAwaiting update/);

    // A used-up week shows only its mark: no percentage, and no 5-hour reading beside it.
    await page.keyboard.press("Escape");
    const later = { resets_at: "2026-10-02T13:59:59Z" };
    await page.evaluate(usage => window.publishQuota(usage), { status: "ok",
      windows: [{ ...session, ...later, percent: 12 }, { ...weekly, percent: 100 }] });
    await summary.getByText(/W \u26A0/).first().waitFor();
    assert.doesNotMatch(await summary.innerText(), /5h|100%/);
    // Codex has only token counts here, so it gets no pill beside Claude's.
    assert.equal(await summary.locator(".agent-brand").count(), 1);
    assert.doesNotMatch(await summary.innerText(), /Tokens|#/);
    if (process.env.QUOTA_MAXED_CAPTURE) {
      await page.emulateMedia({ colorScheme: "dark" });
      await summary.screenshot({ path: `${process.env.QUOTA_MAXED_CAPTURE}/${engine === "chromium" ? "ch" : "wk"}-${name}.png` });
    }
  });

  test(`${name} shows pacing 30 minutes after a weekly-only Codex reset`, async t => {
    const page = await browser.newPage({ userAgent: ua, viewport: { width: desktop ? 1500 : 393, height: 850 } });
    t.after(() => page.close());
    const at = new Date("2026-09-30T19:24:00Z");
    const resetIn = minutes => new Date(+at + minutes * 60000).toISOString();
    const weekly = { ...frame.usage.windows[1], percent: 1, resets_at: resetIn(7 * 24 * 60 - 29) };
    await page.clock.install({ time: new Date(+at - 60000) });
    await page.clock.pauseAt(at);
    await page.addInitScript(({ desktop, frame, weekly }) => {
      window.moomuxDesktop = desktop;
      window.moomuxNativeMacMenus = false;
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          window.publishCodex = (quota, status = "ok") => args.snapshots.onmessage({
            sessions: frame.sessions, views: frame.views, codex_usage: { status, windows: [quota] },
          });
          window.publishCodex(weekly);
          return new Promise(() => {});
        }
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
        return [];
      } } };
    }, { desktop, frame, weekly });
    await gotoStoredApp(page);
    const summary = page.locator("#agent-usage summary");
    const usage = page.locator("#usage-detail");
    const projection = usage.locator(".quota-pace-text");
    await summary.click();
    await usage.waitFor({ state: "visible" });
    assert.deepEqual(await usage.locator(".quota-row").allInnerTexts(), ["Weekly\n1% used"]);
    assert.equal(await projection.count(), 0);
    assert.equal(await summary.locator(".quota-warn").count(), 0);
    await page.clock.fastForward("01:00");
    assert.deepEqual(await projection.allTextContents(), ["Runs out ~4d 22h before reset at this pace"]);
    assert.equal(await summary.locator(".quota-warn").count(), 1);
    if (process.env.QUOTA_PACE_CAPTURE && name === "Mac") {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${process.env.QUOTA_PACE_CAPTURE}/${engine}-${colorScheme}.png` });
      }
    }

    const publish = (quota, status = "ok") => page.evaluate(
      ([quota, status]) => window.publishCodex(quota, status), [quota, status]);
    for (const [quota, status] of [
      [weekly, "stale"],
      [{ ...weekly, resets_at: undefined }],
      [{ ...weekly, resets_at: resetIn(1) }],
      [{ ...weekly, kind: "codex_scoped", name: "Spark daily" }],
    ]) {
      await publish(quota, status);
      assert.equal(await projection.count(), 0);
      assert.equal(await summary.locator(".quota-warn").count(), 0);
    }
    await publish({ ...frame.usage.windows[0], percent: 5, resets_at: resetIn(300 - 28) });
    assert.equal(await projection.count(), 0);
    await page.clock.fastForward("01:00");
    assert.deepEqual(await projection.allTextContents(), ["On pace to use 50% by reset"]);
  });

  test(`${name} shows included pace and remembers the quota warning setting`, async t => {
    const page = await browser.newPage({ userAgent: ua, viewport: { width: desktop ? 1500 : 393, height: 850 } });
    t.after(() => page.close());
    const at = new Date("2026-09-30T19:24:00Z");
    const resetIn = minutes => new Date(+at + minutes * 60000).toISOString();
    const session = { ...frame.usage.windows[0], percent: 60, resets_at: resetIn(150), level: "ok" };
    const weekly = { ...frame.usage.windows[1], percent: 95, resets_at: resetIn(360), level: "critical" };
    const codex = { kind: "codex_scoped", name: "Spark 5h", percent: 70, resets_at: resetIn(150), level: "ok" };
    const initial = { ...frame, usage: { status: "ok", windows: [session, weekly] },
      codex_usage: { status: "ok", windows: [{ ...weekly, percent: 40, level: "ok" }, codex] } };
    await page.clock.install({ time: new Date(+at - 60000) });
    await page.clock.pauseAt(at);
    await page.addInitScript(initial => {
      window.moomuxDesktop = initial.desktop;
      window.moomuxNativeMacMenus = false;
      localStorage.setItem("host", "fixture.example");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "watch") {
          window.publishQuota = usage => args.snapshots.onmessage({ ...initial.frame, usage });
          window.publishQuota(initial.frame.usage);
          return new Promise(() => {});
        }
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
        return [];
      } } };
    }, { frame: initial, desktop });
    await gotoStoredApp(page);
    const quotaSummary = page.locator("#agent-usage summary");
    const usage = page.locator("#usage-detail");
    const claude = quotaSummary.locator(desktop ? ".mac-quota-agent" : ".quota-agent").first();
    const codexSummary = quotaSummary.locator(desktop ? ".mac-quota-agent" : ".quota-agent").last();
    assert.match(await claude.locator(".quota-warn").innerText(), /5h 60%/);
    assert.equal(await claude.locator(".quota-critical").count(), 0);
    assert.match(await codexSummary.locator(".quota-warn").innerText(), desktop ? /Spark 5h 70%/ : /!/);
    await quotaSummary.click();
    await usage.waitFor({ state: "visible" });
    assert.match(await usage.innerText(), /Runs out ~50m before reset at this pace/);
    assert.match(await usage.innerText(), /On pace to use 99% by reset/);
    assert.match(await usage.innerText(), /Runs out ~1h 25m before reset at this pace/);
    const track = usage.locator(".quota-pace-track").first();
    assert.equal(await track.evaluate(el => el.style.getPropertyValue("--quota-pace")), "50%");
    const capture = async screen => {
      if (!process.env.QUOTA_PACE_CAPTURE || !["Mac", "iPhone"].includes(name)) return;
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${process.env.QUOTA_PACE_CAPTURE}/${engine}-${name}-${colorScheme}-${screen}.png` });
      }
    };
    await capture("usage");
    const publishClaude = (windows, status = "ok") => page.evaluate(
      usage => window.publishQuota(usage), { status, windows });
    const firstMinutes = { ...session, percent: 98, resets_at: resetIn(290), level: "critical" };
    await publishClaude([firstMinutes, weekly]);
    assert.equal(await claude.locator(".quota-warn,.quota-critical").count(), 0);
    await publishClaude([{ ...firstMinutes, percent: 100 }, weekly]);
    assert.match(await claude.locator(".quota-critical").innerText(), /5h \u26A0/);
    await publishClaude([session, weekly], "stale");
    assert.equal(await claude.locator(".quota-warn,.quota-critical").count(), 0);
    assert.equal(await usage.getByText(/50m before reset/).count(), 0);
    await publishClaude([session, weekly]);
    await page.clock.fastForward("00:31:00");
    assert.equal(await claude.locator(".quota-warn").count(), 0);

    if (desktop) {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Workspace options" }).click();
      await page.locator("#settings").click();
      await page.getByRole("button", { name: "General", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Usage Settings" }).click();
    }
    const warnings = page.getByRole("dialog", { name: desktop ? "Settings" : "Usage Settings", exact: true })
      .getByLabel("Quota warnings");
    assert.equal(await warnings.inputValue(), "pace");
    await capture("settings");
    await warnings.selectOption("threshold");
    await page.reload();
    assert.match(await claude.locator(".quota-critical").innerText(), desktop ? /W 95%/ : /95%/);
    assert.equal(await claude.locator(".quota-warn").count(), 0);
    await quotaSummary.click();
    await usage.waitFor({ state: "visible" });
    assert.ok(await usage.locator(".quota-pace-track").first().isVisible());
  });
}

test("Mac hides the usage pill with the least used quota first, and only when room runs short", async t => {
  const page = await browser.newPage({ userAgent: "Macintosh", viewport: { width: 1900, height: 600 } });
  t.after(() => page.close());
  await page.clock.setFixedTime(new Date("2026-09-30T19:24:00Z"));
  await page.addInitScript(({ frame }) => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.example");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
      if (cmd === "take_pairing_links") return [];
      if (cmd === "watch") {
        window.publish = metadata => args.snapshots.onmessage({ sessions: frame.sessions, views: frame.views, ...metadata });
        window.publish(frame);
        return new Promise(() => {});
      }
      if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
    } } };
  }, { frame });
  await gotoStoredApp(page);
  const toolbar = page.locator("#detail > header");
  const usage = percent => ({ status: "ok", windows: [{ ...frame.usage.windows[0], percent, level: "ok" }] });
  const checkFit = async (claude, codex, mostUsed) => {
    await page.evaluate(data => window.publish(data), { usage: usage(claude), codex_usage: usage(codex) });
    await toolbar.locator(`.mac-quota-agent[title="${mostUsed}"]`)
      .getByText(`${Math.max(claude, codex)}%`, { exact: true }).waitFor();

    // Font metrics change how much room each pill needs. Measure both layouts
    // before the next frame, then let the toolbar handle each resize itself.
    const { bothWidth, oneWidth } = await toolbar.evaluate(async (header, mostUsed) => {
      await document.fonts.ready;
      const leastUsed = header.querySelector(`.mac-quota-agent:not([title="${mostUsed}"])`);
      header.style.width = "max-content";
      const bothWidth = header.offsetWidth;
      leastUsed.style.display = "none";
      const oneWidth = header.offsetWidth;
      leastUsed.style.removeProperty("display");
      header.style.removeProperty("width");
      return { bothWidth, oneWidth };
    }, mostUsed);

    const expectPills = async (width, ...expected) => {
      const shown = await toolbar.evaluate(async (header, width) => {
        header.style.width = width ? `${width}px` : "";
        // Observe this layout pass after the toolbar's own resize callback.
        await new Promise(done => {
          const observer = new ResizeObserver(() => { observer.disconnect(); done(); });
          observer.observe(header);
        });
        return [...header.querySelectorAll(".mac-quota-agent")]
          .filter(el => el.getClientRects().length).map(el => el.title);
      }, width);
      assert.deepEqual(shown, expected, `Toolbar width ${width ?? "auto"}, most used ${mostUsed}`);
    };
    // Stay clear of pixel rounding on either side of each threshold.
    const margin = 8;
    await expectPills(bothWidth + margin, "Claude", "Codex");
    await expectPills(bothWidth - margin, mostUsed);
    await expectPills(oneWidth + margin, mostUsed);
    await expectPills(oneWidth - margin);
    await expectPills(oneWidth + margin, mostUsed);
    await expectPills(null, "Claude", "Codex");
  };
  await checkFit(80, 10, "Claude");
  await checkFit(10, 80, "Codex");
});

for (const mac of [true, false]) {
  test(`${mac ? "Mac" : "iPhone"} renders Antigravity quota usage alongside Claude and Codex`, async t => {
    const page = await browser.newPage({ userAgent: mac ? "Macintosh" : "iPhone",
      viewport: { width: mac ? 1500 : 393, height: 850 } });
    t.after(() => page.close());
    await page.clock.install({ time: new Date("2026-09-30T19:24:00Z") });
    await page.addInitScript(({ mac, frame }) => {
      window.moomuxDesktop = mac;
      localStorage.setItem("host", "fixture.example");
      localStorage.setItem("quotaWarning", "threshold");
      window.__TAURI__ = { core: { Channel: class {}, async invoke(cmd, args) {
        if (cmd === "take_pairing_links") return [];
        if (cmd === "watch") {
          window.publish = metadata => args.snapshots.onmessage({ sessions: frame.sessions, views: frame.views, ...metadata });
          window.publish(frame);
          return new Promise(() => {});
        }
        if (cmd === "session_action" && args.action.method === "Config") return { cfg: { projects: { Demo: {} } } };
      } } };
    }, { mac, frame });
    await gotoStoredApp(page);
    const publish = data => page.evaluate(data => window.publish(data), data);
    const summary = page.locator("#agent-usage summary"), detail = page.locator("#usage-detail");
    const agyUsage = {
      status: "ok",
      updated_at: "2026-09-30T19:24:44Z",
      windows: [{ kind: "session", name: "5h", percent: 42, resets_at: "2026-09-30T21:49:59Z", level: "ok", headline: true }],
      tokens: { window_days: 30, input: 500, output: 100, cache_read: 20, cache_write: 10 },
    };
    await publish({ ...frame, antigravity_usage: agyUsage });
    assert.ok(await page.locator("#usage-line .brand-antigravity").evaluate(el => getComputedStyle(el).maskImage !== "none"));
    await summary.click();
    assert.match(await detail.innerText(), /Antigravity/);
    assert.match(await detail.innerText(), /42% used/);
    if (mac) {
      assert.match(await detail.innerText(), /Local tokens \(30 days\): input 500, output 100, cache read 20, cache write 10/);
      await page.keyboard.press("Escape");
      await page.locator("#mac-workspace-options").click();
      await page.locator("#settings").click();
      await page.getByRole("button", { name: "General", exact: true }).click();
      assert.match(await page.locator("#usage-settings").innerText(), /Claude, Codex, and Antigravity/);
      await page.locator("#settings-sheet").getByRole("button", { name: "Done" }).click();
      await summary.click();
      await detail.waitFor();
    } else {
      const agyTokens = detail.getByRole("button", { name: "Antigravity" });
      assert.equal(await agyTokens.getAttribute("aria-expanded"), "false");
      await agyTokens.click();
      assert.match(await detail.innerText(), /Local tokens \(30 days\)/);
    }
    await publish({ antigravity_usage: { status: "signed_out" } });
    assert.match(await detail.innerText(), /Antigravity is signed out — run antigravity login/);
  });
}
