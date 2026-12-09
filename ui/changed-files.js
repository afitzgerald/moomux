// Git quotes unusual path bytes as C escapes; octal escapes encode UTF-8.
function gitPath(value) {
  if (!value.startsWith('"')) return value;
  if (!value.endsWith('"')) return "";
  const bytes = [];
  const encoder = new TextEncoder();
  const escapes = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  for (const match of value.slice(1, -1).matchAll(/\\([0-3][0-7]{2}|.)|([^\\]+)|\\/gs)) {
    if (match[2]) {
      for (const byte of encoder.encode(match[2])) bytes.push(byte);
    } else if (match[1] in escapes) bytes.push(escapes[match[1]]);
    else if (match[1]?.length === 3) bytes.push(parseInt(match[1], 8));
    else return "";
  }
  try { return new TextDecoder("utf-8", {fatal: true}).decode(new Uint8Array(bytes)); }
  catch { return ""; }
}

export function safeCurrentPath(candidate) {
  return candidate && !candidate.includes("\0") &&
    candidate.split("/").every(part => part && part !== "." && part !== "..");
}

export function patchPaths(patch) {
  const paths = new Map();
  let start = 0, offset = 0;
  let candidate = "", previousPath = "", inHunk = false, oldHeader = false;
  function add() {
    const path = candidate || previousPath;
    if (safeCurrentPath(path)) paths.set(path, { path, currentPath: candidate, previousPath, patch: patch.slice(start, offset) });
  }
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      add();
      start = offset;
      // Mode-only and binary changes can have just the diff header. Paths
      // with ordinary spaces aren't quoted, so match the same path twice.
      const same = /^diff --git a\/(.+) b\/\1$/.exec(line);
      const quoted = /^diff --git "(?:\\.|[^"\\])*" ("(?:\\.|[^"\\])*")$/.exec(line);
      const to = quoted && gitPath(quoted[1]);
      candidate = same?.[1] || (to?.startsWith("b/") ? to.slice(2) : "");
      previousPath = "";
      inHunk = false;
    } else if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) {
      if (oldHeader && line.startsWith("+++ ")) {
        const to = gitPath(line.slice(4).split("\t")[0]);
        candidate = to.startsWith("b/") ? to.slice(2) : "";
      } else if (line.startsWith("rename from ")) {
        previousPath = gitPath(line.slice("rename from ".length));
      } else if (line.startsWith("rename to ") || line.startsWith("copy to ")) {
        candidate = gitPath(line.slice(line.indexOf(" to ") + 4));
      } else if (line.startsWith("deleted file mode ")) {
        previousPath = candidate;
        candidate = "";
      }
    }
    oldHeader = line.startsWith("--- ");
    offset += line.length + 1;
  }
  add();
  return [...paths.values()];
}

export function currentPaths(patch) {
  return patchPaths(patch).filter(file => file.currentPath).map(file => file.currentPath);
}

function matchesGitSides(text, separator, oldPath, newPath) {
  const oldToken = text.startsWith('"') ? /^"(?:\\.|[^"\\])*"/.exec(text)?.[0] : oldPath;
  return Boolean(oldToken && gitPath(oldToken) === oldPath && text.startsWith(oldToken + separator) &&
    gitPath(text.slice(oldToken.length + separator.length)) === newPath);
}

function sameGitPath(header) {
  const same = /^a\/(.+) b\/\1$/.exec(header);
  if (same) return same[1];
  const quoted = /^("(?:\\.|[^"\\])*") ("(?:\\.|[^"\\])*")$/.exec(header);
  if (!quoted) return "";
  const [oldPath, newPath] = quoted.slice(1).map(gitPath);
  return oldPath.startsWith("a/") && newPath === `b/${oldPath.slice(2)}` ? oldPath.slice(2) : "";
}

// Git may abbreviate either object ID, including below its usual seven digits.
function emptyGitBlob(id) {
  return id.length >= 4 && ("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391".startsWith(id) ||
    "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813".startsWith(id));
}

// Older hosts return only Git's raw patch. One `unifiedFiles` entry in the Hunkwork
// renderer's shape: its status, its counts and a hunks-only patch (Mac, phones and desktops).
export function hunkworkFile(file) {
  const start = file.patch.search(/^@@ /m);
  return { ...file, status: file.status || (file.addedFile ? "added" : file.currentPath ? "modified" : "removed"),
    additions: file.added, deletions: file.removed, patch: start < 0 ? "" : file.patch.slice(start) };
}

