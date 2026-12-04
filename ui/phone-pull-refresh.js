// Pull down on the session list at its top to refresh, as the native app's
// `.refreshable` does. The page scrolls natively; this only watches the drag.
const THRESHOLD = 70;

export function installPullRefresh(list, refresh) {
  const hint = document.createElement("div");
  hint.id = "phone-pull-refresh";
  hint.setAttribute("aria-hidden", "true");
  hint.style.cssText = "height:0;overflow:hidden;text-align:center;font-size:.85em;opacity:.7";
  list.before(hint);
  let startY = null, busy = false;
  const reset = () => { startY = null; hint.style.height = "0"; };
  list.addEventListener("touchstart", event => {
    startY = !busy && list.scrollTop <= 0 && event.touches.length === 1 ? event.touches[0].clientY : null;
  }, { passive: true });
  list.addEventListener("touchmove", event => {
    if (startY === null) return;
    const pull = event.touches[0].clientY - startY;
    if (pull <= 0 || list.scrollTop > 0) return reset();
    hint.textContent = pull >= THRESHOLD ? "Release to refresh" : "Pull to refresh";
    hint.style.height = `${Math.min(pull, THRESHOLD)}px`;
    hint.style.lineHeight = hint.style.height;
    hint.dataset.ready = String(pull >= THRESHOLD);
  }, { passive: true });
  const end = async () => {
    const ready = startY !== null && hint.dataset.ready === "true";
    reset();
    hint.dataset.ready = "false";
    if (!ready || busy) return;
    busy = true;
    try { await refresh(); } finally { busy = false; }
  };
  list.addEventListener("touchend", end);
  list.addEventListener("touchcancel", reset);
}
