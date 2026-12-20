import { reactive } from "vue";
import { deliveryKey } from "./chat-draft.js";

export const PASTE = /<pasted_content[^>]*>\n?([\s\S]*?)\n?<\/pasted_content[^>]*>/g;

// A message as Claude Code saves it: without edge whitespace, a multi-line one wrapped as a paste.
// A `!` command loses the spaces after its `!`: the transcript keeps them or not.
export function savedPrompt(text) {
  const saved = text.replace(PASTE, "$1").trim();
  return saved.startsWith("!") ? "!" + saved.slice(1).trimStart() : saved;
}

// The text inside <name>…</name>. The core caps long notes, which can cut the closing tag.
export const tagText = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)(?:</${name}>|$)`).exec(text || "")?.[1] ?? "";
// The message that ran a `!` command the transcript recorded, such as "!git status"; null for any other item.
export const shellPrompt = item => item.kind === "note" && item.summary === "bash-input" ? savedPrompt("!" + tagText(item.text, "bash-input")) : null;

// A webview can restart between submitting a message and seeing its echo.
// Save a marker before the request, never the prompt or a retry payload.
// Without Web Crypto, leave confirmation to the reader.
async function fingerprint(salt, prompt) {
  if (!crypto.subtle) return null;
  const bytes = new TextEncoder().encode(salt + "\0" + prompt);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export function deliveries(host, id) {
  const missing = reactive([]);
  let prefix;
  function open(transcript, pending) {
    prefix = transcript && deliveryKey(host, id, transcript);
    missing.splice(0);
    if (!prefix) return;
    // An in-memory receipt still has the actual message and its own matching.
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix) || pending.some(node => node.receipt === key)) continue;
      try {
        const marker = JSON.parse(localStorage.getItem(key));
        if (marker) missing.push({ ...marker, key });
      } catch { /* Ignore unreadable markers. */ }
    }
  }

  function begin(prompt, after) {
    if (!prefix) return;
    const key = prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
    try {
      const original = JSON.stringify({ after });
      localStorage.setItem(key, original);
      fingerprint(key, savedPrompt(prompt)).then(hash => {
        if (hash && localStorage.getItem(key) === original) localStorage.setItem(key, JSON.stringify({ after, hash }));
      }).catch(() => {}); // The warning still works without a fingerprint.
      return key;
    } catch { /* Full storage must not block a send. */ }
  }

  function forget(key) {
    if (key) localStorage.removeItem(key);
  }
  function dismiss() {
    for (const { key } of missing.splice(0)) forget(key);
  }

  // Only a new user message after the known boundary can confirm a send.
  // Rebuilding older history, a missing boundary and late results for a
  // different chat must all leave the marker alone.
  function verify(frame) {
    if (!missing.length || frame.older || !frame.items?.length) return;
    const pending = [...missing];
    const boundary = new Map(pending.map(marker => [marker,
      frame.reset ? frame.items.findLastIndex(item => marker.after && item.id === marker.after) : -1]));
    frame.items.forEach((item, index) => {
      const text = item.kind === "text" && item.role === "user" ? item.text || "" : shellPrompt(item);
      if (text === null) return;
      const candidates = pending.filter(marker => marker.hash &&
        (!frame.reset || (boundary.get(marker) >= 0 && index > boundary.get(marker))));
      if (!candidates.length) return;
      Promise.all(candidates.map(marker => fingerprint(marker.key, savedPrompt(text)))).then(hashes => {
        const matches = candidates.filter((marker, i) => marker.hash === hashes[i]);
        // One echo cannot settle multiple identical submissions.
        if (matches.length !== 1) return;
        const position = missing.indexOf(matches[0]);
        if (position < 0) return;
        missing.splice(position, 1);
        forget(matches[0].key);
      }).catch(() => {});
    });
  }

  return { open, begin, forget, missing, verify, dismiss };
}
