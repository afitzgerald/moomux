import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gotoStoredApp, launchBrowser } from "./ui-browser.mjs";
import { setListFilter } from "./ui-list-filter-controls.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(t, colorScheme, userAgent = "Macintosh") {
  const page = await browser.newPage({ colorScheme, userAgent, viewport: { width: 1040, height: 680 } });
  t.after(() => page.close());
  await page.addInitScript(() => {
    window.moomuxDesktop = true;
    localStorage.setItem("host", "fixture.invalid");
    const projects = { Studio: {}, Hidden: {}, Atlas: {}, Tools: {} };
    let order = JSON.parse(localStorage.getItem("project-order")) || Object.keys(projects);
    const trace = window.trace = { actions: [], attaches: 0, detaches: 0 };
    document.addEventListener("dragover", e => {
      if (e.target.closest("[data-project-drop-edge]")) trace.effect = e.dataTransfer.dropEffect;
    });
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "take_pairing_links") return [];
      if (method === "watch") {
        const sessions = ["Atlas", "Studio", "Tools"].map(project => ({ id: project, name: `${project} session`, project }));
        window.publish = (fields = {}) => args.snapshots.onmessage({
          sessions, views: Object.fromEntries(sessions.map(s => [s.id, { state: "working" }])), ...fields,
        });
        window.publish();
        return new Promise(() => {});
      }
      if (method === "attach") {
        trace.attaches++;
        args.bytes.onmessage(new TextEncoder().encode("Terminal ready.\r\n"));
        return new Promise(() => {});
      }
      if (method === "detach") trace.detaches++;
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "Config") return { cfg: { projects, order } };
      if (action.method === "Themes") return { themes: [] };
      if (action.method === "AgentOptions") return { agents: [] };
      trace.actions.push(action);
      if (action.method === "MoveProject") {
        if (trace.actions.length === window.failStep) throw Error("Move refused");
        const index = order.indexOf(action.args.name), next = index + action.args.delta;
        [order[index], order[next]] = [order[next], order[index]];
        localStorage.setItem("project-order", JSON.stringify(order));
      }
      return {};
    } } };
  });
  await gotoStoredApp(page);
  await page.waitForFunction(() => document.querySelector("[data-drag-project]")?.dataset.dragProject === "Studio");
  return page;
}

const heading = (page, name) => page.locator(`[data-drag-project="${name}"] .list-disclosure`);
// GhosttyConfig belongs to the terminal colors, not to the drag.
const actions = page => page.evaluate(() => window.trace.actions.filter(a => a.method !== "GhosttyConfig"));
const headings = page => page.locator("[data-drag-project]").evaluateAll(nodes => nodes.map(n => n.dataset.dragProject));
const step = (name, delta) => ({ method: "MoveProject", args: { name, delta } });

// Windows and Ubuntu share the Mac's project drag (docs/platform-parity.md).
const platforms = [
  ["Mac", "light", "Macintosh"], ["Mac", "dark", "Macintosh"],
  ["Windows", "light", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "light", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"],
];
for (const [platform, scheme, userAgent] of platforms) {
  test(`${platform} ${scheme}: header drag persists adjacent project swaps and keeps the selected pane`, async t => {
    const page = await fixture(t, scheme, userAgent);
    const target = page.locator('.row[data-session-id="Tools"]');
    await target.click();
    const terminal = page.locator(".terminal-surface:not([inert]) .xterm");
    await terminal.getByText("Terminal ready.", { exact: true }).waitFor();
    const pane = await terminal.elementHandle();
    const background = await target.evaluate(n => getComputedStyle(n).backgroundColor);
    const from = await heading(page, "Studio").boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + to.height * .75, { steps: 12 });
    await page.mouse.move(to.x + 41, to.y + to.height * .75);
    await page.locator('[data-project-drop-edge="after"]').waitFor({ timeout: 3000 });
    assert.equal(await page.locator("[data-drop-edge]").count(), 0);
    const style = await target.evaluate(n => {
      const s = getComputedStyle(n);
      return [s.backgroundColor, s.backgroundImage, s.backgroundPositionY, s.backgroundSize];
    });
    assert.equal(style[0], background);
    assert.match(style[1], /linear-gradient/);
    assert.equal(style[2], "100%");
    assert.match(style[3], / 2px$/);
    assert.equal(await page.evaluate(() => window.trace.effect), "move");
    if (process.env.MAC_PROJECT_DRAG_DIR) await page.screenshot({ path: `${process.env.MAC_PROJECT_DRAG_DIR}/${platform}-${scheme}.png` });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector("[data-drag-project]")?.dataset.dragProject === "Atlas");
    assert.deepEqual(await actions(page), Array(3).fill(step("Studio", 1)));
    assert.equal(await target.getAttribute("aria-current"), "true");
    assert.ok(await terminal.evaluate((node, original) => node === original, pane));
    assert.deepEqual(await page.evaluate(() => [trace.attaches, trace.detaches]), [1, 0]);
    assert.equal(await page.locator("[data-project-drop-edge]").count(), 0);
    await page.reload();
    await heading(page, "Tools").waitFor();
    assert.deepEqual(await headings(page), ["Atlas", "Tools", "Studio"]);
    assert.deepEqual(await actions(page), []);
  });
}

