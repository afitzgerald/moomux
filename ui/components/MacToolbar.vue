<template>
  <!-- Render this before the sidebar and detail markup: the buttons they teleport in resolve their targets after these.
       Sidebar.vue adds the refresh button and App.vue the terminal actions, so the group reads: options, busy, new, filters, refresh, terminal. -->
  <!-- The sidebar's own icon row: find, settings and collapse, beside the window controls. Collapsed, the
       sidebar is a rail and keeps the toggle; the name stays, aria-expanded says which way it goes. -->
  <Teleport to="main > aside > header" defer>
    <div class="mac-sidebar-actions" role="group" aria-label="Sidebar actions" :hidden="!layout.wide">
      <button id="mac-sidebar-find" type="button" title="Find a session" aria-label="Find a session" aria-controls="search"
        :aria-expanded="String(store.searchShown)" @click="store.focusSearch?.()"></button>
      <button id="mac-sidebar-settings" type="button" title="Settings" aria-label="Settings" @click="store.openSettings?.()"></button>
      <button id="mac-toggle-sidebar" ref="toggle" type="button" :title="hidden ? 'Show session sidebar' : 'Collapse session sidebar'"
        aria-label="Toggle session sidebar" aria-controls="sessions" :aria-expanded="String(!hidden)" @click="onToggle"></button>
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
import { anchorPopover, installSidebarShelf, layout, toggleSidebar } from "../mac-toolbar.js";

const nativeMenu = macDesktop && !!window.moomuxNativeMacMenus;
const toggle = useTemplateRef("toggle");
const menu = useTemplateRef("menu");
const more = useTemplateRef("more");
const hidden = computed(() => layout.wide && store.sidebarCollapsed);
// Only the Mac overlays its native window controls on the workspace.
const workspaceHeader = computed(() => layout.wide || (!macDesktop && layout.selected) ? "#detail > header" : "main > aside > header");

watch(hidden, collapsed => document.documentElement.classList.toggle("mac-sidebar-rail", collapsed), { immediate: true, flush: "sync" });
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
