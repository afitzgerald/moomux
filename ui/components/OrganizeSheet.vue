<script>
import { shallowRef } from "vue";

// installOrganization hands over app.js's callbacks; the mounted sheet fills in `api`
// with the commands the list's drag handlers share (run, file, placeSession).
export const options = shallowRef(null);
export const api = {};
</script>

<script setup>
import { computed, nextTick, ref } from "vue";

const sheet = ref(null), newInput = ref(null);
const mac = computed(() => !!options.value?.mac);
const tick = ref(0); // update() bumps it: state() also reads DOM values that are not reactive
const isOpen = ref(false), pending = ref(false), target = ref(null);
const title = ref(""), error = ref(""), names = ref([]), folder = ref("");
const newFolder = ref(false), showNew = ref(false), newName = ref("");
const fileLabel = ref("Move to folder"), closeLabel = ref("Close");
const phoneMenuShown = ref(false), menuOpen = ref(false), menuTop = ref(null);
const awaitingWatch = new WeakMap();

const state = () => options.value.state();
const sessionFor = id => state().snapshot.sessions?.find(s => s.id === id);
function order(id, delta) {
  const { online, folderFirst, snapshot, config, matches } = state();
  const s = sessionFor(id);
  if (!online || !s || !mac.value || folderFirst || config.sort_recent_first || (s.pinned && delta > 0)) return;
  if (awaitingWatch.get(snapshot)?.has(s.project)) return;
  return options.value.movedOrder(snapshot, s, delta, new Set(snapshot.sessions.filter(matches).map(s => s.id)));
}
const info = computed(() => {
  tick.value;
  if (!isOpen.value) return { online: false };
  return { online: state().online, s: sessionFor(target.value),
    up: !!order(target.value, -1), down: !!order(target.value, 1) };
});
const blocked = () => pending.value || !info.value.online || !info.value.s;
const phoneDisabled = dest => blocked() || dest === (info.value.s.folder || "");
const fileDisabled = computed(() => blocked() || (showNew.value ? !newName.value.trim() : folder.value === (info.value.s.folder || "")));

function update() { tick.value++; }

async function run(action) {
  if (pending.value || !state().online) return;
  pending.value = true;
  try {
    await action();
    if (sheet.value.open) sheet.value.close();
  } catch (e) {
    if (sheet.value.open) error.value = String(e);
    else options.value.notice(String(e));
  } finally { pending.value = false; update(); }
}
function file(id, name) {
  const s = sessionFor(id);
  if (!s || (s.folder || "") === name) return;
  return run(async () => {
    await options.value.call("SetSessionFolder", { id, name });
    options.value.refreshConfig();
  });
}
async function saveOrder(project, ids) {
  await options.value.call("ReorderSessions", { ids });
  // Watch and the ack use separate channels. A frame already showing the
  // result is usable immediately; an in-flight status-only tick is not.
  const { snapshot } = state();
  const rows = snapshot.rows?.[project] ?? snapshot.sessions?.filter(s => s.project === project) ?? [];
  const actual = rows.filter(row => row.id).map(row => row.id);
  if (actual.length !== ids.length || !actual.every((id, i) => id === ids[i])) {
    if (!awaitingWatch.has(snapshot)) awaitingWatch.set(snapshot, new Set());
    awaitingWatch.get(snapshot).add(project);
  }
}
function move(id, delta) {
  const ids = order(id, delta);
  if (ids) return run(() => saveOrder(sessionFor(id).project, ids));
}
function folderNames() {
  const { config, snapshot } = state();
  const folders = new Set([...Object.keys(config.folders || {}), ...snapshot.sessions.map(s => s.folder).filter(Boolean)]);
  const rank = name => config.folders?.[name]?.order || Infinity;
  return [...folders].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}
function placeSession(id, project, { folder: destinationFolder, ids }, host) {
  return run(async () => {
    if (destinationFolder !== undefined) {
      await options.value.call("SetSessionFolder", { id, name: destinationFolder });
      options.value.refreshConfig();
    }
    if (ids) {
      const current = state();
      const members = current.snapshot.sessions.filter(s => s.project === project);
      const orderedIds = new Set(ids);
      if (!current.online || current.host !== host || members.length !== ids.length ||
          members.some(s => !orderedIds.has(s.id)))
        throw Error("The project changed during the move. Check the latest order.");
      await saveOrder(project, ids);
    }
  });
}

