<script setup>
import { computed, ref, watch } from "vue";
import { filePreview } from "../file-preview.js";
import { store } from "../store.js";
import DomNode from "./DomNode.vue";

// A terminal file preview may hand over a built element (an image) instead of text.
const isNode = value => value instanceof Node;
// A failed hand-off shows in the sheet, where the reader is looking.
const openFile = () => Promise.resolve().then(store.file.open).catch(e => { store.file.status = String(e); });
const source = ref(false);
const body = ref(null);
const preview = computed(() => typeof store.file.content === "string"
  ? filePreview(store.file.name, store.file.content)
  : null);
const rendered = computed(() => source.value ? null : preview.value);
watch(() => store.file, () => { source.value = false; });
function toggleSource() {
  source.value = !source.value;
  body.value.scrollTo(0, 0);
}
function followLink(event) {
  if (event.type === "auxclick" && event.button !== 1) return;
  const link = event.target.closest("a[href]");
  if (!link) return;
  event.preventDefault();
  store.openWeb(link.href);
}
</script>

<template>
  <dialog id="file-sheet" class="file-reader" aria-labelledby="file-title">
    <header>
      <button id="file-back" class="chrome-glass-button" data-close autofocus>
        <svg class="file-back-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m15 4-8 8 8 8"/></svg>
        {{ store.file.back }}
      </button>
      <button v-if="store.file.open" id="file-open" @click="openFile">Open in default app</button>
      <h2 id="file-title" :title="store.file.title">{{ store.file.title }}</h2>
      <button v-if="preview" id="file-source" @click="toggleSource">{{ source ? "View preview" : "View source" }}</button>
    </header>
    <div id="file-reader-body" ref="body" class="file-reader-body" tabindex="0" role="region" aria-label="File contents">
      <p id="file-status" role="status">{{ store.file.status }}</p>
      <div v-if="rendered?.html != null" class="file-markdown" @click="followLink" @auxclick="followLink" v-html="rendered.html"></div>
      <div v-else-if="rendered?.rows" class="file-table">
        <table>
          <thead><tr><th v-for="(cell, index) in rendered.rows[0]" :key="index" scope="col">{{ cell }}</th></tr></thead>
          <tbody><tr v-for="(row, index) in rendered.rows.slice(1)" :key="index">
            <td v-for="(cell, column) in row" :key="column">{{ cell }}</td>
          </tr></tbody>
        </table>
      </div>
      <pre v-else id="file-content"><DomNode v-if="isNode(store.file.content)" :node="store.file.content" /><template v-else>{{ rendered?.text ?? store.file.content }}</template></pre>
    </div>
  </dialog>
</template>
