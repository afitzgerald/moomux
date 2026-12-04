import "./iphone-editing.css";
import { sessionPlacement } from "./session-placement.js";
import { moveDelta, orderedProjectNames } from "./mac-project-drag.js";

// Layout.reorder / sessionview.Reorder operate on the full project layout.
// Filtering changes which neighbor is eligible, never which IDs are saved.
export function movedOrder(snapshot, session, delta, shown) {
  const members = snapshot.sessions.filter(s => s.project === session.project);
  const layout = snapshot.rows?.[session.project] ?? members.map(({ id }) => ({ id }));
  const blocks = [];
  for (const row of layout) {
    if (!row.id) blocks.push({ folder: row.folder, ids: [] });
    else if (row.folder && blocks.at(-1)?.folder === row.folder) blocks.at(-1).ids.push(row.id);
    else blocks.push({ folder: "", ids: [row.id] });
  }
  const ids = blocks.flatMap(b => b.ids);
  const known = new Set(ids);
  if (known.size !== members.length || ids.length !== members.length || members.some(s => !known.has(s.id))) return;
  const index = blocks.findIndex(b => b.ids.includes(session.id));
  if (index < 0 || !shown.has(session.id)) return;
  const block = blocks[index];
  const items = block.folder ? block.ids : blocks;
  const start = block.folder ? items.indexOf(session.id) : index;
  for (let i = start + delta; i >= 0 && i < items.length; i += delta) {
    const eligible = block.folder ? shown.has(items[i]) : items[i].folder || items[i].ids.some(id => shown.has(id));
    if (!eligible) continue;
    [items[start], items[i]] = [items[i], items[start]];
    return blocks.flatMap(b => b.ids);
  }
}

