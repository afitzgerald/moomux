import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

test("attached iPhone terminal switches only on a deliberate sideways flick", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"iPhone", isMobile:true, hasTouch:true, viewport:{width:393,height:852}});
  await page.addInitScript(() => {
    localStorage.setItem("host", "fixture.invalid");
    window.trace = [];
    window.__TAURI__ = {core:{Channel:class {}, async invoke(cmd,args) {
      if (cmd === "take_pairing_links") return [];
      if (cmd === "watch") {
        window.publish = ids => args.snapshots.onmessage({sessions:ids.map(id => ({id,name:id,project:"Trial"})),
          views:Object.fromEntries(ids.map(id => [id,{state:"working"}]))});
        publish(["first","second"]);
        return new Promise(() => {});
      }
      if (cmd === "attach") {
        window.reconnect = () => args.reconnected.onmessage(2);
        trace.push(["attach",args.request.id]);
        args.bytes.onmessage(new TextEncoder().encode("Swipe fixture\r\nhttps://fixture.invalid/link\r\n").buffer);
        return new Promise(() => {});
      }
      if (args?.action?.method === "SelectWindow") {
        trace.push(["SelectWindow",args.host,args.action.args.id,args.action.args.delta]);
        if (window.refuse) throw Error("fixture: only one window");
      }
      if (["keys","phone_terminal_link"].includes(cmd)) trace.push([cmd,args]);
    }}};
  });
  await page.goto(appUrl);
  await page.getByRole("button",{name:"first: working"}).tap();
  await page.locator(".xterm-rows").getByText("Swipe fixture").waitFor();
  const cdp = await page.context().newCDPSession(page);
  const points = async (path, end = "touchEnd") => {
    const start = Date.now()/1000;
    for (const [i,[x,y,ms]] of path.entries()) {
      await cdp.send("Input.dispatchTouchEvent",{type:i ? "touchMove" : "touchStart",
        touchPoints:[{x,y,id:1}],timestamp:start+ms/1000});
    }
    await cdp.send("Input.dispatchTouchEvent",{type:end,touchPoints:[],timestamp:start+(path.at(-1)[2]+5)/1000});
  };
  const calls = () => page.evaluate(() => trace);
  const delta = (id,n) => ["SelectWindow","fixture.invalid",id,n];
  const expected = [["attach","first"]];
  // CI has dropped this first flick. Record what the swipe's touchstart sees, to say why.
  await page.evaluate(() => addEventListener("touchstart", e => {
    const surface = document.querySelector(".xterm")?.parentElement;
    window.firstTouch ??= {target: `${e.target.tagName}#${e.target.id}.${e.target.className}`,
      dialogs: [...document.querySelectorAll("dialog[open]")].map(d => d.id),
      inert: surface?.inert, selection: String(window.getSelection()), terminal: !!e.target.closest(".xterm")};
  }, {capture:true, once:true}));
  await points([[270,200,0],[220,201,30],[155,200,60]]);
  expected.push(delta("first",1));
  assert.deepEqual(await calls(),expected,JSON.stringify(await page.evaluate(() => ({firstTouch, trace}))));
  await points([[100,200,0],[150,202,30],[210,200,60]]);
  expected.push(delta("first",-1));
  assert.deepEqual(await calls(),expected);
  // Travel, release velocity, unsigned vertical excursion, opposite release, Back edge, cancellation.
  for (const path of [
    [[100,200,0],[150,200,50]],
    [[100,200,0],[160,200,40],[185,200,240]],
    [[100,200,0],[130,250,30],[170,200,60],[210,200,90]],
    [[100,200,0],[220,200,60],[190,200,80]],
    [[30,200,0],[110,200,40],[180,200,70]],
    [[140,200,0],[141,300,40],[142,400,90]],
  ]) await points(path);
  await points([[260,200,0],[180,200,40]],"touchCancel");
  await points([[1,240,0],[54,240,50]],"touchCancel");
  // Even a late native completion cannot act on a cancelled gutter touch.
  await page.evaluate(() => window.dispatchEvent(new Event("moomux-terminal-edge-back")));
  assert.ok(await page.locator("#terminal").isVisible());
  // Extend a terminal text selection with touch: the existing highlight wins.
  const row = await page.locator(".xterm-rows > div").first().boundingBox();
  await page.mouse.move(row.x + 2,row.y + 5);
  await page.mouse.down();
  await page.mouse.move(row.x + 60,row.y + 5,{steps:4});
  await page.mouse.up();
  await page.locator(".xterm-selection div").first().waitFor();
  await points([[260,200,0],[180,200,40]]);
  await page.locator(".xterm-screen").click({position:{x:5,y:50}});
  // A second finger invalidates the one-finger drag even when pinch drains
  // back to a single moving finger before release.
  const touch = (type,touchPoints) => cdp.send("Input.dispatchTouchEvent",{type,touchPoints});
  const finger = (id,x) => ({id,x,y:230});
  await touch("touchStart",[finger(1,210)]);
  await touch("touchStart",[finger(1,210),finger(2,100)]);
  await touch("touchMove",[finger(1,235),finger(2,80)]);
  await touch("touchEnd",[finger(1,235)]);
  await touch("touchMove",[finger(1,115)]);
  await touch("touchEnd",[]);
  assert.deepEqual(await calls(),expected);

  // A fast release on the old touch target after a stream or pane change must do nothing.
  await page.evaluate(() => {
    const el = document.querySelector(".xterm-screen");
    window.dragEvent = (type,x,ms,y = 170) => {
      const finger = new Touch({identifier:7,target:el,clientX:x,clientY:y});
      const event = new TouchEvent(type,{bubbles:true,cancelable:true,touches:type === "touchend" ? [] : [finger],changedTouches:[finger]});
      Object.defineProperty(event,"timeStamp",{value:ms});
      el.dispatchEvent(event);
    };
    // At exactly 60 points and 300 pt/s both inclusive minima pass;
    // exactly twice the vertical travel fails the strict dominance rule.
    dragEvent("touchstart",180,0); dragEvent("touchend",120,200);
    dragEvent("touchstart",180,240); dragEvent("touchend",120,280,200);
    dragEvent("touchstart",180,400); dragEvent("touchmove",150,430);
    dragEvent("touchend",120,700); // final segment too slow
    dragEvent("touchstart",260,100); dragEvent("touchmove",180,130);
    reconnect(); dragEvent("touchend",140,150);
    dragEvent("touchstart",260,200); dragEvent("touchmove",180,230);
    publish(["second"]); dragEvent("touchend",140,250);
  });
  expected.push(delta("first",1));
  assert.deepEqual(await calls(),expected);
  // The first session left the list, so its terminal screen closed.
  await page.getByRole("button",{name:"second: working"}).tap();
  await page.evaluate(() => { window.refuse = true; });
  await points([[260,200,0],[160,200,40]]);
  expected.push(["attach","second"],delta("second",1));
  assert.deepEqual(await calls(),expected);
  assert.ok(await page.locator("#notice").isHidden());
  await page.goBack();
  await page.getByRole("button",{name:"second: working"}).waitFor();
  await page.goForward();
  await page.locator("#placeholder").waitFor();
  assert.equal(await page.locator("#heading").textContent(),"second");
  assert.deepEqual(await calls(),expected,"history traversal never reattaches or sends keys");
  if (process.env.WINDOW_SWIPE_DIR) await writeFile(`${process.env.WINDOW_SWIPE_DIR}/dispatch.json`, JSON.stringify(await calls(),null,2));
});
