import { shallowReactive, watch } from "vue";
import { bindCompactSidebar } from "glass-controls";
import { store } from "./store.js";

// The Mac toolbar's moving parts. MacToolbar.vue and AgentUsage.vue place themselves from `layout`.
const wide = matchMedia("(min-width: 651px)");
// Find can arrive before the resize notification updates the existing query.
export const wideNow = () => matchMedia(wide.media).matches;
export const layout = shallowReactive({ wide: wide.matches, selected: document.body.classList.contains("selected") });
// MacToolbar.vue hands focus back when crossing the width moves the terminal actions (Vue teleports).
wide.addEventListener("change", () => { layout.wide = wide.matches; });
new MutationObserver(() => { layout.selected = document.body.classList.contains("selected"); })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

// Collapsed, the sidebar shrinks to an invisible edge strip (sidebar-rail.css) that opens a shelf on hover.
// Settings picks the style and it survives a relaunch; the toggle only shows or hides the list for now.
// The column changes width at once: sliding it dragged the workspace title in from the window's edge.
store.sidebarCollapsed = store.sidebarStyle;
// Collapsed, the sidebar is either the Shelf (an edge strip) or the Rail (Sessions, Settings and a status button).
export function setSidebarStyle(next, rail = store.sidebarRail) {
  store.sidebarStyle = next;
  store.sidebarRail = rail;
  try {
    localStorage.setItem("sidebarCollapsed", String(next));
    localStorage.setItem("sidebarRail", String(rail));
  } catch { /* storage off */ }
  setCollapsed(next);
}
// The Rail can open the full list as a shelf while a mouse rests on it.
export function setSidebarRailHover(on) {
  store.sidebarRailHover = on;
  try { localStorage.setItem("sidebarRailHover", String(on)); } catch { /* storage off */ }
}
function setCollapsed(next) {
  if (store.sidebarCollapsed === next) return;
  store.sidebarCollapsed = next;
}
export function toggleSidebar() {
  if (layout.wide) setCollapsed(!store.sidebarCollapsed);
}
export const showSidebar = () => setCollapsed(false);

// glass-controls' compact sidebar: collapsed, the sidebar carries data-compact, and a mouse resting on the
// rail opens the full list over the workspace as a shelf (data-shelf), unless Settings turns that off.
// The delay is read on each hover, so a change in Settings applies at once.
export function installSidebarShelf(aside) {
  const root = document.documentElement;
  // A row's context menu opens in the page's top layer, outside the sidebar: the shelf stays while one is open.
  const menuOpen = () => !!document.querySelector(".pilot-row-menu");
  const shelfWidth = () => parseFloat(getComputedStyle(aside.closest("main")).getPropertyValue("--sidebar-width")) || 300;
  const { sync } = bindCompactSidebar(aside, {
    compact: () => layout.wide && store.sidebarCollapsed,
    // The Rail keeps its icons in view; it opens the shelf only when Settings asks for it.
    enabled: () => !store.sidebarRail || store.sidebarRailHover,
    hold: menuOpen,
    // The edge strip is only a few points wide, so a fast pointer overshoots it, or heads for it from within the shelf's width.
    edge: { reach: shelfWidth, side: () => root.classList.contains("sidebar-right") ? "end" : "start" },
  });
  watch(() => [layout.wide, store.sidebarCollapsed, store.sidebarRail, store.sidebarRailHover], sync, { flush: "sync" });
}

// A running write outranks everything else, like Swift's ConnectionBadge. Returns the function that ends it.
export function busy(label) {
  const job = { label };
  store.busy = [...store.busy, job];
  return () => { store.busy = store.busy.filter(running => running !== job); };
}

// Keeps a top-layer popover under its trigger, flipping above when there is no room below.
// `beside` opens it next to the trigger instead of under it, bottoms aligned: the Rail's footer buttons stack, so a
// popover under one would cover the next.
export function anchorPopover(popover, trigger, gap, { beside = false } = {}) {
  const place = () => (beside ? positionBeside : positionPopover)(popover, trigger, gap);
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

function positionBeside(popover, trigger, gap) {
  if (!popover.matches(":popover-open")) return;
  const edge = 8;
  const anchor = trigger.getBoundingClientRect();
  const width = popover.offsetWidth;
  const height = popover.scrollHeight + popover.offsetHeight - popover.clientHeight;
  // Towards the workspace: right of a sidebar on the left, left of one on the right.
  const after = anchor.right + gap, before = anchor.left - gap - width;
  const left = after + width + edge <= innerWidth || before < edge ? after : before;
  const top = Math.max(edge, Math.min(anchor.bottom - height, innerHeight - height - edge));
  popover.style.setProperty("--toolbar-popover-left", `${Math.max(edge, left)}px`);
  popover.style.setProperty("--toolbar-popover-top", `${top}px`);
  popover.style.setProperty("--toolbar-popover-bottom", "auto");
  popover.style.setProperty("--toolbar-popover-height", `${innerHeight - top - edge}px`);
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
