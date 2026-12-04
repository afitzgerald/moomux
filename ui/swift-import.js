import { normalizeHost } from "./host.js";
import { validSnippets } from "./snippets.js";

const marker = "swiftSettingsImported";
const bool = value => typeof value === "boolean" ? String(value) : null;
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high ? value : null;
// A saved IPv6 host may already carry brackets; strip them before adding the port's.
const endpoint = (host, port) => {
  if (typeof host !== "string" || whole(port, 1, 65535) === null) return null;
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  return normalizeHost(port === 45876 ? host : `${bare.includes(":") ? `[${bare}]` : bare}:${port}`);
};

// The Swift app's saved values to this app's localStorage entries. A transform
// returns [[key, value], ...], or null for a malformed value, which is skipped.
const flags = key => value => bool(value) === null ? null : [[key, String(value)]];
const transforms = {
  sidebarOnRight: flags("sidebarOnRight"), showProjectEmoji: flags("showProjectEmoji"),
  autoFocusNewSession: flags("autoFocusNewSession"), mergeRightLinks: flags("mergeRightLinks"),
  showMenuBarEmoji: flags("showMenuBarEmoji"), folderFirst: flags("folderFirst"),
  showFreeQuota: flags("showFreeQuota"), hidesWhitespaceChanges: flags("hidesWhitespaceChanges"),
  listFontSize: value => typeof value !== "number" || whole(Math.round(value), 9, 24) === null
    ? null : [["listFontSize", String(Math.round(value))]],
  listFontFamily: value => typeof value === "string" && value.trim() ? [["listFontFamily", value]] : null,
  terminalFontSize: value => Number.isFinite(value)
    ? [["terminalFontSize", String(Math.min(24, Math.max(6, Math.round(value))))]] : null,
  coreHost(host, all) {
    const port = whole(all.corePort, 1, 65535) ?? 45876;
    // A loopback core is this Mac, which the app reaches through the local socket instead.
    // The sandboxed App Store build has no local socket, so it keeps the TCP endpoint.
    if (!globalThis.moomuxSandboxed && typeof host === "string" &&
      /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i.test(host.trim())) return null;
    const target = typeof host === "string" && host.trim() ? endpoint(host.trim(), port) : null;
    return target && [["host", target]];
  },
  computers(text) {
    let saved;
    try { saved = JSON.parse(text); } catch { return null; }
    if (!Array.isArray(saved?.list)) return null;
    const targets = new Set(), names = [];
    // A row this app can't use (a scoped IPv6 address, say) is skipped; the others still import.
    for (const row of saved.list) {
      // A row without a port uses the default one, as coreHost does.
      const target = row && endpoint(row.host, row.port ?? 45876);
      if (!target) continue;
      targets.add(target);
      if (typeof row.codeName === "string" && row.codeName) names.push([`computer-name:${target}`, row.codeName]);
      if (typeof row.customName === "string" && row.customName) names.push([`computer-nickname:${target}`, row.customName]);
      if (row.id === saved.currentID) names.push(["host", target]);
    }
    return targets.size ? [["computers", JSON.stringify([...targets])], ...names] : null;
  },
  snippets: snippetList("snippets"),
  promptSnippets: snippetList("promptSnippets"),
};

// Swift's [Snippet] JSON; the port stores the same records.
function snippetList(key) {
  return text => {
    let list;
    try { list = JSON.parse(text); } catch { return null; }
    return validSnippets(list) ? [[key, JSON.stringify(list)]] : null;
  };
}

// Runs once. The native `swift_defaults` command returns the Swift app's defaults as JSON text.
// Returns true when anything was written, so the caller can reload.
export async function importSwiftSettings(invoke) {
  try { if (localStorage.getItem(marker) !== null) return false; } catch { return false; }
  let text;
  try { text = await invoke("swift_defaults"); } catch { return false; }
  if (text !== null && typeof text !== "string") return false;
  let found = {};
  try { found = text ? JSON.parse(text) : {}; } catch { /* Unreadable: import nothing. */ }
  let wrote = false;
  try {
    for (const [name, transform] of Object.entries(transforms)) {
      if (!Object.hasOwn(found, name)) continue;
      for (const [key, value] of transform(found[name], found) ?? []) {
        if (localStorage.getItem(key) !== null) continue;
        localStorage.setItem(key, value);
        wrote = true;
      }
    }
    localStorage.setItem(marker, "1");
  } catch { return false; }
  return wrote;
}