function showNewFolder() {
  menuOpen.value = false;
  phoneMenuShown.value = false;
  title.value = "New Folder";
  newName.value = "";
  showNew.value = true;
  fileLabel.value = "Create";
  closeLabel.value = "Cancel";
}
async function newFolderFromMenu() {
  showNewFolder();
  await nextTick();
  newInput.value.focus();
  update();
}
async function open(id, anchor, wantNewFolder = false) {
  const s = sessionFor(id);
  if (!s || pending.value || !state().online) return;
  target.value = id;
  newFolder.value = wantNewFolder;
  title.value = mac.value ? `Organize ${s.name}` : "Folder";
  error.value = "";
  names.value = folderNames();
  folder.value = s.folder || "";
  showNew.value = false;
  phoneMenuShown.value = !mac.value;
  fileLabel.value = "Move to folder";
  closeLabel.value = "Close";
  if (wantNewFolder) showNewFolder();
  options.value.hideSurface(true);
  sheet.value.showModal();
  isOpen.value = true;
  menuOpen.value = !mac.value;
  await nextTick();
  if (wantNewFolder) newInput.value.focus();
  if (!mac.value) {
    const height = sheet.value.offsetHeight;
    const viewport = window.visualViewport?.height || window.innerHeight;
    const preferred = anchor ? anchor.getBoundingClientRect().top + 16 : (viewport - height) / 2;
    menuTop.value = `${Math.max(8, Math.min(preferred, viewport - height - 8))}px`;
  }
  update();
}
function onBackdrop(event) {
  if (mac.value || pending.value || event.target !== sheet.value) return;
  const box = sheet.value.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) sheet.value.close();
}
function onClose() {
  isOpen.value = false;
  if (!document.querySelector("dialog[open]")) options.value.hideSurface(false);
}

Object.assign(api, { open, update, move, file, folderNames, run, placeSession, sessionFor, awaitingWatch,
  isPending: () => pending.value, moveOrder: (id, delta) => !pending.value && order(id, delta) });
</script>

<template>
<dialog id="organize-sheet" ref="sheet" class="mac-compact-dialog" aria-labelledby="organize-title"
  :class="{ 'folder-menu-open': menuOpen }" :data-new-folder="newFolder ? '' : null"
  :style="menuTop && { '--folder-menu-top': menuTop }" @click="onBackdrop" @close="onClose">
  <h2 id="organize-title">{{ title }}</h2>
  <label :hidden="!mac || newFolder">Move to folder<select id="organize-folder" v-model="folder"><option value="">None (top level)</option><option v-for="name in names" :key="name" :value="name">{{ name }}</option></select></label>
  <div id="phone-folder-menu" :hidden="!phoneMenuShown">
    <button v-for="dest in ['', ...names]" :key="dest" :data-folder="dest" :disabled="phoneDisabled(dest)" @click="file(target, dest)">{{ dest || "None" }}</button>
    <button :disabled="blocked()" @click="newFolderFromMenu">New Folder…</button>
  </div>
  <label id="new-session-folder-field" :hidden="!showNew"><span>Name</span><input id="new-session-folder" ref="newInput" v-model="newName" autocapitalize="none"></label>
  <button id="organize-file" :hidden="!mac && !showNew" :disabled="fileDisabled" @click="file(target, showNew ? newName.trim() : folder)">{{ fileLabel }}</button>
  <div id="move-controls" class="buttons" :hidden="!mac || newFolder"><button id="move-up" :disabled="pending || !info.up" @click="move(target, -1)">Move Up</button><button id="move-down" :disabled="pending || !info.down" @click="move(target, 1)">Move Down</button></div>
  <p id="organize-error" class="error" role="alert">{{ error }}</p><button id="organize-close" @click="sheet.close()">{{ closeLabel }}</button>
</dialog>
</template>
