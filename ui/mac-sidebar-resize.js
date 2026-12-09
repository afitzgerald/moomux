import { bindSeparator } from "glass-controls";

// The divider element is rendered by Sidebar.vue; this adds the pointer and keyboard resizing.
export function installSidebarResize(sidebar) {
  const main = sidebar.parentElement;
  const grip = sidebar.querySelector(".sidebar-divider");

  let preferred;
  const right = () => document.documentElement.classList.contains("sidebar-right");
  // Leave the detail at least the space it had at the narrowest split layout.
  const maximum = () => Math.min(main.clientWidth - 411, right() ? 520 : Infinity);
  const apply = () => {
    if (preferred !== undefined) main.style.setProperty("--sidebar-width", `${Math.max(240, Math.min(maximum(), preferred))}px`);
  };
  const sync = bindSeparator(grip, {
    get: () => sidebar.getBoundingClientRect().width,
    set: width => { preferred = width; apply(); },
    min: 240, max: maximum,
    direction: () => right() ? -1 : 1,
    valueText: width => `${width} points`,
  });
  // Keep handled keys away from the app's shortcuts.
  grip.addEventListener("keydown", event => { if (event.defaultPrevented) event.stopPropagation(); });
  function update() {
    if (!grip.getClientRects().length) return;
    apply();
    sync();
  }
  new ResizeObserver(update).observe(main);
  return update;
}
