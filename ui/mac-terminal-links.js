// Treat OSC 8 targets and detected paths as terminal output, not as trusted URLs.
export function terminalLinkTarget(value) {
  const text = value.trim();
  if (!text || /[\u0000-\u001f\u007f-\u009f\\]/u.test(text) || text.startsWith("//")) return null;
  if (/^(?:https?:\/\/|www\.)/i.test(text)) {
    try {
      const input = /^www\./i.test(text) ? `https://${text}` : text;
      if (!/^https?:\/\/[^/?#\s]/i.test(input) || /\s/u.test(input)) return null;
      const url = new URL(input);
      if (url.username || url.password) return null;
      return { url: url.href };
    } catch { return null; }
  }
  if (/^file:\/\//i.test(text)) {
    if (!/^file:\/\/(?:localhost)?\//i.test(text)) return null;
    try {
      const url = new URL(text);
      const path = decodeURIComponent(url.pathname);
      if (url.host || !path.startsWith("/") || path.startsWith("//") || /[\u0000-\u001f\u007f\\]/u.test(path)) return null;
      return { path };
    } catch { return null; }
  }
  // The core resolves against the pane cwd, including compiler/rg locations.
  const bare = text.replace(/(?::\d+){1,2}:?$/, "");
  if (!bare || bare.includes(":")) return null;
  // A bare "scheme:123" is ambiguous. Only recognize basename locations
  // when the name looks like a file, never a URL scheme with numeric data.
  if (bare !== text && !bare.includes("/") && !bare.includes(".") && bare !== "Makefile") return null;
  return { path: text };
}

// browse(url) opens a remote computer's dev server in the session browser and says if it did.
export function activateMacTerminalLink(text, read, browse) {
  const link = terminalLinkTarget(text);
  if (link?.path) read(link.path);
  if (link?.url && browse?.(link.url)) return;
  // Opened by the system with no prompt, as the Swift app does; the packaged
  // WKWebView ignores window.open. MergeRight is preferred when the setting is on.
  if (link?.url) {
    const mergeRight = localStorage.getItem("mergeRightLinks") === "true";
    window.__TAURI__.core.invoke("open_mac_terminal_url", { url: link.url, mergeRight }).catch(console.error);
  }
}

// Windows and Ubuntu pass `open`: Ctrl-click opens web links in the browser and file paths in the preview.
export function installMacTerminalLinks(terminal, read, { open, browse } = {}) {
  let hover, pressed, listening = false;
  const command = e => (open ? e.ctrlKey && !e.metaKey : e.metaKey && !e.ctrlKey) &&
    !e.shiftKey && !e.altKey && e.button === 0;
  function activate(event, text) {
    if (!command(event)) return;
    if (!open) return activateMacTerminalLink(text, read, browse);
    const link = terminalLinkTarget(text);
    if (link?.path) read?.(link.path);
    else if (link?.url) open(link.url);
  }
  installTerminalLinkProviders(terminal, { activate,
    hover(_, text, resolve) {
      hover = resolve ?? (() => text);
      if (listening) return;
      listening = true;
      // xterm reports mouse presses to a mouse-enabled application before
      // link activation. Claim only the Command-click on a detected link.
      terminal.element.addEventListener("mousedown", e => {
        pressed = command(e) ? hover : null;
        if (pressed) { e.preventDefault(); e.stopImmediatePropagation(); }
      }, true);
      terminal.element.addEventListener("mouseup", e => {
        const link = pressed;
        pressed = null;
        if (!link) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (link === hover) {
          const text = link();
          if (text) activate(e, text);
        }
      }, true);
    },
    leave() { hover = null; },
  });
}

// Capture identifies this pane, computer and connection generation. Never
// send a pathname supplied by a remote computer to a local file opener.
export function macTerminalFileReader({ capture, read, preview, openCopy, reveal, notice }) {
  let latest = 0;
  return async path => {
    const ticket = ++latest, current = capture();
    const valid = () => ticket === latest && current();
    if (!valid()) return;
    try {
      const reply = await read(path);
      if (!valid()) return;
      if (reply?.truncated || typeof reply?.path !== "string" || !reply.path ||
          (reply.data != null && typeof reply.data !== "string")) throw Error("Incomplete file reply.");
      const data = reply.data ?? "";
      if (data.length > Math.ceil(8 * 1024 * 1024 / 3) * 4) throw Error("File exceeds 8 MiB.");
      const bytes = atob(data);
      const known = bytes.startsWith("\x89PNG\r\n\x1a\n") || bytes.startsWith("\xff\xd8\xff") ||
        bytes.startsWith("GIF87a") || bytes.startsWith("GIF89a") || bytes.startsWith("%PDF-");
      if (!known) {
        if (bytes.includes("\0")) throw Error("Unsupported binary file.");
        try { new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0))); }
        catch { throw Error("Unsupported binary file."); }
        const name = reply.path.split("/").at(-1);
        return await preview(path, reply, () => openCopy(name, data, true));
      }
      const name = reply.path.split("/").at(-1);
      await openCopy(name, data);
    } catch (error) {
      if (!valid()) return;
      // A local path can still be revealed when it is too large or cannot be
      // previewed. A streamed path belongs to the other computer.
      if (reveal) {
        try { return await reveal(path); } catch (revealError) {
          if (valid()) notice(String(revealError));
        }
      } else notice(String(error));
    }
  };
}

