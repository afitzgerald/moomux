import "./mac-toolbar.css";

export function installDesktopToolbar($, refreshWorkspace, macDesktop) {
  const sidebar = $("sessions").closest("aside");
  const leading = sidebar.querySelector("header");
  const detail = $("title").closest("header");
  const usage = $("agent-usage");
  const usageSummary = usage.querySelector("summary");
  const usageDetail = $("usage-detail");
  usageDetail.popover = "auto";
  usage.addEventListener("toggle", () => {
    if (usage.open && !usage.hidden) {
      usageDetail.showPopover();
    } else if (usageDetail.matches(":popover-open")) {
      usageDetail.hidePopover();
    }
  });
  usageDetail.addEventListener("toggle", () => {
    if (!usageDetail.matches(":popover-open")) usage.open = false;
  });
  const wide = matchMedia("(min-width: 651px)");
  // Only the Mac overlays its native window controls on the workspace.
  if (macDesktop) leading.dataset.tauriDragRegion = detail.dataset.tauriDragRegion = "";
  leading.querySelector("strong").hidden = true;

  const toggle = document.createElement("button");
  toggle.id = "mac-toggle-sidebar";
  toggle.title = "Toggle session sidebar";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-controls", "sessions");
  const group = document.createElement("div");
  group.className = "mac-toolbar-actions";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Workspace actions");
  const terminalActions = document.createElement("div");
  terminalActions.className = "mac-toolbar-terminal-actions";
  terminalActions.setAttribute("role", "group");
  terminalActions.setAttribute("aria-label", "Terminal actions");
  // Chat comes last: the group is right-aligned, so the switch stays put when
  // chat hides Detach and Info.
  terminalActions.append($("desktop-changes-open"), $("detach"), $("terminal-info"), $("view-toggle"));
  for (const id of ["new", "computer"]) $(id).title = $(id).getAttribute("aria-label");
  const more = document.createElement("button");
  more.id = "mac-workspace-options";
  more.title = "Workspace options";
  more.setAttribute("aria-label", more.title);
  const refresh = document.createElement("button");
  refresh.id = "mac-refresh";
  refresh.title = "Refresh";
  refresh.setAttribute("aria-label", refresh.title);
  refresh.onclick = async () => {
    if (refresh.hasAttribute("aria-busy")) return;
    refresh.setAttribute("aria-busy", "true");
    try { await refreshWorkspace(refresh); }
    finally { refresh.removeAttribute("aria-busy"); }
  };
  const menu = document.createElement("div");
  menu.id = "mac-workspace-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", more.title);
  menu.append($("computer"), $("manage"), $("settings"), $("mac-notes-history"), $("recent-messages"), $("about"));
  // Browser previews have no system menu bar.
  const nativeMenu = macDesktop && !!window.moomuxNativeMacMenus;
  menu.hidden = nativeMenu;
  if (!nativeMenu) {
    more.popoverTargetElement = menu;
    menu.addEventListener("click", event => {
      if (!event.target.closest("button")) return;
      menu.hidePopover();
      more.focus();
    }, true);
    group.append(more);
  }
  document.body.append(menu);
  // A running write outranks everything else, like Swift's ConnectionBadge.
  const busyBadge = document.createElement("output");
  busyBadge.id = "mac-busy";
  busyBadge.hidden = true;
  busyBadge.innerHTML = '<span class="mac-spinner" aria-hidden="true"></span><span></span>';
  const running = [];
  const busy = label => {
    const job = { label };
    running.push(job);
    busyBadge.lastChild.textContent = label;
    busyBadge.hidden = false;
    return () => {
      running.splice(running.indexOf(job), 1);
      busyBadge.hidden = !running.length;
      if (running.length) busyBadge.lastChild.textContent = running.at(-1).label;
    };
  };
  group.append(busyBadge, $("new"), $("lens-control"), $("archived").closest("label"), refresh);

  function positionPopovers() {
    positionPopover(usageDetail, usageSummary, 6);
    positionPopover(menu, more, 4);
  }
  const popoverResize = new ResizeObserver(positionPopovers);
  for (const popover of [usageDetail, menu]) {
    popover.addEventListener("toggle", positionPopovers);
    popoverResize.observe(popover);
  }
  popoverResize.observe(usageSummary);
  window.addEventListener("resize", positionPopovers);

  function arrangeUsage() {
    const header = wide.matches || document.body.classList.contains("selected") ? detail : leading;
    if (usage.parentElement === header) return;
    usage.open = false;
    header.insertBefore(usage, header === group.parentElement ? group : terminalActions);
  }

  let collapsed = false;
  function arrange() {
    const focused = document.activeElement;
    const hidden = wide.matches && collapsed;
    document.documentElement.classList.toggle("mac-sidebar-hidden", hidden);
    toggle.hidden = !wide.matches;
    toggle.setAttribute("aria-expanded", String(!hidden));
    if (hidden) detail.prepend(toggle);
    else leading.append(toggle);
    const workspaceHeader = wide.matches || (!macDesktop && document.body.classList.contains("selected")) ? detail : leading;
    const terminalParent = workspaceHeader === detail ? group : detail;
    if (group.parentElement !== workspaceHeader) workspaceHeader.append(group);
    if (terminalActions.parentElement !== terminalParent) terminalParent.append(terminalActions);
    arrangeUsage();
    if ((group.contains(focused) || terminalActions.contains(focused)) &&
        focused !== document.activeElement) focused.focus();
  }
  function toggleSidebar() {
    if (!wide.matches) return;
    collapsed = !collapsed;
    arrange();
  }
  toggle.onclick = () => {
    toggleSidebar();
    toggle.focus();
  };
  wide.addEventListener("change", arrange);
  new MutationObserver(macDesktop ? arrangeUsage : arrange).observe(document.body, {
    attributes: true, attributeFilter: ["class"],
  });
  arrange();
  return { toggleSidebar, busy,
    showSidebar() { if (collapsed) { collapsed = false; arrange(); } } };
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
