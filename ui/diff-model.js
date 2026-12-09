import { fileOrder } from "@afitzgerald/hunkwork-web";
import { hunkworkFile, isMarkdownPath, patchPaths, unifiedFiles } from "./changed-files.js";

// Validate an older host's raw patch before hiding its text. The phone keeps that text, not the hunks.
function legacyFile(file) {
  const { hunks, ...metadata } = hunkworkFile(file);
  return { ...metadata, rawPatch: file.patch };
}

const omitted = "Too large to send whole — the files after these were left out.";
const incomplete = "The patch was truncated. The received text is shown below.";

// What the Changes sheet shows for one reply (Diff or a Changes working/commit read).
// `summary` is undefined when the caller owns it (`changes` mode). `listing` is the
// grouped files when the reply parsed into structured files, null when only paths are
// known, and undefined when there is nothing to list. Every group's entries are
// `{ file, structured, rawFile, searchFile, preview }`; Vue renders them, hunkwork renders the rows.
export function diffModel(result, { phoneList = false, changes = null } = {}) {
  const patch = result.patch || "";
  const headOnly = result.base === "HEAD";
  const base = !headOnly && result.base;
  const truncated = phoneList && result.truncated;
  const local = Array.isArray(result.uncommitted) && result.uncommitted.every(p => typeof p === "string")
    ? new Set(result.uncommitted) : null;
  const model = { summary: undefined, raw: patch, rawHidden: false, structured: false, large: false,
    groups: [], listing: undefined, truncation: "", originalPatch: "", empty: undefined };
  if (!changes) model.summary = [headOnly ? "Uncommitted changes only" : base ? `Against ${base}` : "Comparison base unavailable",
    !headOnly && !local ? "Local classification unavailable" : "", !phoneList && result.truncated ? "truncated" : ""].filter(Boolean).join(" · ");
  const supplied = Array.isArray(result.hunkwork_files) && result.hunkwork_files.length > 0;
  if (truncated && !patch && !supplied) {
    return Object.assign(model, { rawHidden: true, listing: [],
      truncation: "Too large to send — the first file alone is over the limit." });
  }
  if (!patch && !supplied) {
    model.raw = changes?.empty ?? (result.truncated ? "Too large to send — no files included." :
      headOnly ? "No uncommitted changes" : base ? `No differences returned against ${base}.` : "No patch returned.");
    if (changes) Object.assign(model, { listing: [], empty: model.raw });
    return model;
  }
  // Numbered rows aren't windowed. For large complete replies keep the existing
  // raw view; for a verified truncated reply keep its list and use raw per-file text.
  const large = patch.split("\n", 3001).length > 3000;
  const suppliedFiles = () => {
    const originals = new Map(patchPaths(patch).map(file => [file.path, file.patch]));
    return result.hunkwork_files.map(file => {
      const original = originals.get(file.path);
      return { ...file, addedFile: file.status === "added", currentPath: file.status === "removed" ? null : file.path,
        similarity: file.status === "renamed" && original?.match(/^similarity index (\d+%)$/m)?.[1],
        rawPatch: original ?? JSON.stringify(file) };
    });
  };
  let structured;
  if (truncated) {
    // Parsed files without patch text (the desktop window shows these too): use them, and say the rest was left out.
    structured = patch ? unifiedFiles(patch, { truncated: true })?.map(legacyFile) : suppliedFiles();
  } else if (!result.truncated && (!large || changes)) {
    if (supplied) {
      structured = suppliedFiles();
    } else {
      structured = (changes && unifiedFiles(patch, { truncated: true }) || unifiedFiles(patch))?.map(legacyFile);
      if (changes && !structured) structured = patchPaths(patch).map(file =>
        unifiedFiles(file.patch, { truncated: true })?.map(legacyFile)[0] ?? {
          ...file, rawPatch: file.patch, raw: true, additions: 0, deletions: 0,
          binary: /^Binary files /m.test(file.patch),
          addedFile: /^new file mode /m.test(file.patch),
        });
    }
  }
  const files = structured || patchPaths(patch);
  if (!files.length) {
    if (truncated) model.truncation = incomplete;
    return model;
  }
  Object.assign(model, { rawHidden: Boolean(structured), structured: Boolean(structured), large });
  const entry = file => {
    const rawFile = Boolean(structured) && Boolean(file.raw || (changes ? (file.patch || "").split("\n", 3001).length > 3000 : large && file.patch));
    return { file, structured: Boolean(structured), rawFile,
      searchFile: structured && !rawFile && file.patch ? file : undefined,
      preview: Boolean(structured) && isMarkdownPath(file.path) };
  };
  const group = (title, members, empty) => model.groups.push({ title, empty,
    entries: (phoneList ? fileOrder(members) : members).map(entry) });
  if (changes || (!headOnly && !local)) group("Changed files", files);
  else if (headOnly) group("Uncommitted changes only", files);
  else {
    const worktree = [], other = [];
    for (const file of files) {
      (local.has(file.path) || local.has(file.previousPath) ? worktree : other).push(file);
    }
    if (worktree.length || base) group("Uncommitted", worktree,
      local.size ? "No uncommitted files in this patch." : "No uncommitted changes");
    if (other.length) group(base ? `Committed on this branch · against ${base}` : "Other changed files", other);
  }
  if ((supplied || truncated || changes) && structured && patch) model.originalPatch = patch;
  model.listing = structured ? model.groups : null;
  model.truncation = truncated ? (structured ? omitted : incomplete) : "";
  return model;
}
