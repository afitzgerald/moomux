import { createApp, reactive } from "vue";
import TerminalKeys from "./components/TerminalKeys.vue";
import { installSnippets } from "./snippets.js";
import { installPaneFiles } from "./pane-files.js";
import { installKeybarModifiers } from "./keybar-modifiers.js";
import { installKeyboardToggle } from "./keybar-keyboard.js";

const arrows = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
const keys = { Escape: "\x1b", Tab: "\t", Backspace: "\x7f", Enter: "\r", ClearLine: "\x15" };

export function installKeybar(terminal, getAgent, attachmentOptions) {
  const template = document.getElementById("terminal-keys");
  const ui = reactive({ modifiers: !!attachmentOptions, snippets: !!getAgent, attach: !!attachmentOptions, mods: {}, keyboardHidden: false,
    padOpen: false, filesNote: "", pasteNote: "", menu: { open: false, anchor: "", items: [] } });
  // The bar, its notes, the snippet menu and the Arrow Pad are TerminalKeys.vue's; this wires the key handling onto them.
  const keybarApp = createApp(TerminalKeys, { ui, host: terminal.element.closest("#terminal"), press, repeat: startRepeat, stop });
  const container = document.createElement("div");
  const parts = keybarApp.mount(container);
  template.after(...container.childNodes);
  const bar = parts.bar;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const snippets = getAgent && installSnippets(parts, terminal, getAgent, options, ui);
  const files = attachmentOptions && installPaneFiles(bar, terminal, {
    ...attachmentOptions, trigger: bar.querySelector('[data-key="Attach"]'), feedback: message => { ui.filesNote = message; } }, options);
  const modifiers = attachmentOptions && installKeybarModifiers(terminal, attachmentOptions.capturePane, options, ui);
  const row = bar.querySelector(".keybar-modifiers");
  const pad = modifiers && {
    toggle() {
      if (parts.pad.isOpen()) { this.close(); return; }
      parts.pad.open();
      ui.padOpen = true;
    },
    close() {
      parts.pad.close();
      ui.padOpen = false;
    },
  };
  const keyboard = modifiers && installKeyboardToggle(bar, terminal, modifiers, attachmentOptions.capturePane, pad.close, ui, files.restoreFocus);
  let held = null;
  let touchId = null;
  let timer;
  let repeated = false;
  // Let the browser pan the accessory like Swift's scroll view. Cancel mouse
  // focus on its buttons so tapping a tool retains the pane's input focus.
  row?.addEventListener("mousedown", event => event.preventDefault(), options);

  function stop() {
    clearTimeout(timer);
    held = null;
    touchId = null;
    repeated = false;
  }

  function press(key) {
    if (key === "ArrowPad") { snippets?.hide(); pad.toggle(); terminal.focus(); return; }
    if (key === "ClearLine") modifiers?.reset();
    if (key === "Keyboard") { snippets?.hide(); keyboard.tap(); return; }
    if (modifiers?.press(key, keyboard.show)) { snippets?.hide(); return; }
    if (key === "Snippets") { snippets.toggle(); return; }
    snippets?.hide();
    if (key === "Attach") { files.pick(); return; }
    const prefix = terminal.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
    terminal.input(keys[key] ?? prefix + arrows[key], true);
    terminal.focus();
  }

  function repeatsOnHold(key) {
    return Object.hasOwn(keys, key) || Object.hasOwn(arrows, key);
  }

  function startRepeat(key, immediate = true) {
    clearTimeout(timer);
    if (immediate) press(key);
    function repeat() {
      repeated = true;
      press(key);
      timer = setTimeout(repeat, 75);
    }
    timer = setTimeout(repeat, 400);
  }

  // WKWebView can dismiss the keyboard after a long press even if pointerdown
  // was canceled. Handle the touch itself and suppress its default focus/click.
  const touchOptions = { ...options, passive: false };
  bar.addEventListener("touchstart", event => {
    if (row?.contains(event.target)) return;
    event.preventDefault();
    const button = event.target.closest("button");
    if (!button || touchId !== null) return;
    stop();
    touchId = event.changedTouches[0].identifier;
    if (repeatsOnHold(button.dataset.key)) startRepeat(button.dataset.key);
  }, touchOptions);
  bar.addEventListener("touchmove", event => {
    if (row?.contains(event.target)) return;
    event.preventDefault();
    const touch = Array.from(event.changedTouches).find(t => t.identifier === touchId);
    if (touch && !touch.target.contains(document.elementFromPoint(touch.clientX, touch.clientY))) stop();
  }, touchOptions);
  bar.addEventListener("touchend", event => {
    if (row?.contains(event.target)) return;
    event.preventDefault();
    const touch = Array.from(event.changedTouches).find(t => t.identifier === touchId);
    if (!touch) return;
    stop();
    const key = touch.target.closest("button").dataset.key;
    if (key === "Keyboard" && !touch.target.contains(document.elementFromPoint(touch.clientX, touch.clientY))) return;
    if (repeatsOnHold(key)) terminal.focus();
    else press(key);
  }, touchOptions);
  bar.addEventListener("touchcancel", stop, options);

  bar.addEventListener("pointerdown", event => {
    const button = event.target.closest("button");
    if (!button || event.button !== 0 || !event.isPrimary) return;
    const inRow = row?.contains(button);
    if (event.pointerType === "touch" && !inRow) return;
    event.preventDefault(); // Keep the terminal textarea and its software keyboard focused.
    if (!repeatsOnHold(button.dataset.key)) return;
    stop();
    held = event.pointerId;
    button.setPointerCapture(held);
    // Leave taps in the scrolling row until release so a swipe sends no input.
    startRepeat(button.dataset.key, !inRow);
  }, options);

  bar.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    // Held keys were sent on contact. Keyboard and assistive activation
    // dispatch a click with detail 0 and still need a single byte.
    if (!repeatsOnHold(button.dataset.key) || event.detail === 0) press(button.dataset.key);
  }, options);

  bar.addEventListener("contextmenu", event => event.preventDefault(), options);
  bar.addEventListener("pointermove", event => {
    if (held !== event.pointerId) return;
    const rect = event.target.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) stop();
  }, options);
  bar.addEventListener("pointerup", event => {
    if (held !== event.pointerId) return;
    const button = event.target;
    const tap = row?.contains(button) && !repeated;
    stop();
    if (tap) press(button.dataset.key);
  }, options);
  for (const type of ["pointercancel", "lostpointercapture"]) {
    bar.addEventListener(type, event => { if (held === event.pointerId) stop(); }, options);
  }
  window.addEventListener("blur", stop, options);
  document.addEventListener("visibilitychange", stop, options);
  return {
    pickFiles: files ? () => files.pick() : undefined,
    keyboardDismissed() { keyboard?.dismissed(); },
    focusHidden() { if (keyboard) keyboard.focusHidden(); else terminal.focus(); },
    hide(hidden) { stop(); if (hidden) { pad?.close(); keyboard?.cancel(); modifiers?.reset(); snippets?.hide(); files?.reset(); } bar.hidden = hidden; },
    dispose() { stop(); pad?.close(); keyboard?.cancel(); keyboard?.dispose(); modifiers?.dispose(); snippets?.dispose(); files?.dispose(); listeners.abort(); keybarApp.unmount(); },
  };
}
