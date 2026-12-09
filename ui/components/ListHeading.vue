<template>
  <Wrap :tag="wrapped && 'div'" :bind="{ class: 'folder-action-header', 'data-kind': desktop ? kind : undefined, onContextmenu: openMenu }">
    <component :is="tag" :draggable="draggable ? String(desktop && list.online) : undefined" :data-drag-project="draggable ? name : undefined">
      <button v-if="supportsLenses" class="list-disclosure" :data-fold-key="JSON.stringify([kind, project, name])" :aria-label="name"
        :aria-expanded="String(!folded)" :data-count="folded ? count : undefined"
        :aria-description="folded ? `${count} ${count === 1 ? 'session' : 'sessions'} hidden` : undefined"
        :disabled="!list.online || list.searching || (list.pending && kind !== 'subheader')"
        @click="store.rowActions.toggle(kind, name, project, !folded)">
        <!-- Flat children, no fragments: the heading's text node stays the button's last child. -->
        <span v-if="kind === 'folder'" class="folder-icon" aria-hidden="true"></span>
        <span v-if="kind === 'folder'"><span v-if="emoji" class="project-emoji" aria-hidden="true">{{ emoji }}</span>{{ name }}</span>
        <span v-if="kind !== 'folder' && emoji" class="project-emoji" aria-hidden="true">{{ emoji }}</span>{{ kind === "folder" ? "" : name }}
      </button>
      <template v-else><span v-if="emoji" class="project-emoji" aria-hidden="true">{{ emoji }}</span>{{ name }}</template>
    </component>
    <template v-if="wrapped">
      <!-- A project header opens New Folder straight away, so it shows that, not a menu glyph. -->
      <button :class="['folder-more', { 'folder-new': kind === 'project' }]" aria-haspopup="dialog"
        :aria-label="kind === 'project' ? 'New Folder…' : `Folder actions for ${name}`"
        :title="kind === 'project' ? 'New Folder…' : undefined" :disabled="!list.actionable"
        @click="openMenu">{{ kind === "project" ? "" : "⋯" }}</button>
      <button v-if="draggable && phoneClient && list.online" type="button" class="phone-reorder-handle" :aria-label="`Reorder ${name}`"></button>
    </template>
  </Wrap>
</template>

<script setup>
import { computed } from "vue";
import { desktop, phoneClient } from "../platform.js";
import { store } from "../store.js";
import { api } from "./FolderControls.vue";
import Wrap from "./Wrap.js";

// A project or folder header (h2), or the project/folder run header inside a group (h3).
const props = defineProps({
  tag: String, kind: String, name: String, project: String, folded: Boolean, count: Number, emoji: String,
});
const supportsLenses = desktop || phoneClient;
const list = computed(() => store.list);
const wrapped = computed(() => supportsLenses && props.kind !== "subheader");
// Only a project heading drags to reorder.
const draggable = computed(() => supportsLenses && props.kind === "project" && props.tag === "h2");
function openMenu(event) {
  event.preventDefault();
  api.open(props.kind, props.name, props.project);
}
</script>
