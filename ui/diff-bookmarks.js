// Bookmarked files in a Changes view, kept per computer and worktree.
// The desktop dialog and the phone Changes view share this storage and logic.
export function loadBookmarks(computer, worktreePath) {
  const key = `desktopDiffBookmarks:${JSON.stringify([computer, worktreePath])}`;
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(key) || "[]"); } catch { /* Start empty. */ }
  const paths = new Set(Array.isArray(saved) ? saved.filter(path => typeof path === "string") : []);
  return {
    has: path => paths.has(path),
    // Returns whether the path is now bookmarked.
    toggle(path) {
      const enabled = !paths.delete(path);
      if (enabled) paths.add(path);
      try { localStorage.setItem(key, JSON.stringify([...paths])); } catch { /* Keep the live set. */ }
      return enabled;
    },
    scope: (files, onlyBookmarked) => onlyBookmarked ? files.filter(file => paths.has(file.path)) : files,
  };
}
