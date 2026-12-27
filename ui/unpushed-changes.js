import { createPatch, OMIT_HEADERS } from "diff";
import { safeCurrentPath } from "./changed-files.js";
import { patchFiles } from "./diff-files.js";
import { revisionText } from "./markdown.js";
import { unknownChangesRequest } from "./remote-changes.js";

const validHash = hash => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(hash);
const invalidPage = "Refresh Changes to reload the unpushed commits.";
const invalidPatch = "The computer did not confirm the unpushed changes.";

// Keep the list's pins, even if a fetch or a commit moves a ref during the read.
// Collect parents separately so opening the diff doesn't expand the visible list.
async function unpushedHistory(page, read) {
  const { head, unpushed_base } = page;
  const parents = new Map();
  if (!validHash(head) || !unpushed_base) throw Error(invalidPage);

  for (;;) {
    if (page.head !== head || page.unpushed_base?.kind !== unpushed_base.kind ||
        JSON.stringify(page.unpushed_base.hashes) !== JSON.stringify(unpushed_base.hashes) || !page.commits?.length) throw Error(invalidPage);
    for (const commit of page.commits) {
      if (!validHash(commit.hash) || parents.has(commit.hash) || !Array.isArray(commit.parents) ||
          !commit.parents.every(validHash)) throw Error(invalidPage);
      parents.set(commit.hash, commit.parents);
    }
    if (!page.more) break;
    page = await read({ kind: "unpushed", head, unpushed_base, offset: parents.size });
  }
  const count = parents.size;
  if (!parents.has(head)) throw Error(invalidPage);
  // The upstream tip can be ahead of the fork. Only use a parent on our
  // side of the fork, so upstream-only edits never appear as local deletions.
  const chain = [];
  let parent = head;
  while (parents.has(parent)) {
    if (chain.length >= count) throw Error(invalidPage);
    chain.push(parent);
    parent = parents.get(parent)[0];
  }
  let base = parent;
  if (unpushed_base.kind === "upstream") {
    const edges = new Set([...parents.values()].flat().filter(hash => !parents.has(hash)));
    base = edges.has(unpushed_base.hashes) ? unpushed_base.hashes : await forkPoint(edges, read);
  }
  return { head, base, chain, parent, count };
}

// After a merge, several parents can be upstream ancestors. Exclude the
// other candidates to find one that isn't an ancestor of a newer fork.
async function forkPoint(edges, read) {
  if (edges.size <= 1) return edges.values().next().value;
  for (const head of edges) {
    const hashes = [...edges].filter(hash => hash !== head);
    const page = await read({ kind: "unpushed", head, offset: 0, unpushed_base: { kind: "remotes", hashes } });
    if (page.head !== head || !Array.isArray(page.commits)) throw Error(invalidPage);
    if (page.commits[0]?.hash === head) return head;
  }
  throw Error(invalidPage);
}

export async function unpushedPatch(page, { id, readChanges, call, current }) {
  const guard = () => { if (!current()) throw Error("The comparison changed."); };
  const read = async request => {
    guard();
    const result = await readChanges(id, request);
    guard();
    return result;
  };
  const history = await unpushedHistory(page, read);
  const { head, base, count } = history;
  if (count === 1 && base === history.parent) {
    const result = await read({ kind: "commit", hash: head });
    if (!result.ok || result.revision !== head || !validHash(result.base_commit) ||
        (base && result.base_commit !== base)) throw Error(invalidPatch);
    return { ...result, count, message: "" };
  }
  if (base) {
    try {
      const result = await read({ kind: "range", from: base, to: head });
      if (!result.ok || result.base_commit !== base || result.revision !== head) throw Error(invalidPatch);
      return { ...result, count };
    } catch (error) {
      if (!unknownChangesRequest(error)) throw error;
    }
  }
  const blob = async (path, commit) => {
    guard();
    if (!commit) return null;
    const reply = await call("ReadBaseFile", { id, path, commit });
    guard();
    if (reply.commit !== commit || reply.truncated || (reply.data != null && typeof reply.data !== "string")) throw Error(invalidPatch);
    return reply.ok ? reply.data ?? "" : null;
  };
  return combineCommits(history, read, blob);
}

// Cores without range expose each commit against its first parent. A merge
// already includes the side branch. Applying that branch again would double count it.
async function combineCommits({ head, base, chain, parent, count }, read, blob) {
  const paths = new Map();
  let emptyTree;
  async function collect(hashes, stop, reverse) {
    for (const [i, hash] of hashes.entries()) {
      const result = await read({ kind: "commit", hash });
      const expected = hashes[i + 1] ?? stop;
      if (!result.ok || result.revision !== hash || !validHash(result.base_commit) ||
          (expected && result.base_commit !== expected)) throw Error(invalidPatch);
      if (!expected) emptyTree = result.base_commit;
      if (result.truncated) throw Error("A commit exceeds the patch limit. Review the commits individually.");
      const files = patchFiles(result);
      if (!files.length && result.patch) throw Error(invalidPatch);
      for (const file of files) {
        // A path touched just once already has its final patch. Re-read both
        // snapshots for overlapping edits, including edits that cancel out.
        const touched = new Set([file.path, file.previousPath || file.path]);
        for (const path of touched) {
          if (!safeCurrentPath(path)) throw Error(invalidPatch);
          paths.set(path, reverse || paths.has(path) ? null : file);
        }
      }
    }
  }
  await collect(chain, parent, false);
  // An upstream merged as a second parent can have its own changes since the fork.
  if (base && base !== parent) {
    const unpushed_base = { kind: "remotes", hashes: parent ? [parent] : [] };
    const page = await read({ kind: "unpushed", head: base, unpushed_base, offset: 0 });
    const other = await unpushedHistory(page, read);
    if (other.head !== base || other.parent !== parent) throw Error(invalidPatch);
    await collect(other.chain, parent, true);
  }
  const files = [];
  for (const [path, file] of paths) {
    // Preserve a rename only when neither side changed again.
    if (file && paths.get(file.path) === file && (!file.previousPath || paths.get(file.previousPath) === file)) {
      if (path === file.path) files.push(file);
    } else {
      const change = await compareFile(path, base, head, blob);
      if (change) files.push(change);
    }
  }
  return { ok: true, base_commit: base ?? emptyTree, revision: head, hunkwork_files: files, count };
}

async function compareFile(path, base, head, blob) {
  const [before, after] = await Promise.all([blob(path, base), blob(path, head)]);
  if (before === after) return null;
  const status = before === null ? "added" : after === null ? "removed" : "modified";
  const file = { path, status, additions: 0, deletions: 0 };
  let left, right;
  try {
    left = revisionText({ data: before });
    right = revisionText({ data: after });
    if (left.includes("\0") || right.includes("\0")) return { ...file, binary: true };
  } catch {
    return { ...file, binary: true };
  }
  const patch = createPatch(path, left, right, undefined, undefined, { headerOptions: OMIT_HEADERS, context: 3, timeout: 200 });
  if (patch === undefined) throw Error(`Too many changes to compare ${path}. Review its commits individually.`);
  return { path, status, patch, additions: patch.match(/^\+/gm)?.length ?? 0, deletions: patch.match(/^-/gm)?.length ?? 0 };
}

export function unpushedSummary({ count, base_commit, revision }) {
  return `${count} unpushed ${count === 1 ? "commit" : "commits"} · ${base_commit.slice(0, 10)} to ${revision.slice(0, 10)}`;
}