export function installOrganization({ $, mac, phone, canDragOnPhone, state, call, notice, refreshConfig, hideSurface }) {
  const list = $("sessions"), sheet = $("organize-sheet"), folder = $("organize-folder");
  let target, dragId, pending = false;
  const phoneMenu = $("phone-folder-menu"), newField = $("new-session-folder-field");
  if (mac) newField.querySelector("span").textContent = "Name";
  const awaitingWatch = new WeakMap();
  const sessionFor = id => state().snapshot.sessions?.find(s => s.id === id);
  function order(id, delta) {
    const { online, folderFirst, snapshot, config, matches } = state();
    const s = sessionFor(id);
    if (!online || !s || !mac || folderFirst || config.sort_recent_first || (s.pinned && delta > 0)) return;
    if (awaitingWatch.get(snapshot)?.has(s.project)) return;
    return movedOrder(snapshot, s, delta, new Set(snapshot.sessions.filter(matches).map(s => s.id)));
  }
  function update() {
    if (!sheet.open) return;
    const { online } = state();
    const s = sessionFor(target);
    $("organize-file").disabled = pending || !online || !s || folder.value === (s.folder || "");
    if (!mac) {
      for (const button of phoneMenu.querySelectorAll("button")) {
        button.disabled = pending || !online || !s || button.dataset.folder === (s?.folder || "");
      }
    }
    if (!newField.hidden) $("organize-file").disabled = pending || !online || !s || !$("new-session-folder").value.trim();
    $("move-up").disabled = pending || !order(target, -1);
    $("move-down").disabled = pending || !order(target, 1);
  }
  async function run(action) {
    if (pending || !state().online) return;
    pending = true;
    update();
    try {
      await action();
      if (sheet.open) sheet.close();
    } catch (error) {
      if (sheet.open) $("organize-error").textContent = String(error);
      else notice(String(error));
    } finally { pending = false; update(); }
  }
  function file(id, name) {
    const s = sessionFor(id);
    if (!s || (s.folder || "") === name) return;
    return run(async () => {
      await call("SetSessionFolder", { id, name });
      refreshConfig();
    });
  }
  async function saveOrder(project, ids) {
    await call("ReorderSessions", { ids });
    // Watch and the ack use separate channels. A frame already showing the
    // result is usable immediately; an in-flight status-only tick is not.
    const { snapshot } = state();
    const rows = snapshot.rows?.[project] ?? snapshot.sessions?.filter(s => s.project === project) ?? [];
    const actual = rows.filter(row => row.id).map(row => row.id);
    if (actual.length !== ids.length || !actual.every((id, i) => id === ids[i])) {
      if (!awaitingWatch.has(snapshot)) awaitingWatch.set(snapshot, new Set());
      awaitingWatch.get(snapshot).add(project);
    }
  }
  function move(id, delta) {
    const ids = order(id, delta);
    if (ids) return run(() => saveOrder(sessionFor(id).project, ids));
  }
  function folderNames() {
    const { config, snapshot } = state();
    const folders = new Set([...Object.keys(config.folders || {}), ...snapshot.sessions.map(s => s.folder).filter(Boolean)]);
    const rank = name => config.folders?.[name]?.order || Infinity;
    return [...folders].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
  }
  function showNewFolder() {
    sheet.classList.remove("folder-menu-open");
    phoneMenu.hidden = true;
    $("organize-title").textContent = "New Folder";
    $("new-session-folder").value = "";
    newField.hidden = $("organize-file").hidden = false;
    $("organize-file").textContent = "Create";
    $("organize-close").textContent = "Cancel";
  }
  function open(id, anchor, newFolder = false) {
    const s = sessionFor(id);
    if (!s || pending || !state().online) return;
    const names = folderNames();
    target = id;
    sheet.toggleAttribute("data-new-folder", newFolder);
    $("organize-title").textContent = `Organize ${s.name}`;
    $("organize-error").textContent = "";
    folder.replaceChildren(new Option("None (top level)", ""), ...names.map(name => new Option(name, name)));
    folder.value = s.folder || "";
    $("move-controls").hidden = !mac || newFolder;
    folder.parentElement.hidden = !mac || newFolder;
    newField.hidden = true;
    $("organize-file").hidden = !mac;
    $("organize-file").textContent = "Move to folder";
    $("organize-close").textContent = "Close";
    if (!mac) {
      $("organize-title").textContent = "Folder";
      phoneMenu.hidden = false;
      phoneMenu.replaceChildren();
      for (const dest of ["", ...names]) {
        const button = document.createElement("button");
        button.textContent = dest || "None";
        button.dataset.folder = dest;
        button.onclick = () => file(target, dest);
        phoneMenu.append(button);
      }
      const add = document.createElement("button");
      add.textContent = "New Folder…";
      add.onclick = () => {
        showNewFolder();
        $("new-session-folder").focus();
        update();
      };
      phoneMenu.append(add);
    }
    if (newFolder) showNewFolder();
    hideSurface(true);
    sheet.showModal();
    if (newFolder) $("new-session-folder").focus();
    if (!mac) {
      sheet.classList.add("folder-menu-open");
      const height = sheet.offsetHeight;
      const viewport = window.visualViewport?.height || window.innerHeight;
      const preferred = anchor ? anchor.getBoundingClientRect().top + 16 : (viewport - height) / 2;
      sheet.style.setProperty("--folder-menu-top", `${Math.max(8, Math.min(preferred, viewport - height - 8))}px`);
    }
    update();
  }
  $("organize-close").onclick = () => sheet.close();
  sheet.addEventListener("click", event => {
    if (mac || pending || event.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) sheet.close();
  });
  sheet.addEventListener("close", () => {
    if (!document.querySelector("dialog[open]")) hideSurface(false);
  });
  folder.onchange = update;
  $("new-session-folder").oninput = update;
  $("organize-file").onclick = () => file(target, newField.hidden ? folder.value : $("new-session-folder").value.trim());
  $("move-up").onclick = () => move(target, -1);
  $("move-down").onclick = () => move(target, 1);
  function slotElements() {
    return [...list.querySelectorAll("[data-fold-key], .row[data-session-id]")];
  }
  function visibleSlots(elements = slotElements()) {
    const byId = new Map((state().snapshot.sessions || []).map(s => [s.id, s]));
    return elements.map(el => {
      if (el.dataset.foldKey) {
        const [kind, parent, name] = JSON.parse(el.dataset.foldKey);
        if (kind === "folder") return {folder:name, project:parent, projectHeader:false};
        return {folder:parent, project:name, projectHeader:kind === "project"};
      }
      const s = byId.get(el.dataset.sessionId);
      return {id:el.dataset.sessionId, project:s?.project, folder:s?.folder || ""};
    });
  }
  function placeSession(id, project, { folder: destinationFolder, ids }, host) {
    return run(async () => {
      if (destinationFolder !== undefined) {
        await call("SetSessionFolder", {id, name:destinationFolder});
        refreshConfig();
      }
      if (ids) {
        const current = state();
        const members = current.snapshot.sessions.filter(s => s.project === project);
        const orderedIds = new Set(ids);
        if (!current.online || current.host !== host || members.length !== ids.length ||
            members.some(s => !orderedIds.has(s.id)))
          throw Error("The project changed during the move. Check the latest order.");
        await saveOrder(project, ids);
      }
    });
  }
  function reorderHandle(name) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "phone-reorder-handle";
    handle.setAttribute("aria-label", `Reorder ${name}`);
    return handle;
  }
  if (phone) {
    let drag, hold;
    function activeDrag() {
      const {online, host} = state();
      if (!online || host !== drag.host || !canDragOnPhone() || document.querySelector("dialog[open]")) return false;
      if (list.contains(drag.handle)) return true;
      if (!drag.touch) return false;
      // Watch may replace the row nodes without changing their order.
      const elements = slotElements();
      if (JSON.stringify(visibleSlots(elements)) !== JSON.stringify(drag.slots)) return false;
      drag.elements = elements;
      drag.handle = elements[drag.from];
      drag.handle.dataset.dragging = "";
      return true;
    }
    function destination(y) {
      if (!activeDrag()) return;
      const {snapshot, config} = state();
      const box = list.getBoundingClientRect();
      if (y < box.top || y > box.bottom) return;
      const index = drag.elements.findIndex(el => y <= el.getBoundingClientRect().bottom);
      const target = index < 0 ? drag.elements.length - 1 : index;
      if (target === drag.from) return;
      const el = drag.elements[target];
      const bounds = el.getBoundingClientRect();
      const after = y >= bounds.top + bounds.height / 2;
      const to = target + Number(after);
      const source = drag.slots[drag.from];
      let plan;
      if (source.projectHeader) {
        const order = orderedProjectNames(config);
        const headings = drag.elements.map(el => el.closest("h2") || el);
        const delta = moveDelta(headings, headings[drag.from], to, order);
        if (delta && order.includes(source.project)) plan = { delta };
      } else if (!awaitingWatch.get(snapshot)?.has(source.project)) {
        plan = sessionPlacement(drag.slots, drag.from, to, snapshot, config.sort_recent_first);
      }
      if (plan) return {plan, el: el.closest(".folder-action-header") || el, edge: after ? "after" : "before"};
    }
    function point(y) {
      const dest = destination(y);
      if (drag.indicator) delete drag.indicator.dataset.phoneDropEdge;
      drag.indicator = dest?.el;
      if (dest) dest.el.dataset.phoneDropEdge = dest.edge;
      return dest;
    }
    function clearDrag() {
      if (drag.indicator) delete drag.indicator.dataset.phoneDropEdge;
      drag.handle.removeAttribute("data-dragging");
      cancelAnimationFrame(drag.frame);
      drag = null;
    }
    function finish(y) {
      const dest = y !== undefined && destination(y);
      const current = drag;
      clearDrag();
      if (!dest || JSON.stringify(visibleSlots()) !== JSON.stringify(current.slots)) return;
      const {id, project} = current.slots[current.from];
      if (id) placeSession(id, project, dest.plan, current.host);
      else run(async () => {
        const {delta} = dest.plan;
        try {
          for (let step = 0; step < Math.abs(delta); step++) {
            if (!state().online || state().host !== current.host) break;
            await call("MoveProject", {name: project, delta: Math.sign(delta)});
          }
        } finally { await refreshConfig(); }
      });
    }
    function scroll() {
      if (!activeDrag()) return clearDrag();
      const {top, bottom} = list.getBoundingClientRect();
      const y = drag.y;
      if ((!drag.touch || hold?.moved) && y >= top && y <= bottom) {
        const delta = Math.max(0, y - bottom + 36) - Math.max(0, top + 36 - y);
        if (delta) {
          list.scrollTop += delta / 5;
          point(y);
        }
      }
      drag.frame = requestAnimationFrame(scroll);
    }
    function start(source, handle, y, contact) {
      const elements = slotElements();
      const from = elements.indexOf(source);
      if (from < 0) return false;
      drag = {handle, from, elements, y, host: state().host, slots: visibleSlots(elements), ...contact};
      handle.dataset.dragging = "";
      drag.frame = requestAnimationFrame(scroll);
      return true;
    }
    list.addEventListener("pointerdown", event => {
      const handle = event.target.closest(".phone-reorder-handle");
      if (!handle || drag || pending || event.button !== 0 || !canDragOnPhone() || !state().online) return;
      const source = handle.parentElement.querySelector(".list-disclosure, .row");
      if (start(source, handle, event.clientY, {pointer: event.pointerId})) handle.setPointerCapture(event.pointerId);
    });
    list.addEventListener("pointermove", event => {
      if (drag?.pointer !== event.pointerId) return;
      drag.y = event.clientY;
      point(drag.y);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) list.addEventListener(type, event => {
      if (drag?.pointer === event.pointerId) finish(type === "pointerup" ? event.clientY : undefined);
    });
    function cancelHold() {
      clearTimeout(hold?.timer);
      hold = null;
    }
    list.addEventListener("touchstart", event => {
      if (event.touches.length !== 1 || drag || pending || !canDragOnPhone() || !state().online ||
          event.target.closest(".actions-open")) return;
      const source = event.target.closest(`.row[data-session-id], [data-fold-key^='["project",']`);
      const control = event.target.closest("button, a");
      if (!source || (control && control !== source)) return;
      const {identifier, clientX, clientY} = event.changedTouches[0];
      const key = source.dataset.sessionId ?? source.dataset.foldKey;
      const timer = setTimeout(() => {
        const row = slotElements().find(el => (el.dataset.sessionId ?? el.dataset.foldKey) === key);
        if (row && canDragOnPhone() && state().online && !pending)
          hold.lifted = start(row, row, clientY, {touch: true});
      }, 375);
      hold = {identifier, clientX, clientY, timer};
    }, {passive: true});
    document.addEventListener("touchstart", event => {
      if (hold && event.touches.length > 1) {
        if (drag?.touch) clearDrag();
        cancelHold();
      }
    }, {capture: true, passive: true});
    document.addEventListener("touchmove", event => {
      if (!hold) return;
      const touch = Array.from(event.changedTouches).find(t => t.identifier === hold.identifier);
      if (!touch) return;
      const moved = Math.hypot(touch.clientX - hold.clientX, touch.clientY - hold.clientY) > 8;
      if (!hold.lifted) {
        if (moved) cancelHold();
        return;
      }
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      hold.moved ||= moved;
      if (drag?.touch && hold.moved) {
        drag.y = touch.clientY;
        point(drag.y);
      }
    }, {capture: true, passive: false});
    for (const type of ["touchend", "touchcancel"]) document.addEventListener(type, event => {
      if (!hold) return;
      const touch = Array.from(event.changedTouches).find(t => t.identifier === hold.identifier);
      if (!touch) return;
      if (hold.lifted) {
        if (event.cancelable) event.preventDefault();
        event.stopImmediatePropagation();
        if (drag?.touch) finish(type === "touchend" && hold.moved ? touch.clientY : undefined);
      }
      cancelHold();
    }, {capture: true, passive: false});
    list.addEventListener("contextmenu", event => { if (hold) event.preventDefault(); });
    list.addEventListener("dragstart", event => {
      if (!hold) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  let dragSlots, sourceIndex, indicator;
  function clearIndicator() {
    if (indicator) delete indicator.dataset.dropEdge;
    indicator = null;
  }
  function rowDestination(event) {
    const row = event.target.closest(".row[data-session-id]");
    if (!row || !dragSlots || !dragId || pending) return;
    const {online, snapshot, config} = state();
    if (!online || awaitingWatch.get(snapshot)?.has(dragSlots[sourceIndex]?.project)) return;
    const index = dragSlots.findIndex(slot => slot.id === row.dataset.sessionId);
    if (index < 0) return;
    const box = row.getBoundingClientRect();
    const after = event.clientY >= box.top + box.height / 2;
    const plan = sessionPlacement(dragSlots, sourceIndex, index + Number(after), snapshot, config.sort_recent_first);
    if (plan) return {row, edge:after ? "after" : "before", plan};
  }
  list.addEventListener("dragstart", event => {
    const row = event.target.closest(".row[draggable=true]");
    dragId = row?.dataset.sessionId;
    if (!dragId) return;
    if (mac) {
      dragSlots = visibleSlots();
      sourceIndex = dragSlots.findIndex(slot => slot.id === dragId);
    }
    event.dataTransfer.setData("text/plain", dragId);
    event.dataTransfer.effectAllowed = "move";
  });
  function destination(event) {
    const key = event.target.closest("[data-fold-key]")?.dataset.foldKey;
    const s = sessionFor(dragId);
    if (!key || !s || !state().online || pending) return;
    const [kind, , name] = JSON.parse(key);
    if (kind === "folder" && s.folder !== name) return name;
    if (kind === "project" && s.project === name && s.folder) return "";
  }
  list.addEventListener("dragover", event => {
    const placement = rowDestination(event);
    if (placement) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (indicator !== placement.row) clearIndicator();
      indicator = placement.row;
      indicator.dataset.dropEdge = placement.edge;
      return;
    }
    clearIndicator();
    if (destination(event) === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    event.target.closest("[data-fold-key]").classList.add("file-target");
  });
  list.addEventListener("dragleave", event => {
    if (indicator?.contains(event.target) && !indicator.contains(event.relatedTarget)) clearIndicator();
    event.target.closest("[data-fold-key]")?.classList.remove("file-target");
  });
  list.addEventListener("drop", event => {
    const placement = rowDestination(event);
    clearIndicator();
    const name = destination(event);
    event.target.closest("[data-fold-key]")?.classList.remove("file-target");
    if (placement && event.dataTransfer.getData("text/plain") === dragId &&
        JSON.stringify(visibleSlots()) === JSON.stringify(dragSlots)) {
      event.preventDefault();
      const id = dragId, project = sessionFor(id).project;
      placeSession(id, project, placement.plan, state().host);
    } else if (name !== undefined && event.dataTransfer.getData("text/plain") === dragId) {
      event.preventDefault();
      file(dragId, name);
    }
    dragId = undefined;
    dragSlots = undefined;
  });
  list.addEventListener("dragend", () => {
    clearIndicator();
    dragSlots = undefined;
    dragId = undefined;
    list.querySelector(".file-target")?.classList.remove("file-target");
  });
  return { open, update, move, file, folderNames, reorderHandle, openNewFolder: id => open(id, null, true),
    moveOrder: (id, delta) => !pending && order(id, delta) };
}