function hardRowWords(buffer, y) {
  const line = buffer.getLine(y - 1);
  // Never treat a soft-wrapped fragment of a scheme or filename as a separate path.
  if (!line || line.isWrapped || buffer.getLine(y)?.isWrapped) return [];
  const words = [];
  const cell = buffer.getNullCell();
  let word;
  // Use screen cells for both the link range and column alignment.
  for (let x = 0; x < line.length; x++) {
    line.getCell(x, cell);
    if (!cell.getWidth()) continue;
    const chars = cell.getChars();
    if (!chars || /\s/u.test(chars)) { word = null; continue; }
    if (!word) {
      word = { text: "", start: x + 1, end: x + 1, explicit: false };
      words.push(word);
    }
    word.text += chars;
    word.end = x + cell.getWidth();
    // xterm 5.5's CellData carries the OSC 8 id used by its built-in provider.
    word.explicit ||= !!(cell.hasExtendedAttrs?.() && cell.extended.urlId);
  }
  return words;
}

const pathFragment = /^\(?[\p{L}\p{M}\p{N}._~+@%/-]+\)?$/u;
const maxPathRows = 8;

function fieldPathPart(words, column) {
  // Codex separates table columns by at least two blank cells. A path can
  // occupy a field by itself, or open after a plain label in that field.
  const first = words.findIndex((word, i) => word.start === column &&
    (i === 0 || word.start - words[i - 1].end > 2));
  if (first < 0) return;
  let last = first;
  while (words[last + 1]?.start - words[last].end === 2) last++;
  const part = words[last];
  if (part.explicit || !pathFragment.test(part.text)) return;
  if (last !== first && (!part.text.startsWith("(") ||
    !words.slice(first, last).every(word => !word.explicit && /^[\p{L}\p{M}\p{N}_-]+$/u.test(word.text)))) return;
  return part;
}

function hardRowPath(wordsAt, y, column) {
  let first = y;
  let opener = fieldPathPart(wordsAt(y), column);
  while (opener && !opener.text.startsWith("(") && y - first < maxPathRows - 1) {
    opener = fieldPathPart(wordsAt(--first), column);
    if (opener?.text.endsWith(")")) return;
  }
  if (!opener?.text.startsWith("(") || !opener.text.includes("/") || opener.text.endsWith(")")) return;
  let path = opener.text.slice(1);
  for (let row = first + 1; row < first + maxPathRows; row++) {
    const part = fieldPathPart(wordsAt(row), column)?.text;
    // A new opener or an absolute path can be a separate link.
    if (!part || /^[(/]/.test(part)) return;
    if (part.endsWith(")")) {
      path += part.slice(0, -1);
      if (row >= y && !path.endsWith("/") && terminalLinkTarget(path)?.path) return path;
      return;
    }
    path += part;
  }
}

export function installTerminalLinkProviders(terminal, handlers, markRefusedSchemes = false) {
  terminal.options.linkHandler = {
    allowNonHttpProtocols: true,
    activate: handlers.activate,
    hover: (event, text) => handlers.hover(event, text),
    leave: handlers.leave,
  };
  function rowLinks(buffer, y) {
    const rows = new Map();
    const wordsAt = row => {
      if (!rows.has(row)) rows.set(row, hardRowWords(buffer, row));
      return rows.get(row);
    };
    const words = wordsAt(y);
    const paths = new Map();
    for (const { start } of words) {
      const part = fieldPathPart(words, start);
      if (part) {
        const path = hardRowPath(wordsAt, y, start);
        if (path) paths.set(part, path);
      }
    }
    return words.flatMap(word => {
      if (word.explicit) return [];
      const { text } = word;
      const candidate = (text.includes("/") || /\.\w+|:\d/.test(text)) && terminalLinkTarget(text);
      if (paths.has(word) || candidate || (markRefusedSchemes && /^[a-z][a-z0-9+.-]*:/i.test(text))) {
        return [{ word, text: paths.get(word) ?? text }];
      }
      return [];
    });
  }
  terminal.registerLinkProvider({ provideLinks(y, done) {
    const buffer = terminal.buffer.active;
    const viewportY = buffer.viewportY;
    done(rowLinks(buffer, y).map(({ word, text }) => {
      // The linkifier can retain a hover when only a neighboring row changes.
      const resolve = () => {
        const current = terminal.buffer.active;
        if (current.type !== buffer.type || current.viewportY !== viewportY) return;
        return rowLinks(current, y).find(link => link.word.start === word.start &&
          link.word.end === word.end && link.word.text === word.text)?.text;
      };
      return {
        text,
        range: { start: { x: word.start, y }, end: { x: word.end, y } },
        activate(event) {
          const target = resolve();
          if (target) handlers.activate(event, target);
        },
        hover: (event, text) => handlers.hover(event, text, resolve),
        leave: handlers.leave,
      };
    }));
  } });
}
