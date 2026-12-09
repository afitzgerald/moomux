<template>
  <nav id="sessions" aria-label="Sessions">
    <Wrap :tag="list.wrap && 'div'" :bind="{ class: ['phone-list-groups', { 'folder-first': list.folderFirst }] }">
      <template v-for="group in groups" :key="group.key">
        <ListHeading tag="h2" :kind="group.kind" :name="group.name" project="" :folded="group.folded"
          :count="group.sessions.length" :emoji="group.kind === 'project' ? list.emoji[group.name] : ''" />
        <template v-if="!group.folded">
          <template v-for="block in group.blocks" :key="block.key">
            <Wrap :tag="block.subgroup && 'div'"
              :bind="{ class: ['session-folder', { 'in-folder': group.kind === 'folder' }], role: 'group', 'aria-label': block.subgroup }">
              <ListHeading v-if="block.subgroup" tag="h3" :kind="group.subkind" :name="block.subgroup" :project="group.name"
                :folded="block.folded" :count="group.subgroups[block.subgroup].count"
                :emoji="list.folderFirst ? list.emoji[block.subgroup] : ''" />
              <template v-if="!block.folded">
                <SessionRow v-for="row in block.rows" :key="row.id" :row="row"
                  :in-folder="group.kind === 'folder' || (!!block.subgroup && group.subkind === 'folder')" />
              </template>
            </Wrap>
          </template>
        </template>
      </template>
    </Wrap>
  </nav>
</template>

<script setup>
import { computed, onMounted, onUpdated, onBeforeUpdate } from "vue";
import { store } from "../store.js";
import ListHeading from "./ListHeading.vue";
import SessionRow from "./SessionRow.vue";
import Wrap from "./Wrap.js";

const list = computed(() => store.list);
// Headings and runs may repeat a name, so keys carry an occurrence count.
const groups = computed(() => {
  const seen = new Map();
  const unique = key => { const n = seen.get(key) ?? 0; seen.set(key, n + 1); return `${key}\0${n}`; };
  return list.value.groups.map(group => {
    const blocks = [];
    for (const row of group.sessions) {
      // Keep separate runs separate: gathering all members would move rows.
      if (blocks.at(-1)?.subgroup === row.subgroup) blocks.at(-1).rows.push(row);
      else blocks.push({ subgroup: row.subgroup, rows: [row], key: unique(`${group.kind}\0${group.name}\0${row.subgroup}`),
        folded: !!row.subgroup && !!group.subgroups[row.subgroup]?.folded });
    }
    return { ...group, blocks, key: unique(`${group.kind}\0${group.name}`) };
  });
});
// WebKit drops the scroll offset when rows change above the view. Keep the first visible row where it was on screen.
let anchor;
onBeforeUpdate(() => {
  const nav = document.getElementById("sessions");
  anchor = null;
  if (!nav?.clientHeight) return;
  const top = nav.getBoundingClientRect().top;
  const el = [...nav.querySelectorAll("[data-session-id], [data-fold-key]")].find(e => e.getBoundingClientRect().bottom > top);
  if (el) anchor = { key: el.dataset.sessionId ?? el.dataset.foldKey, offset: el.getBoundingClientRect().top - top, scroll: nav.scrollTop };
});
function restoreAnchor() {
  const nav = document.getElementById("sessions");
  if (!anchor || !nav?.clientHeight) return;
  const { key, offset, scroll } = anchor;
  anchor = null;
  nav.scrollTop = scroll;
  const same = [...nav.querySelectorAll("[data-session-id], [data-fold-key]")].find(e => (e.dataset.sessionId ?? e.dataset.foldKey) === key);
  if (same) nav.scrollTop += same.getBoundingClientRect().top - nav.getBoundingClientRect().top - offset;
}
// Menus, batch selection and Mac commands find rows by DOM query, so they refresh after each render.
onMounted(() => store.listRendered?.());
onUpdated(() => { restoreAnchor(); store.listRendered?.(); });
</script>
