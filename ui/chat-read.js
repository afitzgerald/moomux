// Keep just one position per session on this device. A transcript can be
// forked with identical entries, so the item ID on its own is insufficient.
export const readKey = (host, id) => "chatRead:" + JSON.stringify([host, id]);

// `messagesOnly`: steps say nothing about what is new, and one can be missing the next time.
export function readingProgress(host, id, messagesOnly) {
  const key = readKey(host, id);
  let transcript, seen = -1;
  const ids = [], edits = new Map(), asks = new Set();
  function resume(list) {
    if (seen < 0) return null;
    const fresh = new Set(ids.slice(seen + 1));
    const files = new Set();
    for (const id of fresh) for (const path of edits.get(id) || []) files.add(path);
    const replies = list.filter(node => node.t === "assistant" && !node.narration && fresh.has(node.itemId));
    if (!replies.length && !files.size && ![...asks].some(id => fresh.has(id))) return null;
    return { first: replies[0]?.itemId, count: replies.length, files: [...files] };
  }
  function save(index) {
    if (!transcript || !ids[index] || index <= seen) return;
    seen = index;
    try { localStorage.setItem(key, JSON.stringify({ transcript, item: ids[index] })); } catch { /* Storage may be full. */ }
  }
  return {
    resume,
    frame(frame, list) {
      if (frame.reset) {
        ids.length = 0;
        edits.clear();
        asks.clear();
      }
      for (const item of frame.items || []) {
        if (messagesOnly && item.kind !== "text") continue;
        ids.push(item.id);
        if (item.tool === "AskUserQuestion") asks.add(item.id);
        if (!item.error && item.patch?.length) edits.set(item.id, item.patch.map(p => p.file).filter(Boolean));
      }
      if (!frame.reset) return;
      const opening = !transcript || frame.transcript !== transcript;
      transcript = frame.transcript;
      seen = -1;
      if (!transcript) return null;
      let marker;
      try { marker = JSON.parse(localStorage.getItem(key)); } catch { return null; }
      if (marker?.transcript !== transcript || !marker.item) return null;
      const boundary = ids.indexOf(marker.item);
      if (boundary < 0 || boundary !== ids.lastIndexOf(marker.item)) return null;
      seen = boundary;
      // Replaying the same window during a live connection isn't a return.
      if (opening) return resume(list);
    },
    // Whether this row can mark the place at all.
    visible(id) {
      const at = ids.indexOf(id);
      if (at >= 0 && at === ids.lastIndexOf(id)) save(at);
      return at >= 0;
    },
    latest() { save(ids.length - 1); },
  };
}
