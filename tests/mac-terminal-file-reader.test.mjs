globalThis.window = globalThis;
import assert from "node:assert/strict";
import test from "node:test";
import { macTerminalFileReader } from "../ui/mac-terminal-links.js";

test("unknown binary, truncated and invalid payloads never reach a file handler", async () => {
  const replies = [
    { path: "/not-an-image.png", data: btoa("\0ELF") },
    { path: "/broken", data: btoa("\xff") },
    { path: "/partial", data: btoa("prefix"), truncated: true },
    { path: "/invalid", data: "*not-base64*" },
  ];
  const notices = [], called = [];
  const open = macTerminalFileReader({
    capture: () => () => true, read: () => replies.shift(),
    openCopy: () => called.push("open"), preview: () => called.push("preview"),
    notice: msg => notices.push(msg),
  });
  while (replies.length) await open("from-terminal");
  assert.equal(notices.length, 4);
  assert.deepEqual(called, []);
});

test("supported binaries open directly; superseded reads cannot open an external app", async () => {
  const png = { path: "/fixture/safe.png", data: btoa("\x89PNG\r\n\x1a\nfixture") };
  let release;
  const opened = [];
  const read = macTerminalFileReader({
    capture: () => () => true,
    read: path => path === "slow" ? new Promise(resolve => { release = resolve; }) : png,
    openCopy: (...args) => opened.push(args), preview: assert.fail, notice: assert.fail,
  });
  const slow = read("slow");
  await read("second");
  release(png);
  await slow;
  assert.deepEqual(opened, [["safe.png", png.data]]);
});

test("a text preview carries a callback that opens the file in the default app", async () => {
  const csv = { path: "/work/rows.csv", data: btoa("a,b\n1,2\n") };
  const opened = [];
  let offered;
  await macTerminalFileReader({
    capture: () => () => true, read: () => csv,
    openCopy: (...args) => opened.push(args),
    preview: (path, name, text, open) => {
      assert.deepEqual([path, name, text], ["rows.csv", "rows.csv", "a,b\n1,2\n"]);
      offered = open;
    }, notice: assert.fail,
  })("rows.csv");
  assert.deepEqual(opened, []);
  offered();
  assert.deepEqual(opened, [["rows.csv", csv.data, true]]);
});

test("android text preview hands its copy to the native opener as text", async () => {
  const sent = [];
  window.moomuxAndroidTerminalPreview = { postMessage(m) { sent.push(JSON.parse(m)); this.onmessage({ data: JSON.stringify({ id: sent.at(-1).id }) }); } };
  const { installAndroidTerminalPreview } = await import("../ui/android-terminal-preview.js");
  let open;
  await installAndroidTerminalPreview()({ file: { name: "rows.csv", data: btoa("a,b\n") } }, (_n, _t, o) => { open = o; });
  await open();
  assert.deepEqual(sent.map(({ id, ...rest }) => rest), [{ name: "rows.csv", data: btoa("a,b\n"), text: true }]);
});
