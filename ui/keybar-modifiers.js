const arrows = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
const special = { Escape: "\x1b", Enter: "\r", Tab: "\t", Backspace: "\x7f" };
// Ghostty's input/paste.zig replaces these clipboard controls in either mode.
const pasteControls = /[\x00\x03-\x05\x08\x0f\x11-\x13\x15-\x17\x1a-\x1c\x7f]/g;

export function installKeybarModifiers(bar, terminal, capturePane, options) {
  const row = document.createElement("div");
  row.className = "keybar-modifiers";
  bar.append(row);
  const modifiers = new Map();
  let activePaste = 0;
  for (const key of ["Ctrl", "Paste", "Alt"]) {
    const button = document.createElement("button");
    button.textContent = button.dataset.key = key;
    row.append(button);
    if (key !== "Paste") {
      modifiers.set(key, { button, state: "inactive", lastTap: 0 });
      button.setAttribute("aria-pressed", "false");
    }
  }
  function set(mod, state) {
    mod.state = state;
    mod.button.dataset.state = state;
    mod.button.setAttribute("aria-pressed", String(state !== "inactive"));
    mod.button.title = `${mod.button.dataset.key}: ${state}`;
  }
  function reset() {
    for (const mod of modifiers.values()) set(mod, "inactive");
    activePaste++;
  }
  function send(key) {
    const ctrl = modifiers.get("Ctrl").state !== "inactive";
    const alt = modifiers.get("Alt").state !== "inactive";
    if (!ctrl && !alt) return false;
    let bytes;
    if (Object.hasOwn(arrows, key)) {
      bytes = `\x1b[1;${1 + (ctrl ? 4 : 0) + (alt ? 2 : 0)}${arrows[key]}`;
    } else {
      if (!Object.hasOwn(special, key) && [...key].length !== 1) return false;
      bytes = special[key] ?? key;
      if (ctrl) {
        const code = key.charCodeAt(0);
        if (key.length === 1 && ((code >= 64 && code <= 95) || (code >= 97 && code <= 122))) {
          bytes = String.fromCharCode(code & 31);
        }
        else if (key === " ") bytes = "\0";
        else if (key === "?") bytes = "\x7f";
        else if (key === "Backspace") bytes = "\x08";
      }
      if (alt) bytes = "\x1b" + bytes;
    }
    for (const mod of modifiers.values()) if (mod.state === "armed") set(mod, "inactive");
    terminal.input(bytes, true);
    return true;
  }
  const element = terminal.element;
  element.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!send(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  }, { ...options, capture: true });
  // Soft keyboards can insert text without a corresponding printable keydown.
  element.addEventListener("beforeinput", event => {
    if (!event.isComposing && event.cancelable && event.inputType === "insertText" && event.data && send(event.data)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, { ...options, capture: true });
  // Android's WebView never grants navigator.clipboard reads; the app reads it natively.
  function readClipboard() {
    const android = window.moomuxAndroidPaste;
    if (!android) return navigator.clipboard.readText();
    return new Promise(resolve => {
      android.onmessage = ({ data }) => resolve(data);
      android.postMessage("read");
    });
  }
  async function paste() {
    reset();
    terminal.focus();
    const samePane = capturePane(), request = activePaste;
    try {
      const text = await readClipboard();
      if (!text || !samePane() || request !== activePaste) return;
      const clean = text.replace(pasteControls, " ");
      if (terminal.modes.bracketedPasteMode) {
        // xterm.paste normalizes LF and CRLF even inside brackets. Keep the
        // clipboard's line endings and send the complete frame in one input.
        terminal.input(`\x1b[200~${clean}\x1b[201~`, true);
      } else {
        terminal.paste(clean);
      }
    } catch {
      if (samePane() && request === activePaste) {
        feedback.textContent = "Clipboard unavailable. Use the keyboard’s Paste command.";
        feedback.hidden = false;
      }
    }
  }
  const feedback = document.createElement("output");
  feedback.className = "keybar-feedback";
  feedback.hidden = true;
  bar.before(feedback);
  return {
    press(key) {
      feedback.hidden = true;
      const mod = modifiers.get(key);
      if (mod) {
        const now = performance.now();
        if (mod.state === "inactive") set(mod, "armed");
        else if (mod.state === "armed" && now - mod.lastTap < 300) set(mod, "locked");
        else set(mod, "inactive");
        mod.lastTap = now;
        terminal.focus();
        return true;
      }
      if (key === "Paste") { void paste(); return true; }
      if (key === "Snippets" || key === "Attach") { reset(); return false; }
      return send(key);
    },
    reset() { feedback.hidden = true; reset(); },
    dispose() { reset(); feedback.remove(); },
  };
}
