import "./phone-drawer.css";

// iOS-style drawers for the phone's list and panel sheets: a grab handle, a
// drag down from the top area to dismiss, and a tap on the dimmed backdrop.
// Closing goes through a cancelable "cancel" event first, so a sheet that
// refuses to close mid-save (preventDefault in oncancel) stays open.
const drawers = ["phone-notes", "phone-usage-sheet", "phone-usage-settings", "phone-settings", "chooser",
  "about-sheet", "notice-history", "manage-sheet", "select-sheet"];

function scrolledDown(element, sheet) {
  for (let node = element; node && node !== sheet.parentNode; node = node.parentNode) {
    if (node.scrollTop > 0) return true;
  }
  return false;
}

function dismiss(sheet) {
  const cancel = new Event("cancel", { cancelable: true });
  sheet.dispatchEvent(cancel);
  if (!cancel.defaultPrevented && sheet.open) sheet.close();
}

export function installPhoneDrawers(byId = id => document.getElementById(id)) {
  for (const sheet of drawers.map(byId).filter(Boolean)) {
    sheet.classList.add("phone-drawer");
    // Drag down and the backdrop already close a drawer, so its Done/Close
    // button is hidden on touch. VoiceOver and a hardware keyboard keep it.
    for (const button of sheet.querySelectorAll("button[data-close]")) button.classList.add("drawer-close");
    const grabber = document.createElement("div");
    grabber.className = "drawer-grabber";
    grabber.setAttribute("aria-hidden", "true");
    sheet.prepend(grabber);
    sheet.addEventListener("close", () => { sheet.style.translate = ""; });
    // The backdrop is part of the dialog for hit testing; outside its box means the dimmed area.
    sheet.addEventListener("click", e => {
      if (e.target !== sheet) return;
      const box = sheet.getBoundingClientRect();
      if (e.clientY < box.top || e.clientX < box.left || e.clientX > box.right) dismiss(sheet);
    });
    let drag = null;
    sheet.addEventListener("touchstart", e => {
      const f = e.touches[0];
      // Only the handle and header strip start a drag, so lists and controls keep their own touches.
      // Content scrolled down scrolls back up first, as an iOS sheet does.
      drag = e.touches.length === 1 && f.clientY - sheet.getBoundingClientRect().top < 72 &&
        !e.target.closest("button, input, select, textarea, a") && !scrolledDown(e.target, sheet)
        ? { id: f.identifier, y: f.clientY, time: e.timeStamp, dy: 0 } : null;
    }, { passive: true });
    sheet.addEventListener("touchmove", e => {
      const f = e.touches[0];
      if (!drag || f.identifier !== drag.id) return;
      // A swipe that starts upward scrolls the sheet's content; only a downward one drags.
      if (!drag.moved && f.clientY < drag.y) { drag = null; return; }
      drag.moved = true;
      drag.dy = Math.max(0, f.clientY - drag.y);
      sheet.style.transition = "none";
      sheet.style.translate = `0 ${drag.dy}px`;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const end = e => {
      if (!drag) return;
      const { dy, time } = drag;
      drag = null;
      sheet.style.transition = "";
      const fast = dy > 40 && dy / Math.max(1, e.timeStamp - time) > 0.6;
      if (dy > 120 || fast) dismiss(sheet);
      if (sheet.open) sheet.style.translate = "";
    };
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
  }
}
