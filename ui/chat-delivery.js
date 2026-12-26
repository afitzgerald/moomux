import { reactive } from "vue";
import { deliveryKey } from "./chat-draft.js";
import { chatImagePaths } from "./chat-images.js";

export const PASTE = /<pasted_content[^>]*>\n?([\s\S]*?)\n?<\/pasted_content[^>]*>/g;

// A message as Claude Code saves it: without edge whitespace, a multi-line one wrapped as a paste.
// A `!` command loses the spaces after its `!`: the transcript keeps them or not.
export function savedPrompt(text) {
  const saved = text.replace(PASTE, "$1").trim();
  return saved.startsWith("!") ? "!" + saved.slice(1).trimStart() : saved;
}

// Claude can save an image's path as [Image #3], counting through the whole session. The words around it, their order
// and how many images there are still tell which message it was. Null for a message without an image.
export function imageEcho(prompt) {
  const paths = chatImagePaths(prompt);
  let echo = prompt;
  for (const { index, text } of paths.reverse()) echo = echo.slice(0, index) + "[Image]" + echo.slice(index + text.length);
  return paths.length ? savedPrompt(echo) : null;
}
export const withoutNumbers = text => text.replace(/\[Image #\d+\]/g, "[Image]");

// The text inside <name>…</name>. The core caps long notes, which can cut the closing tag.
export const tagText = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)(?:</${name}>|$)`).exec(text || "")?.[1] ?? "";
// The message that ran a `!` command the transcript recorded, such as "!git status"; null for any other item.
export const shellPrompt = item => item.kind === "note" && item.summary === "bash-input" ? savedPrompt("!" + tagText(item.text, "bash-input")) : null;
// A slash command the transcript recorded, as you typed it: the core names its note after the first of its tags. A skill
// that the agent opens by itself has no slash in its name.
export function slashPrompt(item) {
  const name = item.kind === "note" && /^command-/.test(item.summary) ? tagText(item.text, "command-name").trim() : "";
  return name.startsWith("/") ? `${name} ${tagText(item.text, "command-args")}`.trim() : null;
}
export const commandOf = prompt => /^\/\S+/.exec(prompt)?.[0];

// A webview can restart between submitting a message and seeing its echo.
// Save a marker before the request. It holds the words and files too, until the transcript has the message or the
// reader decides: Restore puts them in the box. Nothing here sends them again.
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

  function begin(prompt, after, message) {
    if (!prefix) return;
    const key = prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
    try {
      const original = JSON.stringify({ after, ...message });
      localStorage.setItem(key, original);
      const echo = imageEcho(prompt);
      Promise.all([fingerprint(key, savedPrompt(prompt)), echo && fingerprint(key, echo)]).then(([hash, image]) => {
        if (hash && localStorage.getItem(key) === original) localStorage.setItem(key, JSON.stringify({ after, ...message, hash, image: image ?? undefined }));
      }).catch(() => {}); // The warning still works without a fingerprint.
      return key;
    } catch {
      // Full storage must not block a send. The marker alone can still fit.
      return message && begin(prompt, after);
    }
  }

  function forget(key) {
    if (key) localStorage.removeItem(key);
  }
  function dismiss(markers = missing) {
    for (const marker of [...markers]) {
      missing.splice(missing.indexOf(marker), 1);
      forget(marker.key);
    }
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
      const text = item.kind === "text" && item.role === "user" ? item.text || "" : shellPrompt(item) ?? slashPrompt(item);
      if (text === null) return;
      const candidates = pending.filter(marker => marker.hash &&
        (!frame.reset || (boundary.get(marker) >= 0 && index > boundary.get(marker))));
      if (!candidates.length) return;
      const saved = savedPrompt(text), echo = withoutNumbers(saved);
      Promise.all(candidates.map(async ({ key, hash, image }) => hash === await fingerprint(key, saved) ||
        (echo !== saved && image === await fingerprint(key, echo)))).then(found => {
        const matches = candidates.filter((marker, i) => found[i]);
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
