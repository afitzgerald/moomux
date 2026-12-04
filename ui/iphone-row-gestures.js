import "./iphone-row-gestures.css";

// Swift declares Archive first at the trailing edge: a full swipe selects it.
// A shorter swipe only exposes buttons; all mutations wait for release or tap.
export function installRowActions(list, { lookup, details, gitActions, runGit, call, notice }) {
  let opened, gesture;
  const pending = new Set();

  function close() {
    if (!opened) return;
    opened.tray.remove();
    opened.group.classList.remove("actions-open", "leading-actions", "full-swipe");
    opened.group.style.removeProperty("--row-drag");
    opened = null;
  }
  function reveal(row, leading) {
    if (opened?.row === row && opened.leading === leading) return;
    close();
    const id = row.dataset.sessionId;
    const session = lookup(id);
    if (!session || !list.contains(row)) return;
    const group = row.parentElement;
    const tray = document.createElement("div");
    tray.className = "row-action-tray";
    tray.setAttribute("role", "group");
    tray.setAttribute("aria-label", `Actions for ${session.name}`);
    function button(title, run) {
      const b = document.createElement("button");
      b.textContent = title;
      b.onclick = () => {
        if (!list.contains(row)) return;
        close();
        if (lookup(id)) run();
      };
      tray.append(b);
      return b;
    }
    async function setFlag(method, on) {
      if (pending.has(id)) return;
      pending.add(id);
      try { await call(method, { id, on }); }
      catch (error) { notice(String(error)); }
      finally { pending.delete(id); }
    }
    let primary;
    if (leading) {
      const { changes, review } = gitActions(session);
      if (!changes) return;
      primary = button("Changes", () => runGit(id, "Diff"));
      if (review) button("Review", () => runGit(id, "Review"));
    } else {
      button("Details", () => details(id));
      button(session.pinned ? "Unpin" : "Pin", () => setFlag("SetSessionPinned", !session.pinned));
      primary = button(session.archived ? "Unarchive" : "Archive",
        () => setFlag("SetSessionArchived", !session.archived));
    }
    primary.classList.add("swipe-primary");
    group.append(tray);
    group.classList.add("actions-open");
    group.classList.toggle("leading-actions", leading);
    opened = { row, group, tray, primary, leading, width: tray.offsetWidth };
  }
  document.addEventListener("pointerdown", event => {
    if (opened && !opened.group.contains(event.target)) close();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !opened) return;
    const row = opened.row;
    close();
    if (list.contains(row)) { event.preventDefault(); row.focus(); }
  });
  list.addEventListener("scroll", close, { passive: true });
  list.addEventListener("click", event => {
    if (opened?.row.contains(event.target)) {
      event.stopPropagation();
      close();
    }
  }, true);

  list.addEventListener("touchstart", event => {
    gesture = null;
    const row = opened?.tray.contains(event.target) ? opened.row : event.target.closest(".row[data-session-id]");
    if (!row || event.touches.length !== 1) return;
    const t = event.touches[0];
    gesture = { row, x: t.clientX, y: t.clientY, wasOpen: opened?.row === row };
  }, { passive: true });
  function update(t) {
    const dx = gesture.x - t.clientX, dy = Math.abs(t.clientY - gesture.y);
    if (!gesture.axis && Math.max(Math.abs(dx), dy) >= 10) {
      gesture.axis = Math.abs(dx) > dy * 1.5 ? "horizontal" : "vertical";
    }
    if (gesture.axis !== "horizontal") return;
    if (!gesture.wasOpen && Math.abs(dx) > 10 && Math.abs(dx) > dy * 1.5) reveal(gesture.row, dx < 0);
    if (opened?.row === gesture.row) {
      const distance = opened.leading ? -dx : dx;
      gesture.keep = gesture.wasOpen ? distance > -28 : distance >= 56 && distance > dy * 1.5;
      gesture.full = distance >= Math.max(140, opened.group.clientWidth * 0.7) && distance > dy * 1.5;
      opened.group.classList.toggle("full-swipe", gesture.full);
      const offset = gesture.full ? opened.group.clientWidth :
        Math.min(opened.width, Math.max(0, distance + (gesture.wasOpen ? opened.width : 0)));
      opened.group.style.setProperty("--row-drag", `${offset}px`);
    }
  }
  list.addEventListener("touchmove", event => {
    if (gesture && event.touches.length === 1) update(event.touches[0]);
    else { gesture = null; close(); }
  }, { passive: true });
  list.addEventListener("touchcancel", () => { gesture = null; close(); }, { passive: true });
  list.addEventListener("touchend", event => {
    if (!gesture) return;
    if (event.touches.length) { gesture = null; close(); return; }
    update(event.changedTouches[0]);
    if (gesture.axis && event.cancelable) event.preventDefault();
    if (gesture.axis === "horizontal" && opened?.row === gesture.row) {
      if (gesture.full) opened.primary.click();
      else if (gesture.keep) opened.group.style.setProperty("--row-drag", `${opened.width}px`);
      else close();
    }
    gesture = null;
  }, { passive: false });
}
