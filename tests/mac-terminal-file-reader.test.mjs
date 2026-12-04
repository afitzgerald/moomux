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
