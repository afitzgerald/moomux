import assert from "node:assert/strict";
import test from "node:test";
import { planUiShards, selectUiShard, uiTestFiles } from "./ui-shards.mjs";

test("UI shards are deterministic and cover current and future files once", () => {
  const files = [...uiTestFiles("browser"), "tests/ui-future-test.test.mjs"].sort();
  const shards = planUiShards(files, 3);
  assert.deepEqual(shards.flat().sort(), files);
  assert.deepEqual(planUiShards([...files].reverse(), 3), shards);
  for (const [index, shard] of shards.entries()) {
    assert.deepEqual(selectUiShard(files, `${index + 1}/3`), shard);
  }
});

test("the longest UI files are distributed across the jobs", () => {
  const heavy = ["ui-chat-access", "ui-file-navigation", "ui-create"].map(name => `tests/${name}.test.mjs`);
  const shards = planUiShards([...heavy, "tests/ui-future-test.test.mjs"], 3);
  assert.deepEqual(shards.map(shard => shard.filter(file => heavy.includes(file)).length), [1, 1, 1]);
});

test("Chat browser tests run in each CI shard", () => {
  const shards = planUiShards(uiTestFiles("browser"), 3);
  for (const files of shards) {
    assert.ok(files.some(file => /^tests\/ui-chat-.+\.test\.mjs$/.test(file)), "one job has no Chat coverage");
  }
});

test("the Linux and macOS UI suites cover every test file once", () => {
  const browserFiles = uiTestFiles("browser");
  const macosFiles = uiTestFiles("macos");
  assert.deepEqual([...browserFiles, ...macosFiles].sort(), uiTestFiles());
  assert.ok(macosFiles.includes("tests/ui-mac-window-swipe.test.mjs"));
  assert.ok(browserFiles.includes("tests/ui-apple-usage.test.mjs"));
  assert.throws(() => uiTestFiles("unknown"), /Invalid UI suite/);
  assert.throws(() => selectUiShard(uiTestFiles(), "4/3"), /Invalid UI shard/);
});
