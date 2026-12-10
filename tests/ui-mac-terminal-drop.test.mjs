import assert from "node:assert/strict";
import {mkdtemp, writeFile, unlink, rmdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {appUrl, launchBrowser, dismissRefusal, chromiumOnly} from "./ui-browser.mjs";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64");

async function fixture(t, host, {agent, promised = false} = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh"});
  await page.addInitScript(({host,agent,promised}) => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    localStorage.setItem("host", host);
    window.inputs = []; window.saves = []; window.markers = [];
    window.webkit = {messageHandlers:{moomuxDropPaths:{async postMessage(message) {
      markers.push(message);
      if (message.op === "stamp") return 17;
      return promised ? null : message.names.map(n => `/synthetic workspace/${n}`);
    }}}};
    window.__TAURI__ = {core:{Channel:class {}, async invoke(method,args) {
      if (method === "watch") {
        args.snapshots.onmessage({sessions:["a","b"].map(id => ({id,name:id,agent,project:"Demo"})),
          views:{a:{state:"working"},b:{state:"working"}}});
        return new Promise(() => {});
      }
      if (method === "attach") {
        args.bytes.onmessage(new TextEncoder().encode("\x1b[?2004hReady\r\n"));
        return new Promise(() => {});
      }
      if (method === "keys") inputs.push(args);
      if (args?.action?.method === "SaveFile") {
        const {name,data} = args.action.args;
        saves.push({name,data,host:args.host});
        if (name === "delay") await new Promise(resolve => window.finish = resolve);
        return {path:name === "bad" ? "/bad\rpath" : `/remote/${name}`};
      }
    }}};
  },{host,agent,promised});
  await page.goto(appUrl);
  const row = id => page.locator(`.row[data-session-id="${id}"]`);
  await row("a").click();
  await page.locator(".xterm-rows").getByText("Ready",{exact:true}).waitFor();
  return {page,row};
}

// A local drop reads Finder paths only for a trusted drop of real files. CDP Input.dispatchDragEvent
// makes one; Playwright has no way to drag OS files into WebKit (a drag started in the page carries
// no files there), and a page-made DragEvent is untrusted, so it takes the refusal path tested below.
const trustedDrop = chromiumOnly("a trusted drop of OS files needs CDP Input.dispatchDragEvent");

async function dropFiles(t, page, names, contents) {
  const dir = await mkdtemp(join(tmpdir(),"moomux-drop-"));
  const files = names.map(n => join(dir,n));
  await Promise.all(files.map(f => writeFile(f,contents)));
  t.after(async () => { await Promise.all(files.map(f => unlink(f))); await rmdir(dir); });
  const cdp = await page.context().newCDPSession(page);
  const rect = await page.locator(".terminal-surface").boundingBox();
  for (const type of ["dragEnter","dragOver","drop"]) {
    await cdp.send("Input.dispatchDragEvent",{type,x:rect.x+40,y:rect.y+30,
      data:{items:[],files,dragOperationsMask:1}});
  }
}

test("local terminal drop resolves only matching files and pastes one shell-quoted argument list", {skip:trustedDrop}, async t => {
  const {page} = await fixture(t,"");
  const names = ["one file.txt", "it's $(literal);.txt"];
  await dropFiles(t, page, names, "synthetic");
  await page.waitForFunction(() => inputs.length === 1);
  assert.deepEqual(await page.evaluate(() => markers.at(-1)),{op:"paths",stamp:17,names});
  assert.deepEqual(await page.evaluate(() => saves),[]);
  assert.equal(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(inputs[0].data))),
    "\x1b[200~'/synthetic workspace/one file.txt' '/synthetic workspace/it'\\''s $(literal);.txt'\x1b[201~");
});

test("OpenCode receives an exact, shell-safe single PNG path that its paste parser can read", {skip:trustedDrop}, async t => {
  const {page} = await fixture(t,"",{agent:"opencode"});
  const names = ["it's $(literal);.png"];
  await dropFiles(t, page, names, png);
  await page.waitForFunction(() => inputs.length === 1);
  assert.deepEqual(await page.evaluate(() => saves),[]);
  assert.equal(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(inputs[0].data))),
    "\x1b[200~/synthetic\\ workspace/it\\'s\\ \\$\\(literal\\)\\;.png\x1b[201~");
});

test("a screenshot without a local path saves the exact PNG and keeps xterm focused", {skip:trustedDrop}, async t => {
  const {page} = await fixture(t,"",{agent:"opencode",promised:true});
  const name = "Screen Shot 1.png";
  await page.locator("#manage").focus();
  await dropFiles(t, page, [name], png);
  await page.waitForFunction(() => inputs.length === 1);
  assert.deepEqual(await page.evaluate(() => saves),[{name,data:png.toString("base64"),host:""}]);
  assert.equal(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(inputs[0].data))),
    "\x1b[200~'/remote/Screen Shot 1.png' \x1b[201~");
  assert.ok(await page.locator(".xterm-helper-textarea").evaluate(el => document.activeElement === el));
  await page.keyboard.press("x");
  await page.waitForFunction(() => inputs.length === 2);
  assert.deepEqual(await page.evaluate(() => inputs[1].data),[120]);
});

test("an untrusted local drop never asks the bridge for Finder paths", async t => {
  const {page} = await fixture(t,"");
  await page.locator(".terminal-surface:not([inert])").evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["fixture"],"one.txt"));
    for (const type of ["dragenter","dragover","drop"]) el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
  });
  await dismissRefusal(page, "Finder paths are unavailable for this drop");
  assert.deepEqual(await page.evaluate(() => ({markers,saves,inputs})),{markers:[],saves:[],inputs:[]});
});

test("remote terminal drop uploads in order, rejects controls, and discards a late path after a switch away and back", async t => {
  const {page,row} = await fixture(t,"remote.invalid");
  const drop = names => page.locator(".terminal-surface:not([inert])").evaluate((el,names) => {
    const dataTransfer = new DataTransfer();
    for (const name of names) dataTransfer.items.add(new File(["fixture"],name));
    el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer}));
  },names);
  await drop(["ok","bad","two words","delay","never"]);
  await page.waitForFunction(() => !!window.finish);
  await row("b").click();
  await row("a").click();
  await page.evaluate(async () => { finish(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
  await dismissRefusal(page, /bad/);
  const trace = await page.evaluate(() => ({saves,markers,inputs}));
  assert.deepEqual(trace.saves, ["ok","bad","two words","delay"].map(name => ({name,data:"Zml4dHVyZQ==",host:"remote.invalid"})));
  assert.equal(trace.markers.length,0);
  assert.equal(Buffer.from(trace.inputs.flatMap(i => i.data)).toString(),"\x1b[200~/remote/ok \x1b[201~\x1b[200~'/remote/two words' \x1b[201~");
  assert.equal(new Set(trace.inputs.map(i => i.instance)).size,1);
});

test("a slow terminal upload shows in the toolbar until the core replies", async t => {
  const {page} = await fixture(t,"remote.invalid");
  await page.locator(".terminal-surface:not([inert])").evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["fixture"],"delay"));
    el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer}));
  });
  await page.waitForFunction(() => !!window.finish);
  const busy = page.locator("#mac-busy");
  await busy.getByText("Uploading delay",{exact:true}).waitFor();
  await page.evaluate(() => finish());
  await busy.waitFor({state:"hidden"});
});
