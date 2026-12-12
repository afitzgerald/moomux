<script setup>
import { store } from "../store.js";
import DomNode from "./DomNode.vue";

// A terminal file preview may hand over a built element (an image) instead of text.
const isNode = value => value instanceof Node;
// A failed hand-off shows in the sheet, where the reader is looking.
const openFile = () => Promise.resolve().then(store.file.open).catch(e => { store.file.status = String(e); });
</script>

<template>
  <dialog id="file-sheet" class="file-reader" aria-labelledby="file-title">
    <header>
      <button id="file-back" data-close autofocus>{{ store.file.back }}</button>
      <button v-if="store.file.open" id="file-open" @click="openFile">Open in default app</button>
      <h2 id="file-title" :title="store.file.title">{{ store.file.title }}</h2>
    </header>
    <div id="file-reader-body" class="file-reader-body" tabindex="0" role="region" aria-label="File contents">
      <p id="file-status" role="status">{{ store.file.status }}</p>
      <pre id="file-content"><DomNode v-if="isNode(store.file.content)" :node="store.file.content" /><template v-else>{{ store.file.content }}</template></pre>
    </div>
  </dialog>
</template>
