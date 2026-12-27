<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { filePreview } from "../file-preview.js";
import { store } from "../store.js";
import DomNode from "./DomNode.vue";

// A terminal file preview may hand over a built element (an image) instead of text.
const isNode = value => value instanceof Node;
// A failed hand-off shows in the sheet, where the reader is looking.
const openFile = () => Promise.resolve().then(store.file.open).catch(e => { store.file.status = String(e); });
const source = ref(false);
const body = ref(null);
const image = computed(() => store.file.content instanceof HTMLImageElement ? store.file.content : null);
const imageWidth = ref(0);
const zoom = ref(1);
const maxZoom = 4;
let pinch;
const imageStyle = computed(() => image.value ? {
  "--file-image-width": imageWidth.value ? `${imageWidth.value * zoom.value}px` : "auto",
  "--file-image-limit": `${zoom.value * 100}%`,
} : undefined);
const preview = computed(() => typeof store.file.content === "string"
  ? filePreview(store.file.name, store.file.content)
  : null);
const rendered = computed(() => source.value ? null : preview.value);
watch(() => store.file, () => {
  const focused = document.activeElement === body.value;
  source.value = false;
  zoom.value = 1;
  pinch = null;
  // A new file gets a fresh scroll container after the content renders.
  nextTick(() => {
    if (focused) body.value?.focus({ preventScroll: true });
    body.value?.scrollTo(0, 0);
  });
});
watch(image, (picture, _previous, onCleanup) => {
  const measure = () => { imageWidth.value = picture?.naturalWidth ?? 0; };
  measure();
  if (!picture) return;
  picture.addEventListener("load", measure);
  onCleanup(() => picture.removeEventListener("load", measure));
});
function setZoom(value, x, y) {
  const next = Math.max(1, Math.min(maxZoom, value));
  const picture = image.value;
  if (!picture || next === zoom.value) return;
  const viewport = body.value.getBoundingClientRect();
  const rect = picture.getBoundingClientRect();
  const dx = Math.max(0, Math.min(rect.width, (x ?? viewport.left + viewport.width / 2) - rect.left));
  const dy = Math.max(0, Math.min(rect.height, (y ?? viewport.top + viewport.height / 2) - rect.top));
  const growth = next / zoom.value - 1;
  zoom.value = next;
  nextTick(() => {
    if (image.value !== picture) return;
    if (next === 1) body.value.scrollTo(0, 0);
    else body.value.scrollBy(dx * growth, dy * growth);
  });
}
const touchSpan = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
function startPinch(event) {
  if (!image.value || event.touches.length !== 2) return;
  const span = touchSpan(event.touches);
  if (!span) return;
  event.preventDefault();
  pinch = { span, zoom: zoom.value };
}
function movePinch(event) {
  if (!pinch || event.touches.length !== 2) return;
  event.preventDefault();
  const [a, b] = event.touches;
  setZoom(pinch.zoom * touchSpan(event.touches) / pinch.span, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
}
function endPinch() { pinch = null; }
function zoomWithWheel(event) {
  if (!image.value || !event.ctrlKey) return;
  event.preventDefault();
  setZoom(zoom.value * Math.exp(-event.deltaY / 150), event.clientX, event.clientY);
}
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
      <div v-if="image" id="file-zoom" role="group" aria-label="Image zoom">
        <button type="button" class="chrome-glass-button" aria-label="Zoom out" :disabled="zoom <= 1" @click="setZoom(zoom - .25)">−</button>
        <button type="button" class="chrome-glass-button" aria-label="Reset image zoom" @click="setZoom(1)">{{ Math.round(zoom * 100) }}%</button>
        <button type="button" class="chrome-glass-button" aria-label="Zoom in" :disabled="zoom >= maxZoom" @click="setZoom(zoom + .25)">+</button>
      </div>
    </header>
    <div id="file-reader-body" :key="store.file" ref="body" class="file-reader-body" tabindex="0" role="region" aria-label="File contents">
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
      <pre v-else id="file-content" :class="{ 'file-image': image }" :style="imageStyle"
        @wheel="zoomWithWheel" @touchstart="startPinch" @touchmove="movePinch" @touchend="endPinch" @touchcancel="endPinch"><DomNode v-if="isNode(store.file.content)" :node="store.file.content" /><template v-else>{{ rendered?.text ?? store.file.content }}</template></pre>
    </div>
  </dialog>
</template>
