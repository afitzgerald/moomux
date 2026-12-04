import "./mac-row-menu.css";

// The sidebar rebuilds its rows on Watch. Keep only the ID, never the selection
// or an old DOM button, and recheck the actions before dispatch.
export function installMacRowMenu(list, sessionFor, itemsFor, notice, setOcclusions) {
  const menu = document.createElement("div");
  menu.className = "mac-row-menu mac-session-row-menu";
  menu.setAttribute("role", "menu");
  menu.tabIndex = -1;
  menu.hidden = true;
  const submenu = document.createElement("div");
  submenu.className = menu.className;
  submenu.setAttribute("role", "menu");
  submenu.setAttribute("aria-label", "Folder");
  submenu.hidden = true;
  document.body.append(menu, submenu);
  let parentItem;
  let closeTimer;
  let target, signature;
  let offsetX, offsetY;

  const rowFor = id => list.querySelector(`.row[data-session-id="${CSS.escape(id)}"]`);
  const identities = items => items.map(({label, identity, disabled, children}) =>
    [label, identity, disabled, children && identities(children)]);
  const inside = node => menu.contains(node) || submenu.contains(node);
  function updateOcclusion() {
    setOcclusions([menu, submenu].filter(panel => !panel.hidden).map(panel => panel.getBoundingClientRect().toJSON()));
  }
  function positionSubmenu() {
    const anchor = parentItem.getBoundingClientRect();
    const panel = menu.getBoundingClientRect();
    const left = panel.right + submenu.offsetWidth <= innerWidth - 4
      ? panel.right - 1 : panel.left - submenu.offsetWidth + 1;
    submenu.style.left = `${Math.max(4, left)}px`;
    submenu.style.top = `${Math.max(4, Math.min(anchor.top, innerHeight - submenu.offsetHeight - 4))}px`;
  }
  function position(row) {
    const rect = row.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(rect.left + offsetX, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(rect.top + offsetY, innerHeight - menu.offsetHeight - 4))}px`;
    if (!submenu.hidden) positionSubmenu();
    updateOcclusion();
  }
  function closeSubmenu(restore) {
    clearTimeout(closeTimer);
    if (!parentItem) return;
    submenu.hidden = true;
    parentItem.setAttribute("aria-expanded", "false");
    if (restore) parentItem.focus({ preventScroll: true });
    parentItem = null;
    updateOcclusion();
  }
  function close(restore) {
    if (menu.hidden) return;
    closeSubmenu(false);
    menu.hidden = true;
    updateOcclusion();
    rowFor(target)?.removeAttribute("aria-expanded");
    if (restore) (rowFor(target) || document.getElementById("search")).focus({preventScroll:true});
    target = null;
  }
  function currentItems() {
    if (menu.hidden) return [];
    const session = sessionFor(target);
    const row = rowFor(target);
    const items = session && row ? itemsFor(session) : [];
    if (!items.length || JSON.stringify(identities(items)) !== signature) {
      close(inside(document.activeElement));
      return [];
    }
    row.setAttribute("aria-expanded", "true");
    position(row);
    return items;
  }
  function render(panel, items, getItems) {
    const children = [];
    let priorGroup;
    for (const [index, item] of items.entries()) {
      if (index && item.group !== priorGroup) {
        const divider = document.createElement("hr");
        divider.setAttribute("role", "separator");
        children.push(divider);
      }
      priorGroup = item.group;
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.tabIndex = -1;
      button.textContent = item.label;
      if (item.disabled) button.setAttribute("aria-disabled", "true");
      if (item.children) {
        button.setAttribute("aria-haspopup", "menu");
        button.setAttribute("aria-expanded", "false");
        const show = focus => {
          clearTimeout(closeTimer);
          if (parentItem !== button) {
            const branch = getItems()[index]?.children;
            if (!branch) return;
            closeSubmenu(false);
            parentItem = button;
            render(submenu, branch, () => getItems()[index]?.children ?? []);
            submenu.hidden = false;
            button.setAttribute("aria-expanded", "true");
            positionSubmenu();
            updateOcclusion();
          }
          if (focus) submenu.querySelector("button").focus({ preventScroll: true });
        };
        button.onclick = () => show(true);
        button.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") show(false); });
      } else {
        button.onclick = async () => {
          const action = getItems()[index];
          if (!action || action.disabled) return;
          close(true);
          try { await action.run(); } catch (error) { notice(String(error)); }
        };
      }
      children.push(button);
    }
    panel.replaceChildren(...children);
  }
  function open(row, x, y, keyboard = false) {
    close(false);
    const id = row.dataset.sessionId;
    const session = sessionFor(id);
    const items = session && itemsFor(session);
    if (!items?.length) return false;
    target = id;
    row.setAttribute("aria-expanded", "true");
    signature = JSON.stringify(identities(items));
    menu.setAttribute("aria-label", `Actions for ${session.name}`);
    render(menu, items, currentItems);
    menu.hidden = false;
    const rect = row.getBoundingClientRect();
    offsetX = x - rect.left;
    offsetY = y - rect.top;
    position(row);
    (keyboard ? menu.querySelector("button") : menu).focus({preventScroll:true});
    return true;
  }
  list.addEventListener("contextmenu", event => {
    const row = event.target.closest(".row[data-session-id]");
    if (row && open(row, event.clientX, event.clientY)) event.preventDefault();
  });
  list.addEventListener("keydown", event => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const row = event.target.closest(".row[data-session-id]");
    if (!row) return;
    const rect = row.getBoundingClientRect();
    if (open(row, rect.left, rect.bottom, true)) event.preventDefault();
  });
  function keyboard(event) {
    const panel = event.currentTarget;
    const items = [...panel.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Tab") { close(true); return; }
    switch (event.key) {
      case "Escape": if (panel === submenu) closeSubmenu(true); else close(true); break;
      case "ArrowLeft": if (panel === submenu) closeSubmenu(true); break;
      case "ArrowRight": if (items[index]?.hasAttribute("aria-haspopup")) items[index].click(); break;
      case "ArrowDown": items[(index + 1) % items.length].focus(); break;
      case "ArrowUp": items[(Math.max(0, index) + items.length - 1) % items.length].focus(); break;
      case "Home": items[0].focus(); break;
      case "End": items.at(-1).focus(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  menu.addEventListener("keydown", keyboard);
  submenu.addEventListener("keydown", keyboard);
  menu.addEventListener("pointerover", event => {
    const item = event.target.closest("button");
    if (event.pointerType !== "mouse" || !parentItem || !item || item === parentItem) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => closeSubmenu(submenu.contains(document.activeElement)), 180);
  });
  submenu.addEventListener("pointerenter", () => clearTimeout(closeTimer));
  menu.addEventListener("scroll", () => { if (!submenu.hidden) closeSubmenu(true); });
  list.addEventListener("scroll", currentItems);
  window.addEventListener("resize", currentItems);
  document.addEventListener("pointerdown", event => {
    if (!inside(event.target)) close(false);
  }, true);
  document.addEventListener("focusin", event => {
    if (!inside(event.target)) close(false);
    else if (menu.contains(event.target) && event.target !== parentItem) closeSubmenu(false);
  });
  window.addEventListener("blur", () => close(false));
  return currentItems;
}
