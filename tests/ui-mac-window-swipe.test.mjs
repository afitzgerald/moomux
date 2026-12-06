import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {appUrl, launchBrowser} from "./ui-browser.mjs";

let gestureSteps;
async function loadGestureSteps() {
  const dir = await mkdtemp(join(tmpdir(), "d29-"));
  const binary = join(dir, "gesture");
  try {
    execFileSync("swiftc", ["-I","native/ghostty/Sources/CWindowSwipe/include","native/ghostty/Sources/MoomuxGhostty/WindowSwipe.swift",
      "tests/mac_window_swipe.swift", "-o", binary], {timeout:120000});
    return JSON.parse(execFileSync(binary, {encoding:"utf8"}));
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
}

for (const renderer of ["native","web"]) test(`Mac ${renderer} gesture bridge switches the private tmux window; external detach requires Attach`, {
  skip: process.platform !== "darwin", timeout: 120000,
}, async t => {
  const steps = await (gestureSteps ??= loadGestureSteps());
  const dir = await mkdtemp(join(tmpdir(), "d29-"));
  const socket = join(dir, "s");
  const env = {...process.env, TERM:"xterm-256color"};
  delete env.TMUX;
  delete env.TMUX_PANE;
  const tmux = (...args) => execFileSync("tmux", ["-S",socket,...args], {env, encoding:"utf8"}).trim();
  // The server exits when the last fixture session is removed. Verify its
  // identity before teardown; every command names the private socket.
  tmux("-f","/dev/null","new-session","-d","-s","trial","exec cat");
  const pid = tmux("display-message","-p","#{pid}");
  // A live attach child keeps this file's process, and so the whole suite, from exiting.
  const children = [];
  t.after(async () => {
    for (const child of children) child.kill("SIGKILL");
    let live;
    try { live = tmux("display-message","-p","#{pid}"); } catch { /* The server already exited. */ }
    if (live === pid) tmux("kill-server");
    await rm(dir, {recursive:true, force:true});
  });
  const windowId = () => tmux("display-message","-p","-t","=trial:","#{window_id}");
  const first = windowId();
  const second = tmux("new-window","-dP","-F","#{window_id}","-t","=trial:","exec cat");
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"Macintosh"});
  page.setDefaultTimeout(6000);
  const attaches = [], windows = [];
  await page.exposeFunction("privateAttach", request => {
    assert.equal(request.id, "session-a");
    assert.equal(request.host, "");
    attaches.push(request.instance);
    const child = spawn("python3", ["-c","import pty,sys; pty.spawn(sys.argv[1:])",
      "tmux","-S",socket,"attach-session","-t","=trial"], {env});
    children.push(child);
    child.stdout.resume();
    return new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
  });
  await page.exposeFunction("privateSelect", args => {
    assert.equal(args.host,"");
    assert.equal(args.action.args.id,"session-a");
    const {delta} = args.action.args;
    assert.ok([1,-1].includes(delta));
    tmux(delta === 1 ? "next-window" : "previous-window","-t","=trial:");
    windows.push(windowId());
  });
  await page.addInitScript(renderer => {
    window.moomuxDesktop = window.moomuxLocalSocket = true;
    localStorage.setItem("host","");
    localStorage.setItem("macTerminalRenderer", renderer);
    window.nativeInput = (instance, data) => dispatchEvent(new CustomEvent("ghostty-input", {detail:{instance,data}}));
    window.webkit = {messageHandlers:{moomuxXtermSwipe:{postMessage(msg) { window.region = msg; }}, moomuxGhostty:{postMessage(msg) {
      if (msg.op === "open") {
        window.currentInstance = msg.instance;
        queueMicrotask(() => nativeInput(msg.instance,{cols:80,rows:24}));
      }
    }}}};
    window.__TAURI__ = {core:{Channel:class {}, async invoke(method,args) {
      if (method === "watch") {
        window.tick = () => args.snapshots.onmessage({sessions:[{id:"session-a",name:"Trial",project:"Test"}],
          views:{"session-a":{state:"working"}}});
        tick();
        return new Promise(() => {});
      }
      if (method === "attach") {
        if (!args.request.native) args.bytes.onmessage(new TextEncoder().encode(
          Array.from({length:120}, (_,i) => `Test scrollback line ${i}\r\n`).join("")));
        return privateAttach(args.request);
      }
      if (args?.action?.method === "SelectWindow") return privateSelect(args);
    }}};
  }, renderer);
  await page.goto(appUrl);
  const row = page.locator('.row[data-session-id="session-a"]');
  await row.click();
  const clients = () => tmux("list-clients","-F","#{client_name}");
  async function waitFor(predicate) {
    const end = Date.now() + 5000;
    while (!predicate()) {
      assert.ok(Date.now() < end, "private tmux timed out");
      await new Promise(done => setTimeout(done, 20));
    }
  }
  await waitFor(clients);
  const original = attaches[0];
  const screen = page.locator(".xterm-screen");
  async function webTarget() {
    await screen.hover();
    await page.waitForFunction(() => window.region?.rect);
    return page.evaluate(() => {
      const {instance, revision, rect} = region;
      return {instance,revision,x:rect.x + rect.width/2,y:rect.y + rect.height/2};
    });
  }
  const target = renderer === "web" ? await webTarget() : {instance:original};
  const gesture = (target,delta) => page.evaluate(({target,delta,renderer}) => {
    if (renderer === "native") nativeInput(target.instance,{windowDelta:delta});
    else dispatchEvent(new CustomEvent("moomux-xterm-swipe",{detail:{...target,delta}}));
  }, {target,delta,renderer});
  if (renderer === "web") {
    const before = await screen.innerText();
    await page.mouse.wheel(0,-150);
    await page.waitForFunction(text => document.querySelector(".xterm-screen").innerText !== text,before);
    await page.mouse.wheel(180,0); // Plain DOM horizontal wheel carries no native finger phases.
    assert.deepEqual(windows,[]);
    const {x,y} = await screen.boundingBox();
    await page.mouse.move(x+4,y+8);
    await page.mouse.down();
    await page.mouse.move(x+90,y+8,{steps:6});
    await page.mouse.up();
    await page.waitForFunction(() => !region.rect);
    await gesture(target,1); // A queued callback cannot act through a selection.
    await page.mouse.click(x+4,y+8);
    Object.assign(target,await webTarget());
  }
  for (const [index, delta] of steps.entries()) {
    await gesture(target,delta);
    await waitFor(() => windows.length === index + 1);
  }
  assert.deepEqual(windows,[second,first]);
  tmux("detach-client","-t",clients());
  await page.locator("#attach").waitFor({state:"visible"});
  await page.evaluate(() => tick());
  await row.click();
  assert.equal(clients(),"");
  assert.deepEqual(attaches,[original]);
  await page.locator("#attach").click();
  await waitFor(clients);
  assert.equal(attaches.length,2);
  assert.notEqual(attaches[1],original);
  await gesture(target,1);
  await gesture(renderer === "web" ? await webTarget() : {instance:attaches[1]},1);
  await waitFor(() => windows.length >= 3);
  assert.deepEqual(windows,[second,first,second]);
  tmux("detach-client","-t",clients());
  await page.locator("#attach").waitFor({state:"visible"});
});
