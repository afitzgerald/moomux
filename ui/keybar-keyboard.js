import { setKeybarIcon } from "./keybar-icons.js";

// UIKit swaps the terminal's inputView. On the web, inputmode is the
// soft-keyboard hint that leaves the xterm textarea focused and writable.
export function installKeyboardToggle(row, terminal, modifiers, capturePane, closePad, restoreFocus) {
  const button = document.createElement("button");
  button.dataset.key = "Keyboard";
  button.title = "Tap to hide or show the keyboard. Double-tap or press Shift+Enter to send Return.";
  button.setAttribute("aria-keyshortcuts", "Shift+Enter");
  row.append(button);
  const textarea = terminal.textarea;
  const originalMode = textarea.getAttribute("inputmode");
  // `hidden` is our inputmode switch. `dismissed` is the system keyboard closed while the
  // textarea keeps focus (a native sheet on iOS). A later tap then focuses nothing new, so
  // the keyboard would stay closed.
  // `entry` is set by openPane, not by the user: a tap on the terminal lifts it.
  let hidden = false, dismissed = false, entry = false, timer, firstTapPane, width = innerWidth;
  const android = /Android/.test(navigator.userAgent);
  // On Android the visual viewport shrinks while the keyboard is up (the window keeps its full
  // height), so its height says whether the keyboard is up. A focused textarea alone does not:
  // the keyboard can close while the textarea keeps focus.
  const viewport = window.visualViewport;
  const viewHeight = () => viewport?.height ?? innerHeight;
  let tallest = viewHeight(), shown;
  const docked = () => viewport?.scale === 1 && document.documentElement.clientHeight - viewHeight() > 80;
  let wasDocked = docked();
  const keyboardUp = () => viewHeight() < tallest - 100;
  const isDismissed = () => android
    ? document.activeElement === textarea && !hidden && !keyboardUp()
    : dismissed || document.activeElement === document.body;
  function label() {
    const show = hidden || isDismissed();
    // Redrawing replaces the icon under a finger, and the key bar then drops that touch.
    if (show === shown) return;
    shown = show;
    setKeybarIcon(button, "Keyboard", show);
    button.setAttribute("aria-label", show ? "Show Keyboard" : "Hide Keyboard");
  }
  label();
  const onResize = () => {
    // A width change is a rotation, not the keyboard.
    if (android) tallest = innerWidth === width ? Math.max(tallest, viewHeight()) : viewHeight();
    else if (docked()) dismissed = false;
    else if (wasDocked && innerWidth === width && !hidden) dismissed = true;
    wasDocked = docked();
    width = innerWidth;
    label();
  };
  const listeners = new AbortController();
  addEventListener("resize", onResize, { signal: listeners.signal });
  viewport?.addEventListener("resize", onResize, { signal: listeners.signal });
  for (const type of ["focus", "blur"]) textarea.addEventListener(type, label, { signal: listeners.signal });
  function reopen(current) {
    // Refocusing is what brings the system keyboard back.
    dismissed = false;
    label();
    textarea.blur();
    if (!android && current) restoreFocus(current);
    else terminal.focus();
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
      if (tap && entry) {
        const current = capturePane();
        if (current()) show(current);
      // Hide Keyboard sets inputmode="none"; respect it.
      } else if (tap && isDismissed() && textarea.getAttribute("inputmode") !== "none") reopen();
    }, options);
  }
  function cancel() {
    clearTimeout(timer);
    firstTapPane = null;
  }
  function hide() {
    hidden = true;
    closePad();
    textarea.setAttribute("inputmode", "none");
    label();
    terminal.focus();
  }
  function show(current) {
    entry = false;
    if (hidden) {
      hidden = false;
      if (originalMode === null) textarea.removeAttribute("inputmode");
      else textarea.setAttribute("inputmode", originalMode);
      reopen(current);
    } else if (isDismissed()) {
      reopen(current);
    } else {
      terminal.focus();
    }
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
    show() {
      cancel();
      const current = capturePane();
      if (current()) show(current);
    },
    tap() {
      if (firstTapPane?.()) { sendReturn(); return; }
      cancel();
      const current = capturePane();
      if (!current()) return;
      firstTapPane = current;
      // Read the keyboard before the tap's own effects: Android may start showing it on the touch.
      const wasDismissed = isDismissed();
      timer = setTimeout(() => {
        cancel();
        if (!current()) return;
        if (wasDismissed && !hidden) {
          // Already coming up from the touch: a blur now would close it again.
          if (android && keyboardUp()) label();
          else reopen(current);
          return;
        }
        if (hidden) { show(current); return; }
        hide();
      }, 300);
    },
    cancel,
    // Focus the terminal with the keyboard down, for a session opened that is not waiting for input.
    focusHidden() { cancel(); hide(); entry = true; },
    dismissed() {
      if (document.activeElement !== textarea || hidden) return;
      dismissed = true;
      label();
    },
    dispose() { listeners.abort(); },
  };
}
