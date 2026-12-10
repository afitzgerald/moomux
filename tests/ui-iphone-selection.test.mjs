import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents, touchscreen } from "./ui-browser.mjs";

for (const [platform, userAgent] of phoneUserAgents) {
  test(`${platform} selects terminal cells by touch and copies without tmux mouse input`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile:true, hasTouch:true, viewport:{width:393,height:852} });
    await page.addInitScript(android => {
      localStorage.setItem("host","fixture.invalid");
      window.input = []; window.copied = []; window.links = [];
      if (android) {
        // Android copies and opens links through MainActivity's bridges, not navigator.clipboard or a Tauri command.
        window.moomuxAndroidClipboard = { postMessage: text => copied.push(text) };
        window.moomuxAndroidTerminalPreview = { postMessage(data) {
          const { id, ...destination } = JSON.parse(data);
          // The same bridge sweeps ended sessions' browser data; only links count here.
          if (!destination.sweep) links.push(destination);
          queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
        } };
      } else Object.defineProperty(navigator,"clipboard",{value:{writeText:async text => copied.push(text)}});
      window.__TAURI__ = {core:{Channel:class {}, async invoke(cmd,args) {
        if (cmd === "watch") args.snapshots.onmessage({sessions:[{id:"one",name:"Selection",project:"Demo"}],views:{one:{state:"working"}}});
        if (cmd === "attach") {
          window.output = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
          output("\x1b[?1003h\x1b[?1006hbuild: 界面 ready\r\nreview changed files\r\nhttps://fixture.invalid/task\r\n");
          return new Promise(() => {});
        }
        if (cmd === "keys" || args?.action?.method === "SelectWindow") input.push(args);
        if (cmd === "phone_terminal_link") links.push(args.destination);
      }}};
    }, platform === "Android");
    await page.goto(appUrl);
    await page.getByRole("button",{name:"Selection: working"}).tap();
    const row = page.locator(".xterm-rows > div").filter({hasText:"build:"});
    await row.waitFor();
    const box = await row.boundingBox();
    const cell = await row.locator("span").first().evaluate(el => {
      // WebKit rounds a one-glyph range out to whole pixels; average the six ASCII cells "build:" / "left p".
      const r = document.createRange(); r.setStart(el.firstChild,0); r.setEnd(el.firstChild,6);
      return r.getBoundingClientRect().width / 6;
    });
    // Time is the test's, not the runner's: the app measures taps with event.timeStamp (set
    // here per CDP event) and the page clock (paused; only runFor moves it), so a slow runner
    // cannot stretch a double tap past the 300 ms window.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const touchscreenInput = await touchscreen(page);
    let now = Date.now() / 1000;
    const touch = (type,points,at = now) => touchscreenInput.send(type,points,at);
    const tap = async (x,y) => {
      now += 0.1;
      await touch("touchStart",[{x,y}]); await touch("touchEnd",[],now + 0.02);
    };
    const tapWord = () => tap(box.x + cell * 8, box.y + box.height/2);
    await tapWord(); await tapWord();
    const copy = page.getByRole("button",{name:"Copy",exact:true});
    const highlight = page.locator(".xterm-selection div");
    assert.ok(await copy.isVisible());
    await page.clock.runFor(50); // xterm paints the selection on the next animation frame
    await highlight.first().waitFor();
    await copy.tap();
    assert.deepEqual(await page.evaluate(() => copied),["界面"]);
    assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => el === document.activeElement));
    const noInput = async stage => assert.deepEqual(await page.evaluate(() => input),[],stage);
    await noInput("double tap");
    await tapWord(); await tapWord(); await tapWord();
    await copy.tap();
    assert.equal(await page.evaluate(() => copied.at(-1)),"build: 界面 ready");
    await noInput("triple tap");

    const pos = {x:box.x+cell*8,y:box.y+box.height/2};
    await touch("touchStart",[pos]);
    await page.clock.runFor(500);
    await copy.waitFor();
    await touch("touchEnd",[]);
    await noInput("long press");
    const grip = await page.locator(".selection-grip[data-side=end]").boundingBox();
    const x = grip.x + grip.width/2, y = grip.y+6;
    await touch("touchStart",[{x,y}]);
    await touch("touchMove",[{x:x+cell*6,y}]);
    await touch("touchEnd",[]);
    if (process.env.IPHONE_SELECTION_DIR) await page.screenshot({path:`${process.env.IPHONE_SELECTION_DIR}/selection.png`});
    await copy.tap();
    assert.equal(await page.evaluate(() => copied.at(-1)),"界面 ready");

    const link = page.locator(".xterm-rows > div").filter({hasText:"https://"});
    const linkBox = await link.boundingBox();
    const tapLink = () => tap(linkBox.x+cell*10,linkBox.y+linkBox.height/2);
    await tapLink(); await tapLink();
    await copy.waitFor();
    await page.clock.runFor(320);
    assert.deepEqual(await page.evaluate(() => links),[]);
    await page.getByRole("button",{name:"Done",exact:true}).tap();
    await tapLink();
    await page.clock.runFor(320);
    await page.waitForFunction(() => links.length === 1);
    const url = "https://fixture.invalid/task";
    assert.deepEqual(await page.evaluate(() => links),[platform === "Android" ? {url} : {web:{url}}]);
    // Movement and cancellation never turn a pending hold into a selection.
    await touch("touchStart",[pos]);
    // Sideways: a vertical drag now scrolls the terminal (tmux wheel input).
    await touch("touchMove",[{x:pos.x+60,y:pos.y}]);
    await touch("touchCancel",[]);
    await page.clock.runFor(520);
    assert.ok(await copy.isHidden());
    // Leading-edge drag stays unclaimed by selection, including a slow start.
    await touch("touchStart",[{x:20,y:pos.y}]);
    await page.clock.runFor(520);
    assert.ok(await copy.isHidden());
    await touch("touchMove",[{x:140,y:pos.y}]);
    await touch("touchEnd",[]);
    await page.evaluate(() => output("\x1b[?1003l\x1b[?1006l"));
    await tapWord(); await tapWord();
    await copy.tap();
    assert.equal(await page.evaluate(() => copied.at(-1)),"界面");
    assert.equal(await page.evaluate(() => copied.length),4);
    assert.deepEqual(await page.evaluate(() => input),[]);
  });

  test(`${platform} tap clicks the tmux pane under the finger once the double-tap window passes`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, isMobile:true, hasTouch:true, viewport:{width:393,height:852} });
    await page.addInitScript(() => {
      localStorage.setItem("host","fixture.invalid");
      window.input = [];
      window.__TAURI__ = {core:{Channel:class {}, async invoke(cmd,args) {
        if (cmd === "watch") args.snapshots.onmessage({sessions:[{id:"one",name:"Panes",project:"Demo"}],views:{one:{state:"working"}}});
        if (cmd === "attach") {
          // What tmux `mouse on` sends a TERM=xterm-256color client.
          args.bytes.onmessage(new TextEncoder().encode("\x1b[?1000h\x1b[?1002h\x1b[?1006hleft pane | right pane\r\n").buffer);
          return new Promise(() => {});
        }
        if (cmd === "keys") input.push(new TextDecoder().decode(new Uint8Array(args.data)));
      }}};
    });
    await page.goto(appUrl);
    await page.getByRole("button",{name:"Panes: working"}).tap();
    const row = page.locator(".xterm-rows > div").filter({hasText:"left pane"});
    await row.waitFor();
    const box = await row.boundingBox();
    const cell = await row.locator("span").first().evaluate(el => {
      // WebKit rounds a one-glyph range out to whole pixels; average the six ASCII cells "build:" / "left p".
      const r = document.createRange(); r.setStart(el.firstChild,0); r.setEnd(el.firstChild,6);
      return r.getBoundingClientRect().width / 6;
    });
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const touchscreenInput = await touchscreen(page);
    let now = Date.now() / 1000;
    const tap = async (x,y) => {
      now += 0.1;
      await touchscreenInput.send("touchStart",[{x,y}],now);
      await touchscreenInput.send("touchEnd",[],now + 0.02);
    };
    // Column 15 ("right pane"), row 1, both 1-based in SGR.
    await tap(box.x + cell * 14.5, box.y + box.height/2);
    await page.clock.runFor(320);
    await page.waitForFunction(() => input.length === 2, null, { timeout: 2000 });
    assert.deepEqual(await page.evaluate(() => input), ["\x1b[<0;15;1M", "\x1b[<0;15;1m"]);
    // A double tap selects a word instead and never clicks.
    await page.evaluate(() => { input.length = 0; });
    await tap(box.x + cell * 2.5, box.y + box.height/2);
    await tap(box.x + cell * 2.5, box.y + box.height/2);
    await page.getByRole("button",{name:"Copy",exact:true}).waitFor();
    await page.clock.runFor(400);
    assert.deepEqual(await page.evaluate(() => input), []);
  });
}
