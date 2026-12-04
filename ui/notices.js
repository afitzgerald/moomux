export function installNotices(output, dialog, pane) {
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
  let timeout, currentPane;
  function syncPane() {
    output.toggleAttribute("data-native-notice", !!currentPane?.showNotice && currentPane === pane());
  }
  function hideToast() {
    output.hidden = true;
    currentPane?.showNotice?.("");
    currentPane = null;
    syncPane();
  }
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
    clearTimeout(timeout);
    hideToast();
    if (!message) return;
    message = String(message);
    output.textContent = message;
    output.hidden = false;
    currentPane = pane();
    currentPane?.showNotice?.(message);
    syncPane();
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
  return { show, open, syncPane };
}
