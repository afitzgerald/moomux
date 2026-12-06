export function installNotices(output, dialog, pane, terminalContainer) {
  const home = output.parentElement;
  const list = dialog.querySelector("ol");
  const empty = dialog.querySelector(".notice-history-empty");
  const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
  const key = "moomuxRecentMessages";
  let history = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (Array.isArray(saved)) history = saved.filter(entry => entry &&
      typeof entry.message === "string" && Number.isFinite(Date.parse(entry.time))).slice(0, 50);
  } catch { /* History still works for the current page if storage is unavailable. */ }
  const swipeDistance = 44;
  let timeout, currentPane, noticeID = 0;
  let drag, wheelX = 0, lastWheel = -Infinity;
  function syncPane() {
    const container = terminalContainer() ?? home;
    if (output.parentElement !== container) {
      resetDrag();
      container.append(output);
    }
    output.toggleAttribute("data-native-notice", !!currentPane?.showNotice && currentPane === pane());
  }
  function resetDrag() {
    const pointer = drag?.id;
    drag = null;
    output.style.removeProperty("transform");
    if (pointer !== undefined && output.hasPointerCapture(pointer)) output.releasePointerCapture(pointer);
  }
  function hideToast() {
    clearTimeout(timeout);
    resetDrag();
    wheelX = 0;
    lastWheel = -Infinity;
    output.hidden = true;
    currentPane?.showNotice?.("");
    currentPane = null;
    syncPane();
  }
  function dismissNative(source, id) {
    if (!output.hidden && source === currentPane && source === pane() && id === noticeID) hideToast();
  }
  output.addEventListener("pointerdown", event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    output.setPointerCapture(event.pointerId);
  });
  output.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    output.style.transform = Math.abs(dx) > Math.abs(dy) ? `translateX(${dx}px)` : "";
  });
  output.addEventListener("pointerup", event => {
    if (drag?.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - drag.x), dy = Math.abs(event.clientY - drag.y);
    if (dx >= swipeDistance && dx > dy) hideToast();
    else resetDrag();
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    output.addEventListener(type, event => {
      if (drag?.id === event.pointerId) resetDrag();
    });
  }
  output.addEventListener("wheel", event => {
    if (event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
      wheelX = 0;
      return;
    }
    event.preventDefault();
    if (event.timeStamp - lastWheel > 150) wheelX = 0;
    lastWheel = event.timeStamp;
    wheelX += event.deltaX;
    if (Math.abs(wheelX) >= swipeDistance) hideToast();
  }, { passive: false });
  function render() {
    empty.hidden = history.length !== 0;
    list.replaceChildren(...history.map(({ time, message }) => {
      const entry = document.createElement("li");
      const stamp = document.createElement("time");
      stamp.dateTime = time;
      stamp.textContent = clock.format(new Date(time));
      const text = document.createElement("p");
      text.textContent = message;
      entry.append(stamp, text);
      return entry;
    }));
  }
  function show(message, { pending = false } = {}) {
    hideToast();
    if (!message) return;
    message = String(message);
    currentPane = pane();
    syncPane();
    output.textContent = message;
    output.hidden = false;
    noticeID++;
    currentPane?.showNotice?.(message, noticeID, output);
    if (pending) return;
    history.unshift({ time: new Date().toISOString(), message });
    if (history.length > 50) history.pop();
    try { sessionStorage.setItem(key, JSON.stringify(history)); }
    catch { /* Keep the in-memory history if storage is unavailable. */ }
    if (dialog.open) render();
    timeout = setTimeout(hideToast, 6000);
  }
  dialog.addEventListener("close", () => {
    if (!document.querySelector("dialog[open]")) pane()?.hide(false);
  });
  function open() {
    if (document.querySelector("dialog[open]")) return;
    render();
    pane()?.hide(true);
    dialog.showModal();
  }
  return { show, open, syncPane, dismissNative };
}
