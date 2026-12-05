import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  async function openPane(t, agent) {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      userAgent, viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    });
    await page.addInitScript(agent => {
      localStorage.setItem("host", "fixture.example");
      window.sent = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          window.setAgent = agent => args.snapshots.onmessage({
            sessions: [{ id: "0", name: "Trial", project: "Test", agent }], views: { 0: { state: "working" } },
          });
          setAgent(agent);
        }
        if (method === "take_pairing_links") return [];
        if (method === "attach") return new Promise(() => {});
        if (method === "keys") sent.push(args.data);
      } } };
    }, agent);
    await page.goto(appUrl);
    const tap = name => page.getByRole("button", { name, exact: true }).tap();
    await tap("Trial: working");
    async function check(label, pasted, submit) {
      await tap(label);
      const expected = [[...Buffer.from(pasted)]];
      if (submit) expected.push([13]);
      assert.deepEqual(await page.evaluate(() => sent.splice(0)), expected, label);
    }
    return { page, tap, check };
  }

  for (const agent of ["codex", "claude"]) {
    test(`${platform} ${agent} snippet spelling, whitespace and Return bytes`, async t => {
      const { page, tap, check } = await openPane(t, agent);
      const codex = agent === "codex";
      for (const [label, pasted, submit] of [
        [codex ? "$tag" : "/tag", codex ? "$tag " : "/tag", true],
        [codex ? "$reseed" : "/reseed", codex ? "$reseed " : "/reseed", true],
        [codex ? "$kill" : "/kill", codex ? "$kill " : "/kill", false],
        [codex ? "$spawn…" : "/spawn…", codex ? "$spawn " : "/spawn ", false],
        ["/clear", "/clear", true],
      ]) {
        await tap("Snippets");
        await check(label, pasted, submit);
      }
      const custom = [
        [" /kill", " /kill", false],
        ["/unknown  ", "/unknown  ", true],
        // Whitespace already closes Codex's popup, so no extra space is added.
        ["/tag\t\u200b", codex ? "$tag\t\u200b" : "/tag\t\u200b", true],
      ];
      await page.evaluate(rows => localStorage.setItem("snippets", JSON.stringify(
        rows.map(([text, , submit], i) => ({ id: String(i), text, submit })),
      )), custom);
      for (const [i, label] of ["/kill", "/unknown…", codex ? "$tag" : "/tag"].entries()) {
        await tap("Snippets");
        // Read by menu position so a title regression cannot mask wrong wire bytes.
        const item = page.locator(".snippet-menu button").nth(i);
        const actual = await item.textContent();
        await check(actual, custom[i][1], custom[i][2]);
        assert.equal(actual, label);
      }
    });
  }

  test(`${platform} snippet spelling uses the agent when the menu opens`, async t => {
    const { page, tap, check } = await openPane(t, "codex");
    await tap("Snippets");
    await page.evaluate(() => setAgent("claude"));
    await check("$tag", "$tag ", true);
    await tap("Snippets");
    await check("/tag", "/tag", true);
  });

  test(`${platform} OpenCode spells a skill snippet with @, honoring the per-snippet flag`, async t => {
    const { page, tap, check } = await openPane(t, "opencode");
    await tap("Snippets");
    await check("@kill", "@kill", false);
    await page.evaluate(() => localStorage.setItem("snippets", JSON.stringify([
      { id: "a", text: "/kill", submit: true, skill: false },
      { id: "b", text: "/review now", submit: true, skill: true },
      { id: "c", text: "$deploy", submit: false, skill: true },
    ])));
    await tap("Snippets");
    await check("/kill", "/kill", true);
    await tap("Snippets");
    await check("@review now", "@review now", true);
    await tap("Snippets");
    await check("@deploy", "@deploy", false);
  });
}
