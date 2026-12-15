<template>
  <!-- Render this before the sidebar and detail markup: the buttons they teleport in resolve their targets after these.
       Sidebar.vue adds the refresh button and App.vue the terminal actions, so the group reads: options, busy, new, filters, refresh, terminal. -->
  <!-- The sidebar's own icon row: find and collapse, beside the window controls. Collapsed, the
       sidebar is hidden and the row moves to the workspace header; the name stays, aria-expanded says which way it goes. -->
  <Teleport :to="actionsTarget" defer>
    <div class="mac-sidebar-actions" role="group" aria-label="Sidebar actions" :hidden="!layout.wide">
      <button id="mac-sidebar-find" type="button" title="Find a session" aria-label="Find a session" aria-controls="search"
        :aria-expanded="String(store.searchShown)" @click="store.toggleSearch?.()"></button>
      <button id="mac-toggle-sidebar" ref="toggle" type="button" :title="hidden ? 'Show session sidebar' : 'Collapse session sidebar'"
        aria-label="Toggle session sidebar" aria-controls="sessions" :aria-expanded="String(!hidden)" @click="onToggle"></button>
    </div>
  </Teleport>
  <!-- The selected session's state and name, centred in the workspace toolbar. -->
  <Teleport to="#detail > header" defer>
    <div v-if="current && layout.wide" class="mac-session-pill" role="group" aria-label="Selected session"
      :title="`${current.name}: ${current.stateHelp || current.state}`">
      <span :class="['agent-state', `state-${current.state}`]" role="img" :aria-label="current.state">
        <svg viewBox="0 0 16 16" aria-hidden="true"><use :href="`#glyph-${current.state}`" /></svg>
      </span>
      <span class="mac-session-pill-name">{{ current.name }}</span>
      <!-- The ticket and pull request the session's row carries; the list keeps the rest (protected, changes, unpushed, archived). -->
      <component :is="clickable(badge) ? 'button' : 'span'" v-for="(badge, i) in pillBadges" :key="i" :type="clickable(badge) ? 'button' : null"
        :class="['row-badge', badge.tone]" :title="badge.title + (clickable(badge) ? ' — click to open' : '')"
        :aria-label="badge.label || badge.title" @click="clickable(badge) && openBadge($event, badge)">
        <svg v-if="badge.symbol" viewBox="0 0 16 16" aria-hidden="true" :class="{ filled: filledSymbols.includes(badge.symbol) }"><path :d="symbols[badge.symbol]" /></svg>
        <template v-else>{{ badge.text }}</template>
      </component>
    </div>
  </Teleport>
  <Teleport :to="workspaceHeader" defer>
    <div class="mac-toolbar-actions" role="group" aria-label="Workspace actions">
      <button v-if="!nativeMenu" id="mac-workspace-options" ref="more" title="Workspace options" aria-label="Workspace options"
        popovertarget="mac-workspace-menu"></button>
      <output id="mac-busy" :hidden="!store.busy.length"><span class="mac-spinner" aria-hidden="true"></span><span>{{ store.busy.at(-1)?.label }}</span></output>
    </div>
  </Teleport>
  <!-- Browser previews have no system menu bar, so only they show this menu. -->
  <div id="mac-workspace-menu" ref="menu" popover="auto" role="group" aria-label="Workspace options" :hidden="nativeMenu"
    @click.capture="onMenuClick"></div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from "vue";
import { macDesktop } from "../platform.js";
import { store } from "../store.js";
import { filledSymbols, symbols } from "../session-badges.js";
import { anchorPopover, installSidebarShelf, layout, toggleSidebar } from "../mac-toolbar.js";

const nativeMenu = macDesktop && !!window.moomuxNativeMacMenus;
// The native menu has Detach from tmux and Refresh (Session), so the toolbar's buttons for them go (mac-toolbar.css). app.js still clicks them.
document.documentElement.classList.toggle("native-mac-menu", nativeMenu);
const toggle = useTemplateRef("toggle");
const menu = useTemplateRef("menu");
const more = useTemplateRef("more");
// The selected session's state and name show in the toolbar pill.
const current = computed(() => store.selectedRow);
const pillBadges = computed(() => current.value?.badges.filter(badge => badge.kind === "ticket" || badge.kind === "pr") ?? []);
const clickable = badge => !!badge.url && !!store.rowActions?.openTag;
function openBadge(event, badge) {
  event.stopPropagation();
  if (!event.ctrlKey) store.rowActions.openTag(badge.url);
}
const hidden = computed(() => layout.wide && store.sidebarCollapsed);
// With the sidebar collapsed the icon row has no sidebar to sit in, so it sits beside the workspace title. The shelf opens
// below that toolbar (sidebar-rail.css), so the row stays put when it does.
// The Rail keeps the row, as a column at the top of its icons.
const actionsTarget = computed(() => hidden.value && !store.sidebarRail ? "#detail > header" : "main > aside > header");
// Only the Mac overlays its native window controls on the workspace.
const workspaceHeader = computed(() => layout.wide || (!macDesktop && layout.selected) ? "#detail > header" : "main > aside > header");

watch(hidden, collapsed => document.documentElement.classList.toggle("mac-sidebar-rail", collapsed), { immediate: true, flush: "sync" });
// The Rail style: collapsed, the sidebar keeps a column of icons (sidebar-rail.css).
watch(() => hidden.value && store.sidebarRail, icons => document.documentElement.classList.toggle("mac-sidebar-icons", icons), { immediate: true, flush: "sync" });
onMounted(() => installSidebarShelf(document.querySelector("main > aside")));

// Moving a node blurs it. Put focus back on the toolbar control that held it. This runs synchronously,
// before any component re-renders and moves nodes.
watch([workspaceHeader, hidden, () => layout.wide], () => {
  const focused = document.activeElement;
  // The first tick can run before the render that moves the nodes is queued, so wait for the next flush too.
  nextTick(() => nextTick(() => {
    if (focused !== document.activeElement && focused.isConnected &&
        focused.closest(".mac-toolbar-actions, .mac-toolbar-terminal-actions")) focused.focus({ preventScroll: true });
  }));
}, { flush: "sync" });

function onToggle() {
  toggleSidebar();
  nextTick(() => toggle.value.focus());
}
function onMenuClick(event) {
  if (!event.target.closest("button")) return;
  menu.value.hidePopover();
  more.value?.focus();
}

let stopAnchor;
watch(more, button => {
  stopAnchor?.();
  stopAnchor = button && anchorPopover(menu.value, button, 4);
}, { flush: "post" });
onUnmounted(() => stopAnchor?.());
</script>