test("invalid, foreign, stale and disconnected drops never write", async t => {
  const page = await fixture(t, "light");
  await page.evaluate(() => {
    const header = name => document.querySelector(`[data-drag-project="${name}"]`);
    const send = (node, type, dataTransfer) => node.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer, clientY: node.getBoundingClientRect().bottom - 1,
    }));
    const source = header("Studio"), target = header("Tools");
    for (const mode of ["foreign", "self", "outside", "mismatch", "stale", "offline"]) {
      const data = new DataTransfer();
      if (mode !== "foreign") send(header("Studio"), "dragstart", data);
      if (mode === "mismatch") data.setData("application/x-moomux-project", "Tools");
      if (mode === "stale") {
        window.publish({ sessions: [{ id: "Studio", project: "Studio", name: "renamed" }, {id: "Tools", project: "Tools", name: "Tools"}] });
      }
      if (mode === "offline") window.publish({ sessions: [], err: "Offline" });
      send(mode === "self" ? source : mode === "outside" ? document.getElementById("sessions") : header("Tools") || target, "drop", data);
    }
  });
  assert.deepEqual(await actions(page), []);
});

test("a refused adjacent swap stops the move and refreshes the persisted partial order", async t => {
  const page = await fixture(t, "dark");
  await page.evaluate(() => { window.failStep = 2; });
  await heading(page, "Tools").dragTo(heading(page, "Studio"), { targetPosition: { x: 20, y: 1 } });
  await page.waitForFunction(() => document.querySelectorAll("[data-drag-project]")[1]?.dataset.dragProject === "Tools");
  assert.deepEqual(await actions(page), [step("Tools", -1), step("Tools", -1)]);
  assert.deepEqual(await headings(page), ["Studio", "Tools", "Atlas"]);
});

test("folder-first: loose project headers move; folder headers and project subheaders do not", async t => {
  const page = await fixture(t, "light");
  await page.evaluate(() => window.publish({ folder_rows: [
    { kind: "session", id: "Studio", project: "Studio", folder: "Filed" },
    { kind: "session", id: "Atlas", project: "Atlas" },
    { kind: "session", id: "Tools", project: "Tools" },
  ] }));
  await setListFilter(page, "Group by Folder", true);
  await page.locator("#mac-workspace-options").click();
  await page.locator("#settings").click();
  await page.locator("#settings-categories").getByRole("button", { name: "Appearance" }).click();
  await page.getByLabel("Projects in Folders").check();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const folder = page.locator("h2").filter({ has: page.getByRole("button", { name: "Filed", exact: true }) });
  const subheader = page.locator("h3").filter({ has: page.getByRole("button", { name: "Studio", exact: true }) });
  for (const nonProject of [folder, subheader]) {
    assert.ok(await nonProject.isVisible());
    assert.equal(await nonProject.evaluate(n => n.draggable), false);
    await nonProject.dragTo(heading(page, "Tools"));
  }
  assert.deepEqual(await actions(page), []);
  await heading(page, "Tools").dragTo(heading(page, "Atlas"), {targetPosition: {x: 15, y: 1}});
  assert.deepEqual(await actions(page), [step("Tools", -1)]);
});
