import { shallowReactive, watch } from "vue";
import { bindCompactSidebar } from "glass-controls";
import { store } from "./store.js";

// The Mac toolbar's moving parts. MacToolbar.vue and AgentUsage.vue place themselves from `layout`.
const wide = matchMedia("(min-width: 651px)");
export const wideNow = () => wide.matches;
export const layout = shallowReactive({ wide: wide.matches, selected: document.body.classList.contains("selected") });
// MacToolbar.vue hands focus back when crossing the width moves the terminal actions (Vue teleports).
wide.addEventListener("change", () => { layout.wide = wide.matches; });
new MutationObserver(() => { layout.selected = document.body.classList.contains("selected"); })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

// Collapsed, the sidebar shrinks to an invisible edge strip (sidebar-rail.css) that opens a shelf on hover.
// Settings picks the style and it survives a relaunch; the toggle only shows or hides the list for now.
// The column changes width at once: sliding it dragged the workspace title in from the window's edge.
store.sidebarCollapsed = store.sidebarStyle;
export function setSidebarStyle(next) {
  store.sidebarStyle = next;
  try { localStorage.setItem("sidebarCollapsed", String(next)); } catch { /* storage off */ }
  setCollapsed(next);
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
  // A row's context menu opens in the page's top layer, outside the sidebar, so reaching for it would leave the
  // sidebar and close the shelf out from under the menu. The shelf stays while a menu is open and closes at the first
  // mouse move elsewhere once it is gone. This capture listener runs before glass-controls' own pointerleave one.
  const menuOpen = () => !!document.querySelector(".pilot-row-menu");
  let held = false;
  aside.addEventListener("pointerleave", event => {
    if (event.pointerType !== "mouse" || !menuOpen()) return;
    held = true;
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener("pointermove", event => {
    if (!held || event.pointerType !== "mouse" || menuOpen()) return;
    held = false;
    if (!aside.contains(event.target)) aside.removeAttribute("data-shelf");
  });
  const { sync } = bindCompactSidebar(aside, {
    compact: () => layout.wide && store.sidebarCollapsed,
    enabled: () => store.sidebarShelf,
    delay: () => store.shelfDelayMs,
  });
  watch(() => [layout.wide, store.sidebarCollapsed, store.sidebarShelf], sync, { flush: "sync" });

  // A mouse that leaves the window across the sidebar's edge opens the shelf too: the strip there is only a few
  // points wide, and a fast pointer can overshoot it. glass-controls closes the shelf once the pointer has rested on it
  // and left; one that never comes back to it is closed by the first move elsewhere.
  let overshot = false; // the shelf is open because of this code, not a hover glass-controls saw
  const root = document.documentElement;
  root.addEventListener("mouseleave", event => {
    const edge = root.classList.contains("sidebar-right") ? event.clientX >= innerWidth - 4 : event.clientX <= 4;
    if (!edge || !aside.hasAttribute("data-compact") || !store.sidebarShelf || aside.hasAttribute("data-shelf")) return;
    overshot = true;
    aside.setAttribute("data-shelf", "");
  });
  const shelfWidth = () => parseFloat(getComputedStyle(aside.closest("main")).getPropertyValue("--sidebar-width")) || 300;
  document.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    // A shelf opened from here closes at the first move to anywhere outside it; glass-controls only closes one it saw the pointer enter.
    if (overshot) {
      if (!aside.hasAttribute("data-shelf")) overshot = false;
      else if (!aside.contains(event.target) && !menuOpen()) { overshot = false; aside.removeAttribute("data-shelf"); }
      return;
    }
    // A mouse heading for the sidebar's edge, within the shelf's width of it, opens the shelf before it arrives.
    // A held button is a drag (a selection, a resize), which leaves it shut.
    if (event.buttons || !aside.hasAttribute("data-compact") || !store.sidebarShelf || aside.hasAttribute("data-shelf")) return;
    const right = root.classList.contains("sidebar-right");
    const toward = right ? event.movementX > 2 : event.movementX < -2;
    const inside = right ? event.clientX >= innerWidth - shelfWidth() : event.clientX <= shelfWidth();
    if (toward && inside) {
      overshot = true;
      aside.setAttribute("data-shelf", "");
    }
  });
}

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
