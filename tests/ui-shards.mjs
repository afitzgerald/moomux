import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";

export const uiWorkers = 4;
const durations = JSON.parse(readFileSync(new URL("./ui-shard-seconds.json", import.meta.url), "utf8"));
const defaultSeconds = 10.6; // Median measured file; new tests are included immediately.
const macNativeFiles = new Set([
  "tests/ui-mac-inspector-links.test.mjs",
  "tests/ui-mac-waiting-menu.test.mjs",
  "tests/ui-mac-window-swipe.test.mjs",
  "tests/ui-reduce-transparency.test.mjs",
]);

export function uiTestFiles(suite = "all") {
  const files = readdirSync("tests")
    .filter(name => !name.startsWith(".") && name.endsWith(".test.mjs"))
    .map(name => `tests/${name}`).sort();
  switch (suite) {
    case "all": return files;
    case "browser": return files.filter(file => !macNativeFiles.has(file));
    case "mac-native": return [...macNativeFiles];
    default: throw new Error(`Invalid UI suite ${JSON.stringify(suite)}`);
  }
}

export function planUiShards(files, count) {
  const ranked = files.map(file => ({
    file, tenths: Math.round(10 * (durations[posix.basename(file)] ?? defaultSeconds)),
  })).sort((a, b) => b.tenths - a.tenths || (a.file < b.file ? -1 : 1));
  const shards = Array.from({ length: count }, () => []);
  // Balance the load on each worker and interleave workers across jobs so the
  // heaviest files do not all land on the runners sharing one Chrome.
  // Node still runs the selected files in its normal path order.
  const workers = Array.from({ length: count * uiWorkers }, () => 0);
  for (const { file, tenths } of ranked) {
    const worker = workers.indexOf(Math.min(...workers));
    workers[worker] += tenths;
    shards[worker % count].push(file);
  }
  return shards.map(files => files.sort());
}

export function selectUiShard(files, shard) {
  const [index, count] = shard.split("/").map(Number);
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(shard) || index > count || count > files.length) {
    throw new Error(`Invalid UI shard "${shard}" for ${files.length} test files`);
  }
  return planUiShards(files, count)[index - 1];
}
