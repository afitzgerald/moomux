import { readClipboard } from "./clipboard.js";
const arrows = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
const special = { Escape: "\x1b", Enter: "\r", Tab: "\t", Backspace: "\x7f" };
// Replace clipboard controls that could change the meaning of a terminal paste.
const pasteControls = /[\x00\x03-\x05\x08\x0f\x11-\x13\x15-\x17\x1a-\x1c\x7f]/g;

// The Ctrl, Alt and Paste buttons are TerminalKeys.vue's; `ui.mods` carries the modifiers' states to them.
export function installKeybarModifiers(terminal, capturePane, options, ui) {
  const modifiers = new Map([["Ctrl", { state: "inactive", lastTap: 0 }], ["Alt", { state: "inactive", lastTap: 0 }]]);
  let activePaste = 0;
  function set(name, mod, state) {
    mod.state = state;
    ui.mods[name] = state;
  }
  function reset() {
    for (const [name, mod] of modifiers) set(name, mod, "inactive");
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
    for (const [name, mod] of modifiers) if (mod.state === "armed") set(name, mod, "inactive");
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
        ui.pasteNote = "Clipboard unavailable. Use the keyboard’s Paste command.";
      }
    }
  }
  return {
    press(key, showKeyboard) {
      ui.pasteNote = "";
      const mod = modifiers.get(key);
      if (mod) {
        const now = performance.now();
        if (mod.state === "inactive") set(key, mod, "armed");
        else if (mod.state === "armed" && now - mod.lastTap < 300) set(key, mod, "locked");
        else set(key, mod, "inactive");
        mod.lastTap = now;
        if (mod.state === "inactive") terminal.focus();
        else showKeyboard();
        return true;
      }
      if (key === "Paste") { void paste(); return true; }
      if (key === "Snippets" || key === "Attach") { reset(); return false; }
      if (!send(key)) return false;
      terminal.focus();
      return true;
    },
    reset() { ui.pasteNote = ""; reset(); },
    dispose() { reset(); },
  };
}
