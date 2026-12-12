<script setup>
import { computed, inject, ref, watch } from "vue";
import { readWorktreeText } from "../iphone-markdown.js";

// Line numbers and text belong to the patch recorded with this call.
// The file in the worktree may have changed again since then.
const props = defineProps({ file: Object, chat: Object });
const addToDraft = inject("chatDraft", null);
const reviewing = ref(false);
const selected = ref(new Set());
const changes = ref(null);
// Read on demand, only for a worktree-relative file. Keep the differing
// line numbers, never the file contents. Deletions have no current line.
watch(reviewing, async (open, _, onCleanup) => {
  changes.value = null;
  if (!open) return;
  const { root, id, action } = props.chat;
  const { path, lines } = props.file;
  if (!root || /[\\:\x00-\x1f]/.test(path) || path.split("/").some(s => !s || s === ".." || s === "." || s === "~")) return;
  let live = true;
  onCleanup(() => { live = false; });
  changes.value = "loading";
  try {
    const text = await readWorktreeText(action, id, root + "/" + path);
    if (!live) return;
    const current = text.split(/\r?\n/);
    changes.value = lines.map(l => l.line && l.line[0] !== "-" && current[l.number - 1] !== l.line.slice(1));
  } catch {
    if (live) changes.value = null;
  }
});
const changed = computed(() => Array.isArray(changes.value) &&
  props.file.lines.find((_, i) => selected.value.has(i) && changes.value[i]));
function toggle(index) {
  if (selected.value.has(index)) selected.value.delete(index);
  else selected.value.add(index);
}
function close() {
  selected.value.clear();
  reviewing.value = false;
}
function add() {
  const lines = props.file.lines.filter((_, i) => selected.value.has(i));
  addToDraft(`Recorded patch for ${props.file.path}\n${lines.map(l => "> " + l.text).join("\n")}\n\n`);
  close();
}
const label = l => `${l.line[0] === "-" ? "Removed" : l.line[0] === "+" ? "Added" : "Context"} line ${l.number}: ${l.line.slice(1)}`;
</script>

<template>
  <p v-if="file.name !== null && !reviewing" class="chat-diff-file">{{ file.name }}</p>
  <pre v-if="!reviewing" class="chat-diff"><span v-for="(l, k) in file.lines" :key="k" :class="l.cls">{{ l.text }}</span></pre>
  <div v-else class="chat-review">
    <p>Recorded patch · {{ file.path }}</p>
    <div class="chat-diff" role="group" aria-label="Select lines from the recorded patch">
      <template v-for="(l, k) in file.lines" :key="k">
        <button v-if="l.line" type="button" :class="l.cls" :aria-label="label(l)"
          :aria-pressed="selected.has(k)" @click="toggle(k)">{{ l.text }}</button>
        <span v-else class="chat-gap">{{ l.text }}</span>
      </template>
    </div>
    <p v-if="changes === 'loading'" role="status">Checking the worktree…</p>
    <p v-else-if="!changes" role="status">Couldn’t check the current file. This quotes the recorded patch.</p>
    <p v-else-if="changed" role="status">Line {{ changed.number }} has changed. This quotes the recorded patch.</p>
  </div>
  <div v-if="file.path && addToDraft && file.lines.length" class="chat-review-actions">
    <template v-if="reviewing">
      <button type="button" @click="close">Cancel review</button>
      <button type="button" :disabled="!selected.size" @click="add">Add to draft</button>
    </template>
    <button v-else type="button" @click="reviewing = true">Review lines</button>
  </div>
</template>
