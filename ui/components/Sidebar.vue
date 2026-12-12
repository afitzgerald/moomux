<template>
  <aside :class="asideClass">
    <template v-if="phoneListToolbar">
      <header>
        <button id="phone-list-menu" ref="menu" class="chrome-glass-button" aria-label="List options" popovertarget="phone-list-options"></button>
        <strong>Moomux</strong>
        <button id="computer" aria-label="Choose computer" aria-haspopup="menu" popovertarget="phone-computer-menu"><span id="phone-computer-title">{{ store.computerTitle }}</span></button>
        <div class="phone-trailing chrome-glass-button">
          <AgentUsage />
          <button id="phone-select-done" :hidden="!store.batch.active" :disabled="store.batch.busy" @click="store.batch.on.toggle">Done</button>
        </div>
        <div id="phone-list-options" ref="options" popover="auto" role="group" aria-label="List options" @beforetoggle="placeOptions" @change="closeOptions">
          <label id="lens-control"><input id="folder-first" type="checkbox" :disabled="store.list.lensDisabled" :checked="store.list.lensChecked" @change="store.folderFirst = $event.target.checked"> Group by Folder</label>
          <label class="settings-row"><input id="folder-projects" type="checkbox" v-model="store.folderProjects" :disabled="store.list.folderProjectsDisabled"> Projects in Folders</label>
          <label><input id="archived" type="checkbox" v-model="store.archived"> Archived Only</label>
          <button class="phone-select-sessions" aria-label="Select Sessions" :aria-pressed="String(store.batch.active)" :disabled="store.batch.disabled" :hidden="store.batch.active" @click="store.batch.on.toggle">Select Sessions</button>
          <button id="settings" aria-haspopup="dialog">Settings…</button>
          <button aria-haspopup="dialog" @click="showNotes">What’s New</button>
          <span ref="refreshSlot"></span>
          <button id="recent-messages" type="button" aria-haspopup="dialog" @click="closeOptions">Recent Messages…</button>
          <button id="help-link" type="button" @click="closeOptions">Help</button>
          <button id="report-issue" type="button" @click="closeOptions">Report an Issue…</button>
          <button id="about" aria-haspopup="dialog" @click="store.aboutOpen = true">About…</button>
        </div>
      </header>
      <button id="phone-connection" :class="{ connecting: store.connection === 'Connecting' }" :aria-label="store.connection" aria-describedby="status"
        aria-controls="status" :aria-expanded="String(store.statusShown)" :hidden="store.connection === 'Connected' || store.connection === 'No computer'"
        @click="store.statusShown = !store.statusShown">{{ store.connection === "Connecting" ? "" : "⚠ Connection issue" }}</button>
      <footer>
        <span id="status" role="status"><span v-if="store.status.host" :class="store.status.link ? 'connection-host' : null">{{ store.status.host }}</span>{{ store.status.text }}</span>
        <button id="mac-notes-history" aria-haspopup="dialog" hidden @click="openNotesHistory">What’s New</button>
      </footer>
      <ListState />
      <div id="phone-pull-refresh" aria-hidden="true" :style="{ height: `${store.pullHint.height}px`, lineHeight: store.pullHint.height ? `${store.pullHint.height}px` : null, overflow: 'hidden', textAlign: 'center', fontSize: '.85em', opacity: '.7' }">{{ store.pullHint.text }}</div>
      <!-- A visible sign that Archived Only is on; the Mac tints its toolbar button instead. -->
      <button id="phone-archived-chip" aria-label="Archived Only is on. Turn off" :hidden="!store.archived" @click="clearArchived">Archived ✕</button>
      <SessionList />
      <p id="core-update" :hidden="!store.notes.update">{{ store.notes.update }}</p>
      <AppUpdate />
      <div class="filters">
        <input id="search" type="search" placeholder="Search names" aria-label="Find a session" v-model="store.search">
        <button id="new" class="chrome-glass-button" disabled aria-label="New session">+</button>
      </div>
      <SessionBatch />
    </template>
    <template v-else>
      <!-- On the Mac the toolbar (MacToolbar.vue) takes these buttons into its groups and menu; elsewhere they stay put. -->
      <header :data-tauri-drag-region="macDesktop ? '' : null"><strong :hidden="desktop">Moomux</strong>
        <Teleport v-if="desktop" to="#mac-workspace-menu" defer>
          <button :disabled="store.batch.disabled" :aria-label="store.batch.active ? 'Finish selecting sessions' : 'Select sessions'"
            :title="store.batch.active ? 'Finish selecting sessions' : 'Select sessions'" :aria-pressed="String(store.batch.active)"
            @click="store.batch.on.toggle">{{ store.batch.active ? "Done" : "Select Sessions" }}</button>
        </Teleport>
        <Teleport to=".mac-toolbar-actions" :disabled="!desktop" defer>
          <button id="new" disabled aria-label="New session" :title="desktop ? 'New session' : null">New…</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="computer" aria-label="Choose computer" :title="desktop ? 'Choose computer' : null">Computer…</button>
        </Teleport>
        <!-- The detail header has the phone's copy. Declared here so the menu's DOM order is computer, Actions, Settings. -->
        <Teleport v-if="desktop" to="#mac-workspace-menu" defer>
          <button id="manage" aria-label="Actions…" title="Actions…" hidden><span class="header-label">Actions…</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12h.1m3.9 0h.1m3.9 0h.1"/></svg></button>
        </Teleport>
      </header>
      <div class="filters">
        <input id="search" type="search" placeholder="Find a session" aria-label="Find a session" v-model="store.search"
          @input="store.search && (store.searchShown = true)" @blur="searchLeft" @keydown.escape="searchEscape">
        <Teleport to=".mac-toolbar-actions" :disabled="!desktop" defer>
          <label id="lens-control" :hidden="!(desktop || phoneClient) || nativeMenu"><input id="folder-first" type="checkbox" :disabled="store.list.lensDisabled" :checked="store.list.lensChecked" @change="store.folderFirst = $event.target.checked"> Group by Folder</label>
        </Teleport>
        <Teleport to=".mac-toolbar-actions" :disabled="!desktop" defer>
          <label :hidden="nativeMenu"><input id="archived" type="checkbox" v-model="store.archived"> Archived Only</label>
        </Teleport>
        <Teleport v-if="desktop" to=".mac-toolbar-actions" defer>
          <span ref="refreshSlot"></span>
        </Teleport>
      </div>
      <ListState />
      <SessionBatch v-if="desktop" />
      <SessionList />
      <AgentUsage />
      <footer><span id="status" role="status"><span v-if="store.status.host" :class="store.status.link ? 'connection-host' : null">{{ store.status.host }}</span>{{ store.status.text }}</span>
        <button v-if="demoMode" id="demo-exit" type="button" @click="leaveDemo">Leave the demo</button>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="settings" aria-haspopup="dialog" hidden>Settings…</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="mac-notes-history" aria-haspopup="dialog" :hidden="!desktop" @click="openNotesHistory">What’s New</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="recent-messages" type="button" aria-haspopup="dialog" :hidden="!desktop">Recent Messages…</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="help-link" type="button" :hidden="!desktop">Moomux Help</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="report-issue" type="button" :hidden="!desktop">Report an Issue…</button>
        </Teleport>
        <Teleport to="#mac-workspace-menu" :disabled="!desktop" defer>
          <button id="about" aria-haspopup="dialog" :hidden="!(desktop || phoneClient)" @click="store.aboutOpen = true">About…</button>
        </Teleport>
      </footer>
      <ReleaseNotes />
      <div v-if="desktop" class="sidebar-divider" tabindex="0" role="separator" aria-label="Session sidebar width" aria-orientation="vertical" aria-controls="sessions" aria-valuemin="240"></div>
    </template>
  </aside>
