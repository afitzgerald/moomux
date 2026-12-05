// The software keyboard lives outside WKWebView's DOM. UIKit supplies the drag
// in view points; the terminal grid supplies the distance per arrow key.
export function installPhoneTerminalCursor(terminal, instance, capturePane, send) {
  if (!window.webkit?.messageHandlers?.moomuxTerminalAccessory) return;
  const textarea = terminal.textarea;
  const screen = terminal.element.querySelector(".xterm-screen");
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let focusCount = 0, composing = false, drag;
  const reset = () => { drag = null; };
  function renewFocusToken() {
    reset();
    composing = false;
    textarea.dataset.terminalCursor = `${instance}:${++focusCount}`;
  }
  function eligible() {
    return document.activeElement === textarea && !document.hidden &&
      !composing && !terminal.hasSelection() && window.getSelection()?.isCollapsed !== false;
  }
  // Have the next token ready before WebKit reports focus, regardless of the
  // order it dispatches focus and focusin.
  renewFocusToken();
  textarea.addEventListener("blur", renewFocusToken, options);
  textarea.addEventListener("compositionstart", () => { composing = true; reset(); }, options);
  textarea.addEventListener("compositionend", () => { composing = false; }, options);
  document.addEventListener("visibilitychange", reset, options);
  const selection = terminal.onSelectionChange(reset);
  const resize = terminal.onResize(reset);
  window.addEventListener("moomux-terminal-cursor", ({ detail }) => {
    if (!detail?.token || detail.token !== textarea.dataset.terminalCursor) return;
    const { phase, x, y } = detail;
    if (phase === "end") { reset(); return; }
    if (!eligible()) { reset(); return; }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (phase === "begin") {
      reset();
      const current = capturePane();
      if (!current()) return;
      const { width, height } = screen.getBoundingClientRect();
      const scale = window.visualViewport?.scale || 1;
      if (width > 0 && height > 0) {
        drag = { current, x, y, col: 0, row: 0,
          cellWidth: width * scale / terminal.cols, cellHeight: height * scale / terminal.rows };
      }
      return;
    }
    if (phase !== "move" || !drag) return;
    if (!drag.current()) { reset(); return; }
    const col = Math.trunc((x - drag.x) / drag.cellWidth);
    const row = Math.trunc((y - drag.y) / drag.cellHeight);
    const dx = col - drag.col, dy = row - drag.row;
    // Reject invalid jumps before expanding them into terminal input.
    if (Math.abs(dx) > 512 || Math.abs(dy) > 512) { reset(); return; }
    drag.col = col;
    drag.row = row;
    const prefix = terminal.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[";
    const arrows = (prefix + (dx > 0 ? "C" : "D")).repeat(Math.abs(dx)) +
      (prefix + (dy > 0 ? "B" : "A")).repeat(Math.abs(dy));
    if (arrows) send(arrows, drag.current);
  }, options);
  return () => {
    controller.abort();
    selection.dispose();
    resize.dispose();
    delete textarea.dataset.terminalCursor;
  };
}
