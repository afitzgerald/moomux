import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { patchLines } from "@afitzgerald/hunkwork-web";
import { currentPaths, unifiedFiles } from "../ui/changed-files.js";

test("whitespace filtering pairs by position, preserves gutters and keeps unmatched edits", () => {
  const lines = [" ctx", "-\tfoo\u200bbar", "-x + 1", "+foo\u00a0bar", "+x + 2", "+  ", " ctx",
    "-old", "\\ No newline at end of file", "+ old", "-x", "-y", "+y", "-\ufeffz", "+z"];
  const filtered = lines => patchLines(["@@ -1 +1 @@", ...lines].join("\n"), true);
  assert.deepEqual(filtered(lines).slice(1).map(row => row.id - 1),
    [0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.deepEqual(filtered([lines[0], lines[1], lines[3], lines[6]]), []);
});

test("selects current worktree paths, never deleted files or headers inside hunks", () => {
  const patch = `diff --git a/old.txt b/new.txt
similarity index 100%
rename from old.txt
rename to new.txt
diff --git a/removed.txt b/removed.txt
deleted file mode 100644
--- a/removed.txt
+++ /dev/null
@@ -1 +0,0 @@
-removed
diff --git a/code b/code
--- a/code
+++ b/code
@@ -1 +1 @@
--- a/decoy
+++ b/decoy`;
  assert.deepEqual(currentPaths(patch), ["new.txt", "code"]);
});

test("unified hunks consume the declared ranges, reset gutters and preserve header-like content", () => {
  const files = unifiedFiles(`--- a/one
+++ b/one
@@ -7,2 +10,2 @@ function name
 context
--- old
+++ new
\\ No newline at end of file
@@ -20,0 +24 @@
+after
--- a/two
+++ /dev/null
@@ -1 +0,0 @@
-gone
`);
  assert.deepEqual(files.map(f => [f.path, f.currentPath, f.added, f.removed]),
    [["one", "one", 2, 1], ["two", "", 0, 1]]);
  assert.deepEqual(files[0].hunks.flatMap(h => h.rows.map(r => [r.old, r.next, r.text])), [
    [7, 10, "context"], [8, null, "-- old"], [null, 11, "++ new"],
    [null, null, " No newline at end of file"], [null, 24, "after"],
  ]);
});

test("mixed binary, combined, incomplete and overflowing hunks fall back in full", () => {
  const header = "--- a/a\n+++ b/a\n";
  for (const hunk of ["@@@ -1 -2 +2 @@@\n-a", "@@ -1,2 +1 @@\n-a\n+b",
    "@@ -1 +1 @@\n-a\n+b\n+extra", "@@ -1 +1 @@\n-a\n+b\ndiff --git a/x b/x\nBinary files differ",
    "@@ -9007199254740992 +1 @@\n-a\n+b"]) {
    assert.equal(unifiedFiles(header + hunk), null);
  }
});

test("truncated whole-file patches preserve Git metadata and reject incomplete or conflicting sections", () => {
  const patch = readFileSync(new URL("./fixtures/hunkwork-multi-file.diff", import.meta.url), "utf8");
  const files = unifiedFiles(patch, { truncated: true });
  assert.equal(files.length, 12);
  assert.equal(files.map(file => file.patch).join(""), patch);
  assert.equal(files.find(file => file.path === "blob.bin").binary, true);
  assert.equal(files.find(file => file.path === "doomed.rb").currentPath, "");
  assert.equal(files.find(file => file.path === "empty.txt").status, "added");
  assert.equal(files.find(file => file.path === "copy.swift").status, "copied");
  assert.equal(files.find(file => file.path === "dir/moved.txt").previousPath, "moved.txt");
  assert.equal(files.find(file => file.path === "run.sh").hunks.length, 0);
  for (const invalid of [
    patch.slice(0, -1),
    patch.replace("+++ b/added.go", "+++ b/other.go"),
    patch.replace("Binary files /dev/null and b/blob.bin differ", "Binary files /dev/null and b/other.bin differ"),
    patch.replace("similarity index 100%", "similarity index 99%"),
    patch.replace("e69de29", "5786b13"),
    patch.replace("+brand\n+new\n", "+brand\n"),
    patch + files[0].patch,
  ]) assert.equal(unifiedFiles(invalid, { truncated: true }), null);
});

test("decodes Git-quoted filenames and ignores paths outside the worktree", () => {
  const patch = String.raw`diff --git "a/caf\303\251.txt" "b/caf\303\251.txt"
--- "a/caf\303\251.txt"
+++ "b/caf\303\251.txt"
diff --git a/../other b/../other
diff --git a//absolute b//absolute`;
  assert.deepEqual(currentPaths(patch), ["café.txt"]);
});
