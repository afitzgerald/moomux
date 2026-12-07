import assert from "node:assert/strict";
import test from "node:test";
import { needsTmux, planUiShards, selectUiShard, uiTestFiles } from "./ui-shards.mjs";

test("UI shards are deterministic and cover current and future files once", () => {
  const files = [...uiTestFiles(), "tests/ui-future-test.test.mjs"].sort();
  const shards = planUiShards(files, 3);
  assert.deepEqual(shards.flat().sort(), files);
  assert.deepEqual(planUiShards([...files].reverse(), 3), shards);
  for (const [index, shard] of shards.entries()) {
    assert.deepEqual(selectUiShard(files, `${index + 1}/3`), shard);
  }
});

test("the longest UI files are distributed across the jobs", () => {
  const heavy = ["ui-chat", "ui-file-navigation", "ui-create"].map(name => `tests/${name}.test.mjs`);
  const shards = planUiShards([...heavy, "tests/ui-future-test.test.mjs"], 3);
  assert.deepEqual(shards.map(shard => shard.filter(file => heavy.includes(file)).length), [1, 1, 1]);
});

test("only the shard running the private tmux test needs the tmux dependency", () => {
  const shards = planUiShards(uiTestFiles(), 3).filter(needsTmux);
  assert.equal(shards.length, 1);
  assert.ok(shards[0].includes("tests/ui-mac-window-swipe.test.mjs"));
  assert.throws(() => selectUiShard(uiTestFiles(), "4/3"), /Invalid UI shard/);
});
