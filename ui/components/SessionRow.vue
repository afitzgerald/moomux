<template>
  <Wrap :tag="grouped && 'div'" :bind="{ class: 'session-with-details' }">
    <component :is="linked ? 'div' : 'button'" :class="['row', { 'in-folder': inFolder }]" :tabindex="linked ? -1 : undefined"
      :draggable="supportsLenses && list.online ? 'true' : undefined" :data-session-id="supportsLenses && list.online ? row.id : undefined"
      v-bind="rowAria" @click="store.rowActions.click($event, row.id)" @dblclick="desktop && store.rowActions.dblclick($event, row.id)"
      @keydown="linked && rowKey($event)">
      <span v-if="supportsLenses" :class="['agent-state', `state-${row.state}`]" aria-hidden="true" :title="row.stateHelp">
        <svg viewBox="0 0 16 16"><use :href="`#glyph-${row.state}`" /></svg>
      </span>
      <span v-else :class="['dot', row.state]"></span>
      <component :is="linked ? 'button' : 'span'" class="name" v-bind="linked ? rowAria : null">{{ row.name }}</component>
      <span v-if="row.pinned" class="row-pin" title="Pinned"></span>
      <component :is="clickable(badge) ? 'button' : 'span'" v-for="(badge, i) in row.badges" :key="i"
        :class="['row-badge', badge.tone]" :title="badge.title + (clickable(badge) ? ' — click to open' : '')"
        :aria-label="badge.label || badge.title" @click="clickable(badge) && openBadge($event, badge)">
        <svg v-if="badge.symbol" viewBox="0 0 16 16" aria-hidden="true" :class="{ filled: filledSymbols.includes(badge.symbol) }"><path :d="symbols[badge.symbol]" /></svg>
        <template v-else>{{ badge.text }}</template>
      </component>
    </component>
    <template v-if="grouped">
      <button v-if="row.showDetails" class="row-details" :aria-label="`Details for ${row.name}`" @click="store.rowActions.details(row.id)">Details</button>
      <button type="button" class="phone-row-more" :aria-label="`Actions for ${row.name}`" aria-haspopup="menu" aria-expanded="false">⋯</button>
      <button type="button" class="phone-reorder-handle" :aria-label="`Reorder ${row.name}`"></button>
    </template>
  </Wrap>
</template>

<script setup>
import { computed } from "vue";
import { desktop, macDesktop, phoneClient } from "../platform.js";
import { store } from "../store.js";
import { filledSymbols, symbols } from "../session-badges.js";
import Wrap from "./Wrap.js";

const props = defineProps({ row: Object, inFolder: Boolean });
const supportsLenses = desktop || phoneClient;
const list = computed(() => store.list);
// A phone row sits in a group with its Details, actions and reorder buttons.
const grouped = computed(() => phoneClient && list.value.online);
const clickable = badge => !!badge.url && !!store.rowActions.openTag;
// A linked Mac row has separate, keyboard-operable controls for its name and links.
// Its background still selects and drags as before.
const linked = computed(() => macDesktop && props.row.badges.some(badge => badge.url));
const rowAria = computed(() => {
  const { id, name, state, pinned, badges } = props.row;
  return {
    "aria-current": String(id === store.selected),
    "aria-label": `${name}: ${state}${pinned ? ", pinned" : ""}`,
    "aria-description": badges.length ? badges.map(badge => badge.label || badge.title).join(", ") : undefined,
    "aria-haspopup": desktop && list.value.online ? "menu" : undefined,
    "aria-keyshortcuts": (desktop || phoneClient) && list.value.online ? "Shift+F10 ContextMenu" : undefined,
  };
});
function rowKey(event) {
  if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    event.currentTarget.click();
  }
}
function openBadge(event, badge) {
  event.stopPropagation();
  if (!event.ctrlKey) store.rowActions.openTag(badge.url);
}
</script>
