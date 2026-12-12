<script setup>
import { computed } from "vue";
import { store } from "../store.js";
import { checkWords } from "../mac-inspector.js";

const props = defineProps({ id: String, root: String, recap: Object, since: Object, question: Boolean });
defineEmits(["first", "read"]);
const changes = computed(() => {
  const { count, files } = props.since;
  return [count && (count === 1 ? "1 reply" : count + " replies"),
    files.length && (files.length === 1 ? "1 file" : files.length + " files")].filter(Boolean).join(" · ");
});
// A failed command in the work log says nothing about the current PR checks.
const checks = computed(() => checkWords[store.snapshot.views?.[props.id]?.pr?.ci]);
const relative = path => props.root && path.startsWith(props.root + "/") ? path.slice(props.root.length + 1) : path;
</script>

<template>
  <details v-if="since && (since.count || since.files.length || question)" class="chat-recap chat-since" ref="updates">
    <summary>
      <strong>Since you left</strong>
      <span class="chat-checks">{{ question ? "Question waiting" : changes }}</span>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
    </summary>
    <dl v-if="since.files.length"><dt>Files changed</dt><dd><code v-for="path in since.files" :key="path">{{ relative(path) }}</code></dd></dl>
    <div class="chat-since-buttons">
      <button v-if="since.first" type="button" @click="$refs.updates.open = false; $emit('first')">First new reply</button>
      <button type="button" @click="$emit('read')">Mark as read</button>
    </div>
  </details>
  <details v-if="recap" class="chat-recap">
    <summary>
      <strong>Catch up</strong>
      <span v-if="checks" class="chat-checks">PR checks {{ checks }}</span>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
    </summary>
    <dl>
      <template v-if="recap.request"><dt>Original request</dt><dd>{{ recap.request }}</dd></template>
      <template v-if="recap.latest"><dt>Latest from Claude</dt><dd>{{ recap.latest }}</dd></template>
      <template v-if="recap.files?.length">
        <dt>Recent edits</dt>
        <dd><code v-for="path in recap.files" :key="path">{{ relative(path) }}</code></dd>
      </template>
    </dl>
  </details>
</template>
