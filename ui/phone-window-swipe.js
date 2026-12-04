// WindowSwipe.step in MoomuxKit: left advances, right goes back.
function step(dx, dy, minimum) {
  return Math.abs(dx) >= minimum && Math.abs(dx) > 2 * Math.abs(dy) ? -Math.sign(dx) : 0;
}

export function installPhoneWindowSwipe(surface, terminal, capturePane, cancelLinks, selectWindow, backToSessions) {
  const controller = new AbortController();
  const events = { capture: true, passive: true, signal: controller.signal };
  const selected = () => terminal.hasSelection() || window.getSelection()?.isCollapsed === false;
  let edgePane;
  window.addEventListener("touchstart", e => {
    edgePane = null;
    // Only the terminal container's padding, never a cell, grip or key.
    if (e.target === surface.parentElement && e.touches.length === 1 &&
        e.touches[0].clientX <= 6 && !selected()) {
      const current = capturePane();
      if (current()) edgePane = current;
    }
  }, events);
  window.addEventListener("touchcancel", () => { edgePane = null; }, events);
  window.addEventListener("moomux-terminal-edge-back", () => {
    const current = edgePane;
    edgePane = null;
    if (current?.() && !selected()) backToSessions();
  }, events);
  let drag;
  function cancel() { drag = null; }
  surface.addEventListener("touchstart", e => {
    cancel();
    if (e.touches.length !== 1) { cancelLinks(); return; }
    const finger = e.touches[0];
    if (surface.inert || !terminal.element.contains(e.target) || finger.touchType === "stylus" || finger.clientX <= 30 || selected()) return;
    const current = capturePane();
    if (!current()) return;
    const first = { x: finger.clientX, y: finger.clientY, time: e.timeStamp };
    drag = { id: finger.identifier, startX: first.x, last: first, prior: first, vertical: 0, current };
  }, events);

  function sample(finger, time) {
    if (drag.last.x === finger.clientX && drag.last.y === finger.clientY) return;
    drag.vertical += Math.abs(finger.clientY - drag.last.y);
    drag.prior = drag.last;
    drag.last = { x: finger.clientX, y: finger.clientY, time };
  }
  surface.addEventListener("touchmove", e => {
    if (!drag) return;
    if (e.touches.length !== 1 || e.touches[0].identifier !== drag.id || selected()) return cancel();
    sample(e.touches[0], e.timeStamp);
  }, events);
  surface.addEventListener("touchcancel", cancel, events);
  surface.addEventListener("touchend", e => {
    if (!drag) return;
    const finger = e.changedTouches[0];
    if (!finger || finger.identifier !== drag.id || e.touches.length || selected() || !drag.current()) return cancel();
    sample(finger, e.timeStamp);
    const { startX, last, prior, vertical } = drag;
    cancel();
    // TouchEvent has no velocity. Use the final movement segment, including
    // time spent stationary before lift; a paused release isn't a flick.
    const seconds = (e.timeStamp - prior.time) / 1000;
    if (seconds <= 0 || e.timeStamp - last.time > 100) return;
    const delta = step(last.x - startX, vertical, 60);
    if (!delta || step((last.x - prior.x) / seconds, (last.y - prior.y) / seconds, 300) !== delta) return;
    if (e.cancelable) e.preventDefault(); // No compatibility mouse click on release.
    cancelLinks();
    selectWindow(delta);
  }, { ...events, passive: false });
  return () => { cancel(); controller.abort(); };
}
