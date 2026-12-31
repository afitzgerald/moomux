import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile } from "node:fs/promises";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

test("Mac row menu keeps its target across Watch moves without selecting or attaching", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh", colorScheme:"dark", viewport:{width:1100,height:650}});
  page.setDefaultTimeout(5000);
  const fixture = demoBrowserFixture({desktop:true});
  const pr = fixture.sessions[0].pr;
  const ticket = "https://example.invalid/tickets/DEMO-42";
  await page.addInitScript(({fixture,ticket}) => {
    localStorage.setItem("host","fixture.invalid");
    localStorage.setItem("mergeRightLinks","true");
    window.moomuxDesktop = true;
    window.calls = [];
    window.__TAURI__ = { core:{ Channel:class {}, async invoke(method,args) {
      if (method === "watch") {
        const publish = () => args.snapshots.onmessage(structuredClone(fixture));
        window.reorder = () => { fixture.sessions.reverse(); publish(); };
        window.retag = tag => { fixture.sessions.find(s => s.id === "0").ticket = tag; publish(); };
        window.remove = () => {
          const target = fixture.sessions.find(s => s.id === "0");
          target.id = "replacement"; // same name, same values, different session
          fixture.views.replacement = fixture.views["0"];
          delete fixture.views["0"];
          publish();
        };
        publish();
        return new Promise(() => {});
      }
      if (method === "attach") {
        calls.push({method,id:args.request.id});
        return new Promise(() => {});
      }
      if (method === "detach") calls.push({method});
      if (method === "open_inspector_tag") {
        calls.push({method,...args});
        if (window.refuse) throw Error("Fixture could not present sheet");
      }
      if (method === "session_action" && args.action.method === "SetSessionProtected") {
        calls.push(args.action);
      }
    }}};
  },{fixture,ticket});
  await page.goto(appUrl);
  const row = id => page.locator(`#sessions [data-session-id="${id}"]`);
  const menu = page.getByRole("menu");
  const item = name => menu.getByRole("menuitem",{name,exact:true});
  const active = () => page.evaluate(() => document.activeElement.dataset.sessionId || document.activeElement.id);
  const calls = () => page.evaluate(() => window.calls);
  await row("1").click();
  await row("0").click({button:"right"});
  assert.equal(await item("Ticket").count(),0); // canonical bare ticket
  assert.ok(await item("Pull Request").isVisible());
  await page.keyboard.press("Escape");
  assert.equal(await active(),"0");
  await page.evaluate(ticket => retag(ticket),ticket);
  await row("0").click({button:"right"});
  await page.evaluate(() => reorder());
  assert.equal(await row("1").getAttribute("aria-current"),"true");
  assert.equal(await row("0").getAttribute("aria-current"),"false");
  assert.equal(await menu.getAttribute("aria-label"),"Actions for Compare terminal renderers");
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), [
    "Ticket", "Pull Request", "Open in Chat", "Folder", "Pin to Top", "Protect from Deletion", "Archive", "Edit Session…", "Tags…",
    "Show Changes", "Review in tmux", "Copy Path", "Move Up", "Move Down", "Kill tmux", "Delete Session…",
  ]);
  assert.equal(await menu.getByRole("separator").count(), 3);
  assert.ok(await item("Show Changes").isEnabled());
  // Live positioning may settle a frame after Watch redraws the row.
  await page.waitForFunction(([target, menu]) => {
    const anchor = target.getBoundingClientRect();
    const popup = menu.getBoundingClientRect();
    const anchoredY = Math.min(anchor.y + anchor.height / 2, innerHeight - popup.height - 4);
    return Math.abs(popup.y - anchoredY) < 2;
  }, [await row("0").elementHandle(), await menu.elementHandle()]);
  const evidence = process.env.MAC_CONTEXT_CAPTURE_DIR;
  if (evidence) await page.screenshot({path:`${evidence}/menu.png`});
  await item("Show Changes").click();
  await page.locator("#desktop-changes-session").filter({hasText:"Compare terminal renderers"}).waitFor();
  await page.locator("#desktop-changes [data-close]").click();
  assert.equal(await row("1").getAttribute("aria-current"),"true");
  await row("0").click({button:"right"});
  await item("Ticket").click();
  await row("0").press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  assert.equal(await item("Pull Request").evaluate(el => el === document.activeElement),true);
  await page.keyboard.press("Enter");
  assert.deepEqual(await calls(), [
    {method:"attach",id:"1"}, {method:"open_inspector_tag",url:ticket,mergeRight:false},
    {method:"open_inspector_tag",url:pr,mergeRight:false},
  ]);
  await row("0").press("Shift+F10");
  await page.evaluate(() => retag("file:///tmp/rejected"));
  await menu.waitFor({state:"hidden"});
  await row("0").press("Shift+F10");
  assert.equal(await item("Ticket").count(),0);
  await page.evaluate(() => { window.refuse = true; });
  await item("Pull Request").click();
  const alert = page.getByRole("alertdialog");
  await alert.getByText(/Fixture could not present sheet/).waitFor();
  await alert.getByRole("button", {name:"OK"}).click();
  await alert.waitFor({state:"hidden"});
  await page.waitForFunction(() => document.activeElement.matches(".xterm-helper-textarea")); // the pane takes focus back
  await row("0").press("Shift+F10");
  await item("Protect from Deletion").click();
  assert.deepEqual((await calls()).at(-1), { method: "SetSessionProtected", args: { id: "0", on: true } });
  await row("0").press("Shift+F10");
  await page.evaluate(() => remove());
  await menu.waitFor({state:"hidden"});
  assert.equal(await active(),"mac-sidebar-find"); // The search field is hidden until Find.
  assert.equal(await row("1").getAttribute("aria-current"),"true");
  assert.equal((await calls()).length,5);
  await row("1").click({button:"right"});
  await item("Detach from tmux").click();
  await row("1").click();
  assert.ok(await page.locator("#terminal").isHidden());
  assert.deepEqual((await calls()).slice(5), [{method:"detach"}]);
  if (evidence) await writeFile(`${evidence}/dispatch.json`, JSON.stringify(await calls(),null,2));
});
