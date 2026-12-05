// mergeright://open?url=… for a GitHub pull request or an Asana task, else null.
// The page's twin of MoomuxMergeRightURL (src-tauri/src/inspector_routing.m), which the Mac and
// iPhone use natively; Android builds the link here and its preview bridge opens it.
export function mergeRightURL(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { return null; }
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || url.password) return null;
  // The parsed path keeps percent-encoding, so an encoded "/" never splits a segment.
  const parts = url.pathname.split("/");
  const number = i => i < parts.length && /^\d+$/.test(parts[i]);
  const host = url.hostname.toLowerCase();
  const task = parts.indexOf("task");
  const target = host === "github.com"
    ? parts.length >= 5 && parts[1] && parts[2] && parts[3] === "pull" && number(4)
    : host === "app.asana.com" &&
      ((task >= 0 && number(task + 1)) || (parts.length >= 4 && parts[1] === "0" && number(2) && number(3)));
  // encodeURIComponent also encodes a literal "+" as %2B, which MergeRight's decoder needs.
  return target ? `mergeright://open?url=${encodeURIComponent(url.href)}` : null;
}
