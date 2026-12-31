// Keep the old combined preference as a fallback until each switch is changed.
export function mergeRightEnabled(key) {
  return (localStorage.getItem(key) ?? localStorage.getItem("mergeRightLinks")) !== "false";
}

export function preferMergeRight(value) {
  const target = mergeTarget(value);
  return !!target && mergeRightEnabled(target.hostname === "github.com" ? "mergeRightPRs" : "mergeRightTickets");
}

// The page's twin of MoomuxMergeRightURL (src-tauri/src/inspector_routing.m), which the Mac and
// iPhone use natively; Android builds the link here and its preview bridge opens it.
function mergeTarget(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { return null; }
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || url.password) return null;
  // The parsed path keeps percent-encoding, so an encoded "/" never splits a segment.
  if (url.hostname === "github.com") {
    // MergeRight accepts the PR itself, including when the source link points at its Files tab.
    const pr = /^\/[a-zA-Z0-9-]+\/[\w.-]+\/pull\/\d+(?=\/|$)/.exec(url.pathname);
    if (!pr) return null;
    url.pathname = pr[0];
    return url;
  }
  if (url.hostname !== "linear.app") return null;
  const issue = /^\/[^/]+\/issue\/([^/]+)(?:\/[^/]+)?\/?$/.exec(url.pathname);
  return issue && /^(?:[a-z][a-z0-9]*-\d+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(issue[1]) ? url : null;
}

export function mergeRightURL(value) {
  const target = mergeTarget(value);
  // encodeURIComponent also encodes a literal "+" as %2B, which MergeRight's decoder needs.
  return target ? `mergeright://open?url=${encodeURIComponent(target.href)}` : null;
}
