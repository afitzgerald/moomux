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
    hover(_, text) {
      hover = text;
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
        if (link === hover) activate(e, link);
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

export function installTerminalLinkProviders(terminal, handlers, markRefusedSchemes = false) {
  terminal.options.linkHandler = { allowNonHttpProtocols: true, ...handlers };
  terminal.registerLinkProvider({ provideLinks(y, done) {
    const buffer = terminal.buffer.active;
    const line = buffer.getLine(y - 1);
    // Never treat a wrapped fragment of a scheme or file name as a separate path.
    if (!line || line.isWrapped || buffer.getLine(y)?.isWrapped) return done([]);
    const links = [];
    let word = "", start;
    // xterm ranges use screen cells, not UTF-16 indices (e.g. emoji before a link).
    function finish(end) {
      const candidate = (word.includes("/") || /\.\w+|:\d/.test(word)) && terminalLinkTarget(word);
      if (candidate || (markRefusedSchemes && /^[a-z][a-z0-9+.-]*:/i.test(word))) {
        links.push({ text: word, range: { start: { x: start, y }, end: { x: end, y } }, ...handlers });
      }
      word = "";
    }
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell.getWidth()) continue;
      const chars = cell.getChars();
      if (!chars || /\s/u.test(chars)) finish(x);
      else {
        if (!word) start = x + 1;
        word += chars;
      }
    }
    finish(line.length);
    done(links);
  } });
}