// The core's truncated replies contain a prefix of whole Git file sections.
// Validate the entire prefix before hiding any of the original bytes.
export function unifiedFiles(patch, { truncated = false } = {}) {
  if (truncated && !patch.endsWith("\n")) return null;
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const files = [];
  const paths = new Set();
  let i = 0;
  const fileEnd = () => i === lines.length || lines[i].startsWith("diff --git ");
  function add(file) {
    if (truncated) {
      if (!safeCurrentPath(file.path) || (file.previousPath && !safeCurrentPath(file.previousPath)) ||
          paths.has(file.path)) return false;
      paths.add(file.path);
    }
    files.push(file);
    return true;
  }
  function path(prefix) {
    if (!lines[i]?.startsWith(prefix)) return null;
    const value = gitPath(lines[i++].slice(4).split("\t")[0]);
    if (value === "/dev/null") return "";
    const side = prefix === "--- " ? "a/" : "b/";
    return value.startsWith(side) && value.length > 2 ? value.slice(2) : null;
  }
  while (i < lines.length) {
    const start = i;
    const filePatch = () => lines.slice(start, i).join("\n") + (i < lines.length || patch.endsWith("\n") ? "\n" : "");
    let previousPath, movedTo, similarity, status, gitHeader;
    if (lines[i].startsWith("diff --git ")) {
      gitHeader = lines[i++].slice("diff --git ".length);
      const oldMode = truncated && /^old mode [0-7]{6}$/.test(lines[i]);
      if (oldMode) {
        i++;
        if (!/^new mode [0-7]{6}$/.test(lines[i])) return null;
        i++;
      }
      if (/^similarity index \d+%$/.test(lines[i])) {
        similarity = lines[i++].slice("similarity index ".length);
        const operation = truncated && lines[i]?.startsWith("copy from ") ? "copy" : "rename";
        if (!lines[i]?.startsWith(`${operation} from `)) return null;
        previousPath = gitPath(lines[i++].slice(`${operation} from `.length));
        if (!lines[i]?.startsWith(`${operation} to `)) return null;
        movedTo = gitPath(lines[i++].slice(`${operation} to `.length));
        if (!previousPath || !movedTo || (truncated &&
            !matchesGitSides(gitHeader, " ", `a/${previousPath}`, `b/${movedTo}`))) return null;
        status = operation === "copy" ? "copied" : "renamed";
      }
      const mode = /^(new|deleted) file mode [0-7]{6}$/.exec(lines[i]);
      if (truncated && mode) {
        if (oldMode || movedTo) return null;
        status = mode[1] === "new" ? "added" : "removed";
        i++;
      }
      const index = /^index ([\da-f]+)\.\.([\da-f]+)(?: \d+)?$/.exec(lines[i]);
      if (truncated && index) i++;
      const binary = truncated && /^Binary files (.+) differ$/.exec(lines[i]);
      if (binary) i++;
      if (fileEnd()) {
        const path = movedTo || (truncated && sameGitPath(gitHeader));
        if (!path) return null;
        if (truncated) {
          const oldPath = status === "added" ? "/dev/null" : `a/${previousPath || path}`;
          const newPath = status === "removed" ? "/dev/null" : `b/${path}`;
          // An index line by itself only completes an added/deleted empty blob.
          const emptyChange = index && (status === "added"
            ? /^0+$/.test(index[1]) && emptyGitBlob(index[2])
            : status === "removed" && emptyGitBlob(index[1]) && /^0+$/.test(index[2]));
          const complete = binary ? matchesGitSides(binary[1], " and ", oldPath, newPath)
            : emptyChange || (movedTo && similarity === "100%" && !index) || (oldMode && !movedTo && !index);
          if (!complete) return null;
        }
        if (!add({ path, currentPath: status === "removed" ? "" : path, previousPath, similarity, status,
          binary: Boolean(binary), addedFile: status === "added", added: 0, removed: 0, hunks: [], patch: filePatch() })) return null;
        continue;
      }
      if (binary) return null;
      if (!truncated) {
        // Extended headers other than renames stay verbatim in the older text-only route.
        while (/^(?:index [\da-f]+\.\.[\da-f]+(?: \d+)?|(?:new|deleted) file mode \d+)$/.test(lines[i])) i++;
      }
    }
    const oldPath = path("--- "), newPath = path("+++ ");
    if (oldPath === null || newPath === null || (!oldPath && !newPath) ||
        (movedTo ? oldPath !== previousPath || newPath !== movedTo : oldPath && newPath && oldPath !== newPath)) return null;
    if (truncated && gitHeader !== undefined &&
        (!matchesGitSides(gitHeader, " ", `a/${oldPath || newPath}`, `b/${newPath || oldPath}`) ||
         (status === "added" && oldPath) || (status === "removed" && newPath))) return null;
    const file = { path: newPath || oldPath, currentPath: newPath, addedFile: !oldPath, previousPath, similarity, status, added: 0, removed: 0, hunks: [] };
    let hasHunk = false;
    while (lines[i]?.startsWith("@@ ")) {
      const header = lines[i++];
      const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*|)$/.exec(header);
      if (!range) return null;
      let old = Number(range[1]), next = Number(range[3]);
      const oldEnd = old + Number(range[2] ?? 1), newEnd = next + Number(range[4] ?? 1);
      // A zero-length unified range is anchored *after* its numbered line.
      const oldStart = old === oldEnd ? old + 1 : old;
      const newStart = next === newEnd ? next + 1 : next;
      if (!Number.isSafeInteger(oldEnd) || !Number.isSafeInteger(newEnd) || (old === oldEnd && next === newEnd)) return null;
      // The truncated review renders from the validated patch text, so it
      // doesn't need to hold an extra object for each line while validating it.
      const rows = [];
      while (old < oldEnd || next < newEnd) {
        const line = lines[i++];
        const sign = line?.[0];
        if (sign !== "+" && sign !== "-" && sign !== " ") return null;
        const oldNumber = sign === "+" ? null : old++;
        const newNumber = sign === "-" ? null : next++;
        if (!truncated) rows.push({ sign, old: oldNumber, next: newNumber, text: line.slice(1) });
        if (old > oldEnd || next > newEnd) return null;
        if (sign === "+") file.added++;
        if (sign === "-") file.removed++;
        if (lines[i] === "\\ No newline at end of file") {
          if (!truncated) rows.push({ sign: "\\", old: null, next: null, text: lines[i].slice(1) });
          i++;
        }
      }
      hasHunk = true;
      file.hunks.push({ header, rows, oldStart, newStart,
        oldStop: Math.max(oldStart, oldEnd), newStop: Math.max(newStart, newEnd) });
    }
    if (!hasHunk) return null;
    file.patch = filePatch();
    if (!add(file)) return null;
  }
  return files.length ? files : null;
}

export const isMarkdownPath = path => /\.(?:md|markdown|mdown|mkd)$/i.test(path);
