import { createRowMenu } from "glass-controls";

export function installPilotMenu(list, sessionFor, itemsFor, notice, setOcclusions,
  { phone = false, menu = createRowMenu() } = {}) {
  const dismiss = phone && document.createElement("div");
  if (dismiss) {
    dismiss.className = "phone-row-menu-dismiss";
    dismiss.setAttribute("aria-hidden", "true");
    dismiss.onclick = () => menu.close(true);
  }
  if (window.moomuxAndroidBack) window.addEventListener("pagehide", () => menu.close());
  const rowFor = id => list.querySelector(`.row[data-session-id="${CSS.escape(id)}"]`);
  const controlFor = row => phone ? row?.parentElement.querySelector(".phone-row-more") : row;
  function phoneMenuPadding() {
    const aside = getComputedStyle(list.closest("aside"));
    const main = getComputedStyle(list.closest("main"));
    return {
      left: 8 + parseFloat(aside.paddingLeft), right: 8 + parseFloat(aside.paddingRight),
      top: 8 + parseFloat(main.paddingTop), bottom: 8 + parseFloat(main.paddingBottom),
    };
  }
  const shape = items => items.map(({ label, group, identity, disabled, children }) =>
    [label, group, identity, disabled, children && shape(children)]);
  let active;

  function refresh() {
    if (!active) return [];
    const row = rowFor(active.id);
    const session = sessionFor(active.id);
    const items = row && session ? itemsFor(session) : [];
    if (!items.length || session.name !== active.name || JSON.stringify(shape(items)) !== active.signature) {
      menu.close(!!document.activeElement?.closest(".pilot-row-menu"));
      return [];
    }
    controlFor(row)?.setAttribute("aria-expanded", "true");
    return items;
  }

  function groups(items, live) {
    const result = [];
    items.forEach((item, index) => {
      if (!index || item.group !== items[index - 1].group) result.push([]);
      const current = () => live()[index];
      result.at(-1).push({
        label: item.label, disabled: item.disabled,
        children: item.children && groups(item.children, () => current()?.children || []),
        async onSelect() {
          const action = current();
          if (!action || action.disabled || !action.run) return;
          menu.close(true);
          try { await action.run(); } catch (error) { notice(String(error)); }
        },
      });
    });
    return result;
  }

  function open(event, keyboard, button) {
    if (event.defaultPrevented || (phone && document.querySelector("dialog[open]"))) return;
    const row = button ? button.parentElement.querySelector(".row[data-session-id]") :
      event.target.closest(".row[data-session-id]");
    if (!row) return;
    const id = row.dataset.sessionId;
    const session = sessionFor(id);
    const items = session && itemsFor(session);
    if (!items?.length) return;
    event.preventDefault();
    menu.close();
    const rect = row.getBoundingClientRect();
    const dx = keyboard ? 0 : event.clientX - rect.left;
    const dy = keyboard || phone ? rect.height : event.clientY - rect.top;
    active = { id, name: session.name, signature: JSON.stringify(shape(items)) };
    controlFor(row)?.setAttribute("aria-expanded", "true");
    const closeWatcher = phone && !window.moomuxAndroidBack && typeof CloseWatcher === "function" ? new CloseWatcher() : null;
    closeWatcher?.addEventListener("close", () => menu.close(true));
    if (dismiss) document.body.append(dismiss);
    menu.open({
      label: `Actions for ${session.name}`, items: groups(items, refresh), onBounds: setOcclusions, keyboard,
      ...(phone && { align: "end", collisionPadding: phoneMenuPadding() }),
      anchor() {
        const current = rowFor(id);
        const bounds = current?.getBoundingClientRect() || rect;
        const right = controlFor(current)?.getBoundingClientRect().right ?? bounds.right;
        return new DOMRect(phone ? right : bounds.left + dx, bounds.top + dy, 0, 0);
      },
      onClose(restore) {
        closeWatcher?.destroy();
        if (dismiss) dismiss.remove();
        active = null;
        const currentRow = rowFor(id);
        const control = controlFor(currentRow);
        if (phone) control?.setAttribute("aria-expanded", "false");
        else control?.removeAttribute("aria-expanded");
        // If Watch removed a phone row, don't summon the keyboard by focusing search.
        // On the desktop the find box hides until Find opens it; Find takes focus then.
        const search = document.getElementById("search");
        const fallback = phone ? document.getElementById("computer")
          : search?.getClientRects().length ? search : document.getElementById("mac-sidebar-find") || search;
        if (restore) (control || currentRow || fallback)
          ?.focus({ preventScroll: true });
      },
    });
  }
  list.addEventListener("contextmenu", event => open(event, false));
  if (phone) list.addEventListener("click", event => {
    const button = event.target.closest(".phone-row-more");
    if (button) open(event, event.detail === 0, button);
  });
  list.addEventListener("keydown", event => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) open(event, true);
  });
  return refresh;
}
