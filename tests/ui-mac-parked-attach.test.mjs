import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

for (const [platform, host] of [["Mac", ""], ["Mac", "core.example"], ["iPhone", "core.example"]]) {
  test(`${platform} parked attach: ${host || "local socket"}`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const phone = platform === "iPhone";
    const page = await browser.newPage(phone
      ? { userAgent: "iPhone", viewport: {width: 402, height: 874}, hasTouch: true }
      : { userAgent: "Macintosh", viewport: {width: 1150, height: 760} });
    page.setDefaultTimeout(5000);
    await page.addInitScript(({host, phone}) => {
      window.moomuxDesktop = !phone;
      window.moomuxLocalSocket = !host;
      localStorage.setItem("host", host);
      window.starts = [];
      window.panes = [];
      const snapshot = {sessions: [
        {id: "a", name: "Original pane", project: "Workbench"},
        {id: "b", name: "Resume work", project: "Workbench", agent: "claude", branch: "feature/attach"},
      ], views: {a: {state: "working"}, b: {state: "parked"}}};
      window.__TAURI__ = {core: {Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          window.publish = state => {
            snapshot.views.b.state = state;
            if (state === "working") snapshot.sessions[1].agent = "codex";
            args.snapshots.onmessage(structuredClone(snapshot));
          };
          publish("parked");
          return new Promise(() => {});
        }
        if (method === "attach") {
          panes.push(args.request);
          args.bytes.onmessage(new TextEncoder().encode("Workbench terminal\r\n> "));
          return new Promise(() => {});
        }
        if (method !== "session_action") return;
        const {action} = args;
        if (action.method === "Config") return {cfg:{excluded_agents:["excluded"]}};
        if (action.method === "AgentOptions") return {agents: ["claude","codex","excluded"].map(name => ({name}))};
        if (["StartFresh", "EnsureTmux", "SetSessionAgent"].includes(action.method)) {
          starts.push(args);
          return new Promise((resolve, reject) => { window.complete = resolve; window.refuse = reject; });
        }
        return {};
      }}};
    }, {host, phone});
    await page.goto(appUrl);
    const row = id => page.locator(`.row[data-session-id="${id}"]`);
    const picker = page.locator(".parked-picker");
    const choose = async agent => {
      await picker.locator("summary").click();
      await picker.getByRole("button", {name:agent, exact:true}).click();
    };
    if (phone) {
      await row("b").tap();
      const resume = page.getByRole("button", { name: "Resume session", exact: true });
      await resume.waitFor();
      await picker.locator("summary").tap();
      await picker.getByRole("button", {name:"codex", exact:true}).waitFor();
      assert.equal(await picker.getByRole("button", {name:"excluded"}).count(), 0);
      assert.deepEqual(await page.evaluate(() => [starts, panes]), [[], []]);
      if (process.env.PARKED_CAPTURE) await page.screenshot({path:`${process.env.PARKED_CAPTURE}/ios-start-fresh.png`});
      await picker.getByRole("button", {name:"codex", exact:true}).tap();
      assert.ok(await resume.isDisabled());
      await page.evaluate(() => refuse('unknown method "StartFresh"'));
      await page.locator("#pane-error").getByText(/too old/).waitFor();
      assert.deepEqual(await page.evaluate(() => panes), []);
      await choose("codex");
      await page.evaluate(() => complete({}));
      await page.locator("#terminal").waitFor();
      await page.evaluate(() => { publish("working"); publish("parked"); });
      // A parked session closes the terminal back to the list, as in Swift.
      await row("b").tap();
      await resume.tap();
      await page.evaluate(() => complete({}));
      await page.locator("#terminal").waitFor();
      assert.deepEqual(await page.evaluate(() => starts.map(({action}) => action)), [
        {method:"StartFresh",args:{id:"b",agent:"codex"}},
        {method:"StartFresh",args:{id:"b",agent:"codex"}},
        {method:"EnsureTmux",args:{id:"b"}},
      ]);
      assert.deepEqual(await page.evaluate(() => panes.map(p => [p.host,p.id,p.explicit])),
        [[host,"b",true],[host,"b",true]]);
      return;
    }
    await row("a").click();
    await row("b").click();
    await picker.locator("summary").click();
    await picker.getByRole("button", {name:"claude"}).waitFor();
    assert.equal(await picker.getByRole("button", {name:"excluded"}).count(), 0);
    if (host && process.env.PARKED_CAPTURE) await page.screenshot({path:`${process.env.PARKED_CAPTURE}/choices.png`});
    assert.deepEqual(await page.evaluate(() => starts), []);
    assert.deepEqual(await page.evaluate(() => panes.map(p => [p.id, p.explicit])), [["a",false]]);
    await picker.getByRole("button", {name:"claude"}).click();
    assert.ok(await page.locator("#attach").isDisabled());
    await page.evaluate(() => refuse('unknown method "StartFresh"'));
    await page.locator("#pane-error").getByText(/too old/).waitFor();
    await page.locator("#attach").click();
    await page.evaluate(() => refuse("cannot verify ownership of the new codex conversation"));
    assert.equal(await page.locator("#pane-error").textContent(), "cannot verify ownership of the new codex conversation");
    await choose("codex");
    await row("a").click();
    await page.evaluate(() => complete({hint:"late hint"}));
    assert.equal(await page.evaluate(() => panes.length), 1);
    assert.ok(await page.locator("#terminal").isVisible());
    await row("b").click();
    await choose("codex");
    await page.evaluate(() => complete({hint:"Trust the capture hooks in /hooks."}));
    await page.locator("#create-hint-text").getByText("Trust the capture hooks in /hooks.").waitFor();
    await page.evaluate(() => publish("parked"));
    assert.ok(await page.locator("#terminal").isVisible(), "stale snapshot closed the new pane");
    await page.evaluate(() => publish("working"));
    if (host && process.env.PARKED_CAPTURE) await page.screenshot({path:`${process.env.PARKED_CAPTURE}/hint.png`});
    await page.evaluate(() => publish("parked"));
    assert.ok(await page.locator("#terminal").isHidden());
    await page.locator("#attach").click();
    await page.evaluate(() => complete({hint:""}));
    assert.deepEqual(await page.evaluate(() => starts), [
      {host,action:{method:"StartFresh",args:{id:"b",agent:"claude"}}},
      {host,action:{method:"EnsureTmux",args:{id:"b"}}},
      {host,action:{method:"StartFresh",args:{id:"b",agent:"codex"}}},
      {host,action:{method:"StartFresh",args:{id:"b",agent:"codex"}}},
      {host,action:{method:"EnsureTmux",args:{id:"b"}}},
    ]);
    assert.deepEqual(await page.evaluate(() => panes.map(p => [p.host,p.id,p.explicit])),
      [[host,"a",false],[host,"b",true],[host,"b",true]]);
  });
}
