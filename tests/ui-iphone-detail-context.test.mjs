import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("phone Details shows only the selected session's context and preserves prompt selection on Watch", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 402, height: 874 }, userAgent: "iPhone", isMobile: true, hasTouch: true,
  });
  const recovered = "Compare the two terminal renderers.\nKeep the <canvas> fallback.";
  await page.addInitScript(prompt => {
    localStorage.setItem("host", "demo");
    localStorage.setItem("mergeRightLinks", "true");
    const sessions = [
      { id: "a", project: "Moomux", name: "Terminal renderers", branch: "terminal/render-trial",
         agent: "codex", dangerous: true, prompt: "Use the stored brief.",
         ticket: "https://example.test/ticket/1", pr: "https://example.test/pr/2" },
      { id: "b", project: "Moomux", name: "Older session", ticket: "DEMO-42" },
    ];
    const views = { a: { state: "parked", prompt, pr: {state: "OPEN"} }, b: { state: "parked", quip: "Waiting for review" } };
    window.opened = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") {
        window.publish = value => {
          views.a.prompt = value;
          args.snapshots.onmessage(structuredClone({ sessions, views }));
        };
        window.publish(prompt);
        return new Promise(() => {});
      }
      if (method === "phone_terminal_link") window.opened.push([args.destination.web.url, args.mergeRight]);
      if (method === "phone_merge_target") return args.pr;
      if (method === "take_pairing_links") return [];
      if (args?.action?.method === "Config") return { cfg: { projects: { Moomux: {} } } };
      if (args?.action?.method === "Themes") return { themes: [] };
    } } };
  }, recovered);
  await page.goto(appUrl);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Terminal renderers: parked").tap();
  const text = page.locator("#first-prompt-text");
  assert.equal(await text.innerText(), recovered);
  const metadata = page.locator("#description .context-row");
  assert.deepEqual(await metadata.locator(":scope > span").allTextContents(), ["State", "Project", "Branch", "Agent"]);
  assert.deepEqual(await metadata.locator("b").allTextContents(), ["parked", "Moomux", "terminal/render-trial", "codex"]);
  const type = await page.evaluate(() => {
    const metrics = selector => {
      const style = getComputedStyle(document.querySelector(selector));
      return { size: parseFloat(style.fontSize), weight: style.fontWeight, color: style.color };
    };
    return {
      label: metrics("#description .context-row span"), value: metrics("#description .context-row b"),
      heading: metrics("#detail-pr h2"), prValue: metrics("#detail-pr-fields b"),
      action: metrics("#phone-changes"), prompt: metrics("#first-prompt-text"),
    };
  });
  assert.deepEqual([type.label.weight, type.value.weight, type.action.weight], ["400", "400", "400"]);
  assert.equal(type.value.size, type.label.size);
  assert.equal(type.action.size, type.label.size);
  assert.ok(Number(type.heading.weight) > Number(type.label.weight));
  assert.deepEqual(type.prValue, type.value);
  assert.equal(type.heading.color, type.value.color);
  assert.notEqual(type.value.color, type.label.color);
  assert.ok(type.prompt.size < type.label.size, "Swift uses callout for the first prompt");
  const groups = ["description", "phone-git-actions", "detail-pr", "phone-first-prompt", "detail-links", "phone-detail-edits"];
  const tops = await Promise.all(groups.map(async id => (await page.locator(`#${id}`).boundingBox()).y));
  assert.ok(tops.every((top, i) => !i || top > tops[i - 1]), "Details groups follow Swift's reading order");
  for (const name of ["Ticket", "Pull Request", "Open in MergeRight"]) await page.getByRole("link", {name, exact: true}).click();
  assert.deepEqual(await page.evaluate(() => opened), [
    ["https://example.test/ticket/1", false], ["https://example.test/pr/2", false], ["https://example.test/pr/2", true],
  ]);
  assert.ok(await page.getByText("⚠ Permissions skipped", { exact: true }).isVisible());
  assert.equal(await text.evaluate(el => getComputedStyle(el).userSelect), "text");
  if (process.env.PHONE_DETAIL_SCREENSHOT) await page.screenshot({ path: process.env.PHONE_DETAIL_SCREENSHOT });
  await text.evaluate(el => window.getSelection().selectAllChildren(el));
  await page.evaluate(value => window.publish(value), recovered);
  assert.equal(await page.evaluate(() => window.getSelection().toString()), recovered);
  await page.evaluate(() => window.publish(""));
  assert.equal(await text.innerText(), "Use the stored brief.");
  await button("‹ Sessions").tap();
  await button("Older session: parked").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /stored brief|Permissions skipped/);
  await button("Older session: parked").tap();
  assert.match(await page.locator("#description").innerText(), /Agent\s+claude/);
  assert.match(await page.locator("#description").innerText(), /Doing\s+Waiting for review/);
  assert.ok(await page.locator("#detail-links").isHidden());
  assert.ok(await page.getByRole("heading", { name: "First prompt" }).isHidden());
  assert.equal(await text.textContent(), "");
  assert.ok(await page.locator(".permission-warning").isHidden());
});
