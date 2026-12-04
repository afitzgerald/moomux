import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(t, colorScheme) {
  const page = await browser.newPage({ colorScheme, userAgent: "Macintosh", viewport: { width: 1040, height: 680 } });
  t.after(() => page.close());
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    const names = { a: "Release checklist", b: "Build review", c: "Sidebar design" };
    let order = JSON.parse(localStorage.getItem("fixture-order")) || Object.keys(names);
    const trace = window.trace = { writes: [], attaches: [], detaches: 0 };
    document.addEventListener("dragover", event => {
      if (event.target.closest(".row[data-drop-edge]")) trace.effect = event.dataTransfer.dropEffect;
    });
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        window.publish = () => args.snapshots.onmessage({
          sessions: order.map(id => ({ id, project: "Studio", name: names[id] })),
          rows: { Studio: order.map(id => ({ id })) },
          views: Object.fromEntries(order.map(id => [id, { state: "working" }])),
        });
        window.publish();
        return new Promise(() => {});
      }
      if (method === "attach") {
        trace.attaches.push(args.bytes);
        args.bytes.onmessage(new TextEncoder().encode("Build review terminal ready.\r\n"));
        return new Promise(() => {});
      }
      if (method === "detach") trace.detaches++;
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "Config") return { cfg: { projects: { Studio: {} } } };
      if (action.method === "Themes") return { themes: [] };
      if (action.method === "ReorderSessions") {
        trace.writes.push(action.args.ids);
        order = [...action.args.ids];
        localStorage.setItem("fixture-order", JSON.stringify(order));
        // Deliver the authoritative snapshot separately from the write acknowledgement.
      }
      return {};
    } } };
  });
  await gotoStoredApp(page);
  return page;
}

for (const colorScheme of ["light", "dark"]) {
  test(`Mac ${colorScheme}: drag to either row edge without switching the attached pane`, async t => {
    const page = await fixture(t, colorScheme);
    const rows = page.locator("#sessions .row");
    const row = id => page.locator(`#sessions .row[data-session-id="${id}"]`);
    const order = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.sessionId));
    const terminal = page.locator(".terminal-surface:not([inert]) .xterm");
    await row("b").click();
    await terminal.getByText("Build review terminal ready.", { exact: true }).waitFor();
    const original = await terminal.elementHandle();
    const writes = [];
    for (const [edge, expected] of [["before", ["c", "a", "b"]], ["after", ["a", "c", "b"]]]) {
      const previousOrder = await order();
      const from = await row("c").boundingBox();
      const to = await row("a").boundingBox();
      const x = to.x + to.width / 2;
      const y = to.y + to.height * (edge === "before" ? 0.25 : 0.75);
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.move(x + 1, y);
      const target = page.locator(`#sessions [data-session-id="a"][data-drop-edge="${edge}"]`);
      await target.waitFor({ timeout: 3000 });
      const line = await target.evaluate(node => {
        const style = getComputedStyle(node);
        return { size: style.backgroundSize, image: style.backgroundImage, position: style.backgroundPositionY };
      });
      assert.match(line.size, / [12]px$/);
      assert.match(line.image, /linear-gradient/);
      assert.equal(line.position, edge === "before" ? "0%" : "100%");
      assert.equal(await page.evaluate(() => window.trace.effect), "move");
      if (process.env.MAC_ROW_DROP_DIR) {
        await page.screenshot({ path: `${process.env.MAC_ROW_DROP_DIR}/${colorScheme}-${edge}.png` });
      }
      await page.mouse.up();
      writes.push(expected);
      await page.waitForFunction(n => window.trace.writes.length >= n, writes.length);
      assert.deepEqual(await page.evaluate(() => window.trace.writes), writes);
      assert.equal(await page.locator("[data-drop-edge]").count(), 0);
      assert.deepEqual(await order(), previousOrder);
      await page.evaluate(() => window.publish());
      assert.deepEqual(await order(), expected);
      assert.equal(await row("b").getAttribute("aria-current"), "true");
      assert.ok(await terminal.evaluate((node, previous) => node === previous, original));
      const stream = await page.evaluate(edge => {
        const { attaches, detaches } = window.trace;
        attaches[0].onmessage(new TextEncoder().encode(`Still receiving: ${edge}\r\n`));
        return { attaches: attaches.length, detaches };
      }, edge);
      assert.deepEqual(stream, { attaches: 1, detaches: 0 });
      await terminal.getByText(`Still receiving: ${edge}`, { exact: true }).waitFor();
    }
    await page.reload();
    await row("c").waitFor();
    assert.deepEqual(await order(), writes.at(-1));
    assert.deepEqual(await page.evaluate(() => window.trace.writes), []);
  });
}
