import assert from "node:assert/strict";
import test from "node:test";
import { unpushedPatch } from "../ui/unpushed-changes.js";

const [head, older, fork, upstream, tree] = ["a", "b", "c", "d", "e"].map(c => c.repeat(40));
const page = {
  head, unpushed_base: { kind: "upstream", hashes: upstream },
  commits: [{ hash: head, parents: [older] }, { hash: older, parents: [fork] }],
};
const read = (page, changes, call, current = () => true) =>
  unpushedPatch(page, { id: "7", readChanges: (_, request) => changes(request), call, current });
const range = (base_commit, revision) => ({ ok: true, base_commit, revision });

test("an advancing upstream contributes no edits to the combined diff", async () => {
  for (const unpushed_base of [page.unpushed_base, { kind: "remotes", hashes: [upstream] }]) {
    const result = await read({ ...page, unpushed_base }, request => {
      assert.deepEqual(request, { kind: "range", from: fork, to: head });
      return range(fork, head);
    });
    assert.equal(result.count, 2);
  }
});

test("a merged upstream is the base even when it is the second parent", async () => {
  const merge = { ...page, commits: [{ hash: head, parents: [older, upstream] }, page.commits[1]] };
  await read(merge, request => {
    assert.deepEqual(request, { kind: "range", from: upstream, to: head });
    return range(upstream, head);
  });
});

test("a core without range combines repeated paths and drops reverted edits", async () => {
  const file = path => ({ path, status: "modified", patch: "@@ -1 +1 @@\n-old\n+intermediate" });
  const result = await read(page, ({ kind, hash }) => {
    if (kind === "range") throw Error("Unknown changes request.");
    assert.equal(kind, "commit");
    return { ...range(hash === head ? older : fork, hash), hunkwork_files: [file("edited"), file("reverted")] };
  }, (method, { commit, path }) => {
    assert.equal(method, "ReadBaseFile");
    assert.ok([fork, head].includes(commit));
    return { ok: true, commit, data: btoa(path === "edited" && commit === head ? "final\n" : "old\n") };
  });
  assert.equal(result.hunkwork_files.length, 1);
  const [change] = result.hunkwork_files;
  assert.equal(change.path, "edited");
  assert.match(change.patch, /-old\n\+final/);
  assert.deepEqual([change.additions, change.deletions], [1, 1]);
});

test("a repository without remotes includes the root commit against the empty tree", async () => {
  const root = { ...page, unpushed_base: { kind: "remotes", hashes: [] },
    commits: [page.commits[0], { hash: older, parents: [] }] };
  const result = await read(root, ({ kind, hash }) => {
    assert.equal(kind, "commit");
    return { ...range(hash === head ? older : tree, hash),
      hunkwork_files: [{ path: hash === head ? "new" : "original", status: "added" }] };
  });
  assert.equal(result.base_commit, tree);
  assert.deepEqual(result.hunkwork_files.map(file => file.path), ["new", "original"]);
});

test("reject a stale page, a misdirected range and a partial commit", async () => {
  const first = { ...page, more: true, commits: page.commits.slice(0, 1) };
  await assert.rejects(read(first, () => ({ ...page, head: older })), /Refresh Changes/);
  await assert.rejects(read(page, () => range(head, fork)), /did not confirm/);
  await assert.rejects(read(page, ({ kind }) => {
    if (kind === "range") throw Error("Unknown changes request.");
    return { ...range(older, head), truncated: true };
  }), /patch limit/);
});

test("a rename touched once keeps its original path and a cancelled read stops before the next page", async () => {
  const rename = { path: "after", previousPath: "before", status: "renamed", patch: "" };
  const result = await read(page, ({ kind, hash }) => {
    if (kind === "range") throw Error("Unknown changes request.");
    return hash === head ? { ...range(older, head), hunkwork_files: [rename] } : range(fork, older);
  });
  assert.deepEqual(result.hunkwork_files, [rename]);
  let active = true, reads = 0;
  await assert.rejects(read({ ...page, more: true }, () => {
    reads++;
    active = false;
    return page;
  }, undefined, () => active), /comparison changed/);
  assert.equal(reads, 1);
});
