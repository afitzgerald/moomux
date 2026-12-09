export const ghosttyPreference = "phoneUseGhostty";
// xterm.js by default; Ghostty when chosen in Settings.
export const phoneUsesGhostty = () => localStorage.getItem(ghosttyPreference) === "true";
