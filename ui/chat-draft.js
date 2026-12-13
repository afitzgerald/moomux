// Hosts before transcript IDs and drafts started before the first frame use
// the original key. Never infer which new conversation owns that text.
const unboundKey = (host, id) => `chatDraft|${host}|${id}`;
const sessionPrefix = (host, id) => `chatLocal|${JSON.stringify([host, id])}|`;
export const deliveryKey = (host, id, thread) => sessionPrefix(host, id) + "delivery|" + JSON.stringify(thread) + "|";

export function chatDraft(host, id, thread) {
  const prefix = sessionPrefix(host, id) + "draft|";
  const unbound = unboundKey(host, id);
  const key = thread ? prefix + thread : unbound;
  const read = () => localStorage.getItem(key) || "";

  function previous() {
    if (!thread) return null;
    for (const other of Object.keys(localStorage)) {
      if (other === key || (other !== unbound && !other.startsWith(prefix))) continue;
      const text = localStorage.getItem(other);
      if (text) return { key: other, text };
    }
    return null;
  }

  return {
    key, read, previous,
    save(text) {
      if (text) localStorage.setItem(key, text);
      else localStorage.removeItem(key);
    },
    // Compare before removing a draft that may have changed in another window.
    move(from, text) {
      if (localStorage.getItem(from.key) !== from.text) return false;
      this.save(text);
      localStorage.removeItem(from.key);
      return true;
    },
  };
}

export function forgetChat(host, id) {
  localStorage.removeItem(unboundKey(host, id));
  const prefix = sessionPrefix(host, id);
  for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
}

// A pasted image's data: URL by its saved path, so its thumbnail comes back with the draft.
// Memory only: after a restart the draft keeps the path but not the thumbnail.
export const thumbData = new Map();
