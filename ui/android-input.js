// xterm 5.5 handles IME keycode 229 by diffing the textarea in a timer.
// Gboard can finish several edits before those timers run. Use the committed
// edit itself; let xterm keep handling actual composition and physical keys.
export function installAndroidInput(terminal, surface) {
  let pendingEdit = false;
  const keys = event => {
    pendingEdit = event.type === "keydown" && event.keyCode === 229 &&
      event.key === "Unidentified" && !event.isComposing &&
      !event.ctrlKey && !event.altKey && !event.metaKey;
    return !pendingEdit;
  };
  surface.addEventListener("compositionstart", () => { pendingEdit = false; }, true);
  surface.addEventListener("input", event => {
    if (!pendingEdit || event.target !== terminal.textarea || event.isComposing) return;
    if (event.inputType === "insertText" && event.data) {
      terminal.input(event.data, true);
    } else if (event.inputType === "deleteContentBackward") {
      terminal.input("\x7f", true);
    } else {
      return;
    }
    // This edit was already delivered. Don't also run xterm's input fallback.
    event.stopPropagation();
  }, true);
  return keys;
}
