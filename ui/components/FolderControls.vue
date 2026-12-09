<script>
import { shallowRef } from "vue";

// app.js hands over its callbacks; the mounted sheet fills in `api`, which the list's folder headers call.
export const options = shallowRef(null);
export const api = {};
</script>

<script setup>
import { computed, nextTick, ref } from "vue";
import { confirmInDialog } from "../pilot-confirmation.js";

const sheet = ref(null), nameInput = ref(null), deleteButton = ref(null), renameButton = ref(null);
const mac = computed(() => !!options.value?.mac);
const pending = ref(false), editing = ref(false), folderEdit = ref(false);
const title = ref(""), scope = ref(""), error = ref(""), name = ref("");
const saveLabel = ref(""), closeLabel = ref("Close");
let target, completed = new Set();

const state = () => options.value.state();
function members() {
  return (state().sessions || []).filter(s => s.folder === target.name &&
    (!target.project || s.project === target.project));
}
async function edit(create) {
  title.value = create ? "New Folder" : mac.value ? `Rename “${target.name}”` : `Rename ${target.name}`;
  scope.value = mac.value ? "" : create ? "Folders are shared across projects." : "Renames this folder in every project.";
  folderEdit.value = mac.value;
  editing.value = true;
  name.value = create ? "" : target.name;
  saveLabel.value = create ? "Create" : mac.value ? "Save" : "Rename folder";
  closeLabel.value = mac.value || create ? "Cancel" : "Close";
  await nextTick();
  nameInput.value.focus();
  nameInput.value.select();
}
async function open(kind, folder, project) {
  if (!state().online || pending.value || sheet.value.open) return;
  target = { kind, name: folder, project };
  completed = new Set();
  folderEdit.value = false;
  closeLabel.value = "Close";
  error.value = "";
  options.value.hideSurface(true);
  sheet.value.showModal();
  if (kind === "project") return edit(true);
  editing.value = false;
  title.value = folder;
  scope.value = `${project ? `Archive actions apply to ${project}` : "Archive actions apply to all projects"}. Rename and delete apply to all projects. Deleting keeps the sessions.`;
  await nextTick();
  renameButton.value.focus();
}
async function run(action) {
  if (pending.value || !sheet.value.open) return;
  if (!state().online) {
    error.value = "Computer disconnected.";
    return;
  }
  pending.value = true;
  error.value = "";
  try {
    const changed = await action();
    sheet.value.close();
    if (changed !== false) options.value.refresh();
  } catch (e) { error.value = String(e); }
  finally { pending.value = false; }
}
function archive(on) {
  return run(async () => {
    // Swift captures all eligible IDs (not just the rendered rows), then
    // writes serially. Recheck membership after each await, and remember
    // successful writes if a later member is refused before Watch catches up.
    const ids = members().filter(s => !!s.archived !== on).map(s => s.id);
    for (const id of ids) {
      if (!state().online) throw Error("Computer disconnected.");
      const key = JSON.stringify([id, on]);
      if (completed.has(key) || !members().some(s => s.id === id && !!s.archived !== on)) continue;
      await options.value.call("SetSessionArchived", { id, on });
      completed.add(key);
    }
  });
}
function remove() {
  return run(async () => {
    const { name: folder } = target;
    const memberIds = () => (state().sessions || []).filter(s => s.folder === folder).map(s => s.id).sort();
    const ids = memberIds();
    const n = ids.length;
    const description = `${n ? `${n} session${n === 1 ? "" : "s"} lose${n === 1 ? "s" : ""} this folder` : "No sessions are in it"}, across every project. They are filed back at the top level. No session, worktree or branch is removed.`;
    const savedFolder = Object.hasOwn(state().folders || {}, folder);
    const confirmed = await confirmInDialog(sheet.value, {
      title: `Delete folder “${folder}”?`, description, confirmLabel: "Delete", destructive: true, trigger: deleteButton.value,
      presentation: mac.value ? "desktop" : "mobile",
    });
    if (confirmed !== true || !sheet.value.open) return false;
    if (!state().online) throw Error("Computer disconnected.");
    if ((savedFolder && !Object.hasOwn(state().folders || {}, folder)) || JSON.stringify(ids) !== JSON.stringify(memberIds()))
      throw Error("This folder changed. Review again before deleting.");
    await options.value.call("DeleteFolder", { name: folder });
  });
}
function submit() {
  const entered = name.value.trim();
  if (!entered) { nameInput.value.focus(); return; }
  run(() => target.kind === "project" ? options.value.call("CreateFolder", { name: entered }) :
    entered === target.name ? undefined : options.value.call("RenameFolder", { name: target.name, new_name: entered }));
}
function onClose() {
  if (!document.querySelector("dialog[open]")) options.value.hideSurface(false);
}

Object.assign(api, { open });
</script>

<template>
<dialog id="folder-controls" ref="sheet" class="mac-compact-dialog" aria-labelledby="folder-title"
  :data-folder-edit="folderEdit ? '' : null" @cancel="pending && $event.preventDefault()" @close="onClose">
  <h2 id="folder-title">{{ title }}</h2>
  <p id="folder-scope">{{ scope }}</p>
  <div id="folder-commands" class="buttons wrap" :hidden="editing">
    <button id="folder-rename" ref="renameButton" :disabled="pending" @click="edit(false)">Rename…</button><button id="folder-archive" :disabled="pending" @click="archive(true)">Archive All</button>
    <button id="folder-unarchive" :disabled="pending" @click="archive(false)">Unarchive All</button><button id="folder-delete" ref="deleteButton" :disabled="pending" @click="remove">Delete folder</button>
  </div>
  <form id="folder-form" :hidden="!editing" @submit.prevent="submit">
    <label><span>Name</span><input id="folder-name" ref="nameInput" v-model="name" required :disabled="pending"></label><button id="folder-save" :disabled="pending || (mac && !name.trim())">{{ saveLabel }}</button>
  </form>
  <p id="folder-error" class="error" role="alert">{{ error }}</p><button id="folder-close" :disabled="pending" @click="sheet.close()">{{ closeLabel }}</button>
</dialog>
</template>
