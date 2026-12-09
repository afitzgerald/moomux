import { shallowReactive } from "vue";
import { store } from "./store.js";

// The Mac toolbar's moving parts. MacToolbar.vue and AgentUsage.vue place themselves from `layout`.
const wide = matchMedia("(min-width: 651px)");
export const layout = shallowReactive({ wide: wide.matches, selected: document.body.classList.contains("selected") });
// MacToolbar.vue hands focus back when crossing the width moves the terminal actions (Vue teleports).
wide.addEventListener("change", () => { layout.wide = wide.matches; });
new MutationObserver(() => { layout.selected = document.body.classList.contains("selected"); })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

export function toggleSidebar() {
  if (layout.wide) store.sidebarCollapsed = !store.sidebarCollapsed;
}
export const showSidebar = () => { store.sidebarCollapsed = false; };

// A running write outranks everything else, like Swift's ConnectionBadge. Returns the function that ends it.
export function busy(label) {
  const job = { label };
  store.busy = [...store.busy, job];
  return () => { store.busy = store.busy.filter(running => running !== job); };
}

// Keeps a top-layer popover under its trigger, flipping above when there is no room below.
export function anchorPopover(popover, trigger, gap) {
  const place = () => positionPopover(popover, trigger, gap);
  const resize = new ResizeObserver(place);
  resize.observe(popover);
  resize.observe(trigger);
  popover.addEventListener("toggle", place);
  window.addEventListener("resize", place);
  return () => {
    resize.disconnect();
    popover.removeEventListener("toggle", place);
    window.removeEventListener("resize", place);
  };
}

function positionPopover(popover, trigger, gap) {
  if (!popover.matches(":popover-open")) return;
  const edge = 8;
  const anchor = trigger.getBoundingClientRect();
  const width = popover.offsetWidth;
  const height = popover.scrollHeight + popover.offsetHeight - popover.clientHeight;
  const below = innerHeight - anchor.bottom - gap - edge;
  const above = anchor.top - gap - edge;
  const flip = height > below && above > below;
  const center = anchor.left + (anchor.width - width) / 2;
  const left = Math.max(edge, Math.min(center, innerWidth - width - edge));
  popover.style.setProperty("--toolbar-popover-left", `${left}px`);
  popover.style.setProperty("--toolbar-popover-top", flip ? "auto" : `${anchor.bottom + gap}px`);
  popover.style.setProperty("--toolbar-popover-bottom", flip ? `${innerHeight - anchor.top + gap}px` : "auto");
  popover.style.setProperty("--toolbar-popover-height", `${Math.max(0, flip ? above : below)}px`);
}
