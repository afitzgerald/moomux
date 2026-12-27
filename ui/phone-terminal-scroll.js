// A vertical one-finger drag scrolls the terminal, never the page. With mouse
// reporting on (tmux `mouse on`), xterm.js reports wheel movement to the program.
// Otherwise, the drag scrolls xterm's normal buffer through its public API. A
// full-screen app gets nothing: xterm would turn the wheel into arrow keys.
// Those keys could move a menu selection that a later Enter confirms. Horizontal swipes,
// long-press selection, pinch and link taps keep their own handlers.
export function installPhoneTerminalScroll(surface, terminal, cancelLinks) {
  const controller = new AbortController();
  const on = (type, handler, options) => surface.addEventListener(type, handler, { ...options, signal: controller.signal });
  let drag = null;
  on("touchstart", e => {
    const f = e.touches[0];
    drag = e.touches.length === 1 && terminal.element?.contains(e.target) && !e.target.closest(".selection-grip")
      ? { id: f.identifier, x: f.clientX, y: f.clientY, vertical: null, remainder: 0 } : null;
  }, { passive: true });
  on("touchmove", e => {
    const f = e.touches[0];
    if (!drag || e.touches.length !== 1 || f.identifier !== drag.id || terminal.hasSelection()) { drag = null; return; }
    if (drag.vertical === null) {
      const dx = f.clientX - drag.x, dy = f.clientY - drag.y;
      // Claim the first moves too: once WebKit starts its own scroll, touchmove can't be cancelled.
      if (Math.hypot(dx, dy) < 8) { if (e.cancelable) e.preventDefault(); e.stopPropagation(); return; }
      drag.vertical = Math.abs(dy) > Math.abs(dx);
      if (drag.vertical) cancelLinks?.();
    }
    if (!drag.vertical) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    // xterm.js 6 owns the scroll position. Scroll the normal buffer through its
    // public API; its synthetic wheel path does not move that buffer in Chromium.
    if (terminal.modes.mouseTrackingMode === "none") {
      const height = terminal.element.querySelector(".xterm-screen")?.getBoundingClientRect().height || 0;
      const rowHeight = Math.max(1, height / terminal.rows);
      drag.remainder += drag.y - f.clientY;
      const lines = Math.trunc(drag.remainder / rowHeight);
      if (lines) { terminal.scrollLines(lines); drag.remainder -= lines * rowHeight; }
      drag.y = f.clientY;
      return;
    }
    // Finger down reads further back, as a wheel scrolled up does.
    terminal.element.querySelector(".xterm-screen")?.dispatchEvent(new WheelEvent("wheel", {
      deltaY: drag.y - f.clientY, deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      clientX: f.clientX, clientY: f.clientY, bubbles: true, cancelable: true,
    }));
    drag.y = f.clientY;
  }, { capture: true, passive: false });
  on("touchend", () => { drag = null; }, { passive: true });
  on("touchcancel", () => { drag = null; }, { passive: true });
  return () => controller.abort();
}
