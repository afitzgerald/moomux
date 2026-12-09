import "./mac-project-drag.css";

const transferType = "application/x-moomux-project";
const slotSelector = "h2, h3, .row[data-session-id]";

export function orderedProjectNames(config) {
  const projects = config?.projects || {};
  const names = Object.keys(projects).sort();
  return [...new Set([...(config?.order || []), ...names])].filter(name => Object.hasOwn(projects, name));
}

export function projectGroupsInOrder(projects, config) {
  if (!config.projects) return projects;
  const names = new Set([...orderedProjectNames(config), ...[...projects.keys()].sort()]);
  return new Map([...names].filter(name => projects.has(name)).map(name => [name, projects.get(name)]));
}

// Layout.moveProject looks up visible neighbours in the full config order.
// Folder headers and sessions occupy slots but never anchor a project.
export function moveDelta(slots, source, to, order) {
  const rest = slots.filter(node => node !== source);
  const at = to > slots.indexOf(source) ? to - 1 : to;
  const name = source.dataset.dragProject;
  const others = order.filter(project => project !== name);
  const previous = rest.slice(0, at).findLast(node => node.hasAttribute("data-drag-project"));
  const next = rest.slice(at).find(node => node.hasAttribute("data-drag-project"));
  const after = others.indexOf(previous?.dataset.dragProject);
  const position = after >= 0 ? after + 1 : others.indexOf(next?.dataset.dragProject);
  return position < 0 ? 0 : position - order.indexOf(name);
}

export function installProjectDrag({ list, enabled, config, call, refresh, notice, revision }) {
  let drag, indicator, pending = false;
  function clearIndicator() {
    if (indicator) delete indicator.dataset.projectDropEdge;
    indicator = undefined;
  }
  function reset() { clearIndicator(); drag = undefined; }
  list.addEventListener("dragstart", event => {
    reset();
    const source = event.target.closest("h2[data-drag-project]");
    if (!source) return;
    const order = orderedProjectNames(config());
    if (pending || !enabled() || !order.includes(source.dataset.dragProject)) {
      event.preventDefault();
      return;
    }
    drag = { source, order, revision: revision(), slots: [...list.querySelectorAll(slotSelector)] };
    event.dataTransfer.setData(transferType, source.dataset.dragProject);
    event.dataTransfer.effectAllowed = "move";
  });
  function destination(event) {
    if (!drag || !enabled() || drag.revision !== revision() || !list.contains(drag.source) || !event.dataTransfer.types.includes(transferType)) return;
    const target = event.target.closest(slotSelector) || event.target.closest(".folder-action-header")?.querySelector("h2,h3");
    const index = drag.slots.indexOf(target);
    if (index < 0 || target === drag.source) return;
    const material = target.closest(".folder-action-header") || target;
    const box = material.getBoundingClientRect();
    const after = event.clientY >= box.top + box.height / 2;
    const delta = moveDelta(drag.slots, drag.source, index + Number(after), drag.order);
    if (delta) return { material, delta, edge: after ? "after" : "before" };
  }
  list.addEventListener("dragover", event => {
    const dest = destination(event);
    if (indicator !== dest?.material) clearIndicator();
    if (!dest) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    indicator = dest.material;
    indicator.dataset.projectDropEdge = dest.edge;
  });
  list.addEventListener("dragleave", event => {
    if (indicator?.contains(event.target) && !indicator.contains(event.relatedTarget)) clearIndicator();
  });
  list.addEventListener("dragend", reset);
  list.addEventListener("drop", async event => {
    const dest = destination(event);
    const current = drag;
    reset();
    if (!dest) return;
    const name = current.source.dataset.dragProject;
    if (event.dataTransfer.getData(transferType) !== name ||
        JSON.stringify(orderedProjectNames(config())) !== JSON.stringify(current.order)) return;
    event.preventDefault();
    pending = true;
    try {
      for (let step = 0; step < Math.abs(dest.delta); step++) {
        if (!enabled()) break;
        await call("MoveProject", { name, delta: Math.sign(dest.delta) });
      }
    } catch (error) { notice(String(error)); }
    finally {
      try { await refresh(); } finally { pending = false; }
    }
  });
}