</template>

<script setup>
import { computed, useTemplateRef, watch } from "vue";
import AppUpdate from "./AppUpdate.vue";
import { mountToolbarRefresh } from "glass-controls";
import { desktop, macDesktop, phoneClient, phoneListToolbar } from "../platform.js";
import { store } from "../store.js";
import { demoMode, leaveDemo } from "../demo-core.js";
import { openNotesHistory } from "../release-notes.js";
import AgentUsage from "./AgentUsage.vue";
import ListState from "./ListState.vue";
import SessionList from "./SessionList.vue";
import ReleaseNotes from "./ReleaseNotes.vue";
import SessionBatch from "./SessionBatch.vue";
import "../sidebar-rail.css";

// With the native Mac menu, Show Archived and Group by Folder live in its View menu, so their toolbar buttons go.
// The inputs stay: the menu clicks them.
const nativeMenu = macDesktop && !!window.moomuxNativeMacMenus;
const refreshSlot = useTemplateRef("refreshSlot");
const menu = useTemplateRef("menu");
const options = useTemplateRef("options");
watch(refreshSlot, slot => slot && mountToolbarRefresh(slot, phoneListToolbar
  ? { id: "phone-refresh", label: "Refresh Sessions", "aria-label": "Refresh Sessions", onClick: () => store.refreshWorkspace() }
  : { id: "mac-refresh", title: "Refresh", "aria-label": "Refresh", onClick: () => store.refreshWorkspace() }), { flush: "post" });

// The phone list's class: the project emoji, status line and select mode come from the store.
const asideClass = computed(() => phoneListToolbar ? ["phone-list", {
  "hide-project-emoji": !store.phoneEmoji, "show-status": store.statusShown, "selecting-sessions": store.batch.active }]
  // The desktop sidebar is glass-controls' compact sidebar: an edge strip that opens as a shelf on hover.
  : ["chrome-sidebar", { "show-search": store.searchShown }]);

// The desktop find box shows only while searching: Find or ⌘F opens it, and it hides once it is empty and
// focus has left it. It hides after a click completes, not on mousedown, so the list never moves under the pointer.
let pressing = false;
const hideIfIdle = () => {
  if (!store.search.trim() && document.activeElement?.id !== "search") store.searchShown = false;
};
if (desktop) {
  document.addEventListener("pointerdown", () => { pressing = true; }, true);
  document.addEventListener("pointerup", () => { pressing = false; setTimeout(hideIfIdle); }, true);
}
function searchLeft() { if (!pressing) hideIfIdle(); }
function searchEscape() {
  if (store.search) return;
  store.searchShown = false;
  document.getElementById("mac-sidebar-find")?.focus();
}
function placeOptions(event) {
  if (event.newState === "open") options.value.style.setProperty("--phone-list-menu-top", `${menu.value.getBoundingClientRect().bottom}px`);
}
function closeOptions() {
  options.value.hidePopover();
  menu.value.focus();
}
function showNotes() {
  options.value.hidePopover();
  const notes = document.getElementById("phone-notes");
  // Asked for from the menu, so show the notes rather than a closed summary.
  for (const panel of notes.querySelectorAll("details")) panel.open = true;
  notes.showModal();
}
// Toggle quietly: a bubbling change would close the list options and focus its menu button.
function clearArchived() {
  store.archived = false;
  document.getElementById("search").focus();
}
</script>
