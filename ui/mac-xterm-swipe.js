// Do not infer a trackpad or momentum from DOM deltaMode, deltaX or timing.
// Register the hovered terminal with AppKit, which sees the real phases.
export function installMacXtermSwipe(terminal, instance, foreground, selectWindow) {
  const bridge = window.webkit?.messageHandlers?.moomuxXtermSwipe;
  if (!bridge) return;
  const element = terminal.element;
  let bounds = "", revision = 0;
  const selection = () => terminal.hasSelection() || window.getSelection()?.isCollapsed === false;
  function sync() {
    const eligible = element.matches(":hover") && !element.closest("[inert]") &&
      !document.querySelector("dialog[open]") && !selection();
    const rect = eligible && element.getBoundingClientRect();
    const next = rect?.width && rect.height ? JSON.stringify(rect) : "";
    if (next === bounds) return;
    bounds = next;
    revision++;
    bridge.postMessage(next ? {instance, revision, rect:rect.toJSON()} : {instance});
  }
  function swipe({detail}) {
    if (!bounds || detail?.instance !== instance || detail.revision !== revision ||
        !foreground() || selection() || !element.contains(document.elementFromPoint(detail.x, detail.y))) return;
    if (detail.delta === 1 || detail.delta === -1) selectWindow(detail.delta);
  }
  const controller = new AbortController();
  const listen = {signal:controller.signal};
  element.addEventListener("pointerenter", sync, listen);
  element.addEventListener("pointerleave", sync, listen);
  element.addEventListener("pointermove", sync, listen);
  document.addEventListener("selectionchange", sync, listen);
  window.addEventListener("moomux-xterm-swipe", swipe, listen);
  const changed = terminal.onSelectionChange(sync);
  const resize = new ResizeObserver(sync);
  resize.observe(element);
  const modal = new MutationObserver(sync);
  modal.observe(document.body, {subtree:true, attributes:true, attributeFilter:["open","inert"]});
  return () => {
    controller.abort();
    modal.disconnect();
    resize.disconnect();
    changed.dispose();
    if (bounds) bridge.postMessage({instance});
    bounds = "";
  };
}
