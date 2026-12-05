// Per-session "Viewed" marks for the Changes views (desktop and phones).
// Marks live in memory and are not synced. A mark stores a hash of the file's
// patch text, so a file the agent edited again reads as unviewed.
const marks = new Map();

function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33 ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${h}`;
}
const stamp = file => hash(file.rawPatch ?? file.patch ?? "");

export function viewedFiles(scope) {
  if (!marks.has(scope)) marks.set(scope, new Map());
  const scoped = marks.get(scope);
  const viewed = {
    has: file => scoped.get(file.path) === stamp(file),
    set(file, on = true) {
      if (on) scoped.set(file.path, stamp(file)); else scoped.delete(file.path);
    },
    toggle(file) { viewed.set(file, !viewed.has(file)); },
    // The first unviewed file after `file`, wrapping to the top. Never `file` itself.
    next(files, file) {
      const at = files.indexOf(file);
      return [...files.slice(at + 1), ...files.slice(0, Math.max(at, 0))].find(other => !viewed.has(other));
    },
  };
  return viewed;
}
