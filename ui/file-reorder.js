import "./iphone-editing.css";
import { api, options } from "./components/OrganizeSheet.vue";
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
  options.value = { mac, state, call, notice, refreshConfig, hideSurface, movedOrder };
  const list = $("sessions");
  const { run, file, placeSession, sessionFor, awaitingWatch, isPending } = api;
  let dragId;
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
    function phoneDestination(y) {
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
      const dest = phoneDestination(y);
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
      const dest = y !== undefined && phoneDestination(y);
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
      if (!handle || drag || isPending() || event.button !== 0 || !canDragOnPhone() || !state().online) return;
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
      if (event.touches.length !== 1 || drag || isPending() || !canDragOnPhone() || !state().online ||
          event.target.closest(".actions-open")) return;
      const source = event.target.closest(`.row[data-session-id], [data-fold-key^='["project",']`);
      const control = event.target.closest("button, a");
      if (!source || (control && control !== source)) return;
      const {identifier, clientX, clientY} = event.changedTouches[0];
      const key = source.dataset.sessionId ?? source.dataset.foldKey;
      const timer = setTimeout(() => {
        const row = slotElements().find(el => (el.dataset.sessionId ?? el.dataset.foldKey) === key);
        if (row && canDragOnPhone() && state().online && !isPending())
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
  let dragSlots, dragRevision, sourceIndex, indicator;
  function clearIndicator() {
    if (indicator) delete indicator.dataset.dropEdge;
    indicator = null;
  }
  function rowDestination(event) {
    const row = event.target.closest(".row[data-session-id]");
    if (!row || !dragSlots || !dragId || isPending()) return;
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
      dragRevision = state().revision;
      sourceIndex = dragSlots.findIndex(slot => slot.id === dragId);
    }
    event.dataTransfer.setData("text/plain", dragId);
    event.dataTransfer.effectAllowed = "move";
  });
  function folderDestination(event) {
    const key = event.target.closest("[data-fold-key]")?.dataset.foldKey;
    const s = sessionFor(dragId);
    if (!key || !s || !state().online || isPending()) return;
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
    if (folderDestination(event) === undefined) return;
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
    const name = folderDestination(event);
    event.target.closest("[data-fold-key]")?.classList.remove("file-target");
    if (placement && event.dataTransfer.getData("text/plain") === dragId && state().revision === dragRevision &&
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
  return { ...api, openNewFolder: id => api.open(id, null, true) };
}
