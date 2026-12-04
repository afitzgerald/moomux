export function installSidebarResize(sidebar) {
  const main = sidebar.parentElement;
  const grip = document.createElement("div");
  grip.className = "sidebar-divider";
  grip.tabIndex = 0;
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-label", "Session sidebar width");
  grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-controls", "sessions");
  grip.setAttribute("aria-valuemin", "240");
  sidebar.append(grip);

  let preferred, drag;
  const right = () => document.documentElement.classList.contains("sidebar-right");
  // Leave the detail at least the space it had at the narrowest split layout.
  const maximum = () => Math.min(main.clientWidth - 411, right() ? 520 : Infinity);
  const bounded = width => Math.max(240, Math.min(maximum(), width));
  function update() {
    if (!grip.getClientRects().length) return;
    if (preferred !== undefined) main.style.setProperty("--sidebar-width", `${bounded(preferred)}px`);
    const width = Math.round(sidebar.getBoundingClientRect().width);
    grip.setAttribute("aria-valuenow", String(width));
    grip.setAttribute("aria-valuetext", `${width} points`);
    grip.setAttribute("aria-valuemax", String(maximum()));
  }
  function resize(width) {
    preferred = bounded(width);
    update();
  }
  grip.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    drag = { id: event.pointerId, x: event.clientX, width: sidebar.getBoundingClientRect().width };
    grip.setPointerCapture(event.pointerId);
    grip.focus();
    event.preventDefault();
  };
  grip.onpointermove = event => {
    if (drag?.id === event.pointerId) resize(drag.width + (event.clientX - drag.x) * (right() ? -1 : 1));
  };
  grip.onlostpointercapture = () => { drag = undefined; };
  grip.onkeydown = event => {
    const direction = right() ? -1 : 1;
    const width = sidebar.getBoundingClientRect().width;
    switch (event.key) {
      case "ArrowLeft": resize(width - 10 * direction); break;
      case "ArrowRight": resize(width + 10 * direction); break;
      case "Home": resize(240); break;
      case "End": resize(maximum()); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  new ResizeObserver(update).observe(main);
  return update;
}
