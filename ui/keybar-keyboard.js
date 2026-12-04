import { setKeybarIcon } from "./keybar-icons.js";

// UIKit swaps the terminal's inputView. On the web, inputmode is the
// soft-keyboard hint that leaves the xterm textarea focused and writable.
export function installKeyboardToggle(row, terminal, modifiers, capturePane, closePad) {
  const button = document.createElement("button");
  button.dataset.key = "Keyboard";
  button.title = "Tap to hide or show the keyboard. Double-tap or press Shift+Enter to send Return.";
  button.setAttribute("aria-keyshortcuts", "Shift+Enter");
  row.append(button);
  const textarea = terminal.textarea;
  const originalMode = textarea.getAttribute("inputmode");
  // `hidden` is our inputmode switch. `dismissed` is the system keyboard being
  // swiped away (Android) while the textarea keeps focus; the window grows back.
  // A later tap then focuses nothing new, so Android would keep the keyboard closed.
  let hidden = false, dismissed = false, timer, firstTapPane, height = innerHeight, width = innerWidth;
  // Only Android resizes the window for its keyboard; iOS keeps it and shrinks the visual viewport.
  const android = /Android/.test(navigator.userAgent);
  function label() {
    const show = hidden || dismissed;
    setKeybarIcon(button, "Keyboard", show);
    button.setAttribute("aria-label", show ? "Show Keyboard" : "Hide Keyboard");
  }
  label();
  const onResize = () => {
    // A width change is a rotation, not the keyboard.
    if (android && innerWidth === width) {
      // Our own Hide Keyboard grows the window too; that is `hidden`, not a dismissal.
      if (innerHeight > height + 100 && document.activeElement === textarea && !hidden) dismissed = true;
      else if (innerHeight < height - 100) dismissed = false;
    }
    height = innerHeight;
    width = innerWidth;
    label();
  };
  const listeners = new AbortController();
  addEventListener("resize", onResize, { signal: listeners.signal });
  function reopen() {
    // Refocusing is what brings the system keyboard back.
    dismissed = false;
    label();
    textarea.blur();
    terminal.focus();
  }
  {
    // Android swipes and iOS native sheets (file previews) both drop the
    // keyboard while the textarea keeps focus; the next tap reopens it.
    let start = null;
    const options = { capture: true, passive: true, signal: listeners.signal };
    terminal.element.addEventListener("touchstart", e => {
      start = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    }, options);
    terminal.element.addEventListener("touchend", e => {
      const f = e.changedTouches[0];
      const tap = start && f && Math.hypot(f.clientX - start.x, f.clientY - start.y) < 10;
      start = null;
      // Hide Keyboard sets inputmode="none"; respect it.
      if (tap && dismissed && textarea.getAttribute("inputmode") !== "none") reopen();
    }, options);
  }
  function cancel() {
    clearTimeout(timer);
    firstTapPane = null;
  }
  function sendReturn() {
    cancel();
    modifiers.reset();
    terminal.input("\r", true);
    terminal.focus();
  }
  button.onkeydown = event => {
    if (event.key !== "Enter" || !event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat && capturePane()()) sendReturn();
  };
  return {
    tap() {
      if (firstTapPane?.()) { sendReturn(); return; }
      cancel();
      const current = capturePane();
      if (!current()) return;
      firstTapPane = current;
      timer = setTimeout(() => {
        cancel();
        if (!current()) return;
        if (dismissed && !hidden) { reopen(); return; }
        hidden = !hidden;
        if (hidden) { closePad(); textarea.setAttribute("inputmode", "none"); }
        else if (originalMode === null) textarea.removeAttribute("inputmode");
        else textarea.setAttribute("inputmode", originalMode);
        label();
        // Android keeps its keyboard closed for a textarea that is already focused.
        if (!hidden && android) reopen();
        else terminal.focus();
      }, 300);
    },
    cancel,
    dismissed() {
      if (document.activeElement !== textarea || hidden) return;
      dismissed = true;
      label();
    },
    dispose() { listeners.abort(); },
  };
}
