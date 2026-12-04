// A vertical one-finger drag scrolls the terminal, never the page. With mouse
// reporting on (tmux `mouse on`), the drag is fed to xterm.js as wheel movement,
// which it reports to the program. Without it, xterm scrolls its own scrollback,
// and a full-screen app gets nothing: xterm would turn the wheel into arrow keys,
// which move a menu selection that a later Enter confirms. Horizontal swipes,
// long-press selection, pinch and link taps keep their own handlers.
export function installPhoneTerminalScroll(surface, terminal) {
  const controller = new AbortController();
  const on = (type, handler, passive) => surface.addEventListener(type, handler, { passive, signal: controller.signal });
  let drag = null;
  on("touchstart", e => {
    const f = e.touches[0];
    drag = e.touches.length === 1 && terminal.element?.contains(e.target) && !e.target.closest(".selection-grip")
      ? { id: f.identifier, x: f.clientX, y: f.clientY, vertical: null } : null;
  }, true);
  on("touchmove", e => {
    const f = e.touches[0];
    if (!drag || e.touches.length !== 1 || f.identifier !== drag.id || terminal.hasSelection()) { drag = null; return; }
    if (drag.vertical === null) {
      const dx = f.clientX - drag.x, dy = f.clientY - drag.y;
      // Claim the first moves too: once WebKit starts its own scroll, touchmove can't be cancelled.
      if (Math.hypot(dx, dy) < 8) { if (e.cancelable) e.preventDefault(); return; }
      drag.vertical = Math.abs(dy) > Math.abs(dx);
    }
    if (!drag.vertical) return;
    if (e.cancelable) e.preventDefault();
    // Without mouse reporting, xterm's own touch handler scrolls the normal buffer.
    if (terminal.modes.mouseTrackingMode === "none") { drag.y = f.clientY; return; }
    // Finger down reads further back, as a wheel scrolled up does.
    terminal.element.querySelector(".xterm-screen")?.dispatchEvent(new WheelEvent("wheel", {
      deltaY: drag.y - f.clientY, deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      clientX: f.clientX, clientY: f.clientY, bubbles: true, cancelable: true,
    }));
    drag.y = f.clientY;
  }, false);
  on("touchend", () => { drag = null; }, true);
  on("touchcancel", () => { drag = null; }, true);
  return () => controller.abort();
}
