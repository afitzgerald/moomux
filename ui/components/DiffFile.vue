<script setup>
import { computed } from "vue";
import { safeCurrentPath } from "../changed-files.js";
import DiffPatch from "./DiffPatch.vue";

// One changed file: its heading and, on the reader page, the collapse, bookmark and stepper
// controls around its patch. The patch itself is DiffPatch, rendered once the page needs it.
const props = defineProps({
  entry: { type: Object, required: true },
  reader: Boolean,                // the continuous file page (phone), not the inline list
  index: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
  current: Boolean,
  mounted: { type: Boolean, default: true },   // the patch is rendered (the page mounts patches as they scroll in)
  collapsed: Boolean,
  phoneList: Boolean,
  inMenu: Boolean,                // the phone's menu opens the working file and previews Markdown
  openFile: Function,             // (path) => open the current file, or null
  bookmarked: { type: Boolean, default: null },   // null: no bookmarks here
  hideWhitespace: Boolean,
  readContext: Function, readImage: Function, guard: Function, fullContext: Boolean, historical: Boolean,
});
const emit = defineEmits(["show", "collapse", "bookmark", "step", "preview", "ready"]);
const file = computed(() => props.entry.file);
const structured = computed(() => props.entry.structured);
const labelButton = computed(() => file.value.currentPath && !(props.inMenu && structured.value) &&
  props.openFile && safeCurrentPath(file.value.path));
const labelTitle = computed(() => props.phoneList ? "Open working-tree file" : `Open current file: ${file.value.path}`);
const bodyId = computed(() => `diff-file-body-${props.index}`);
const verb = computed(() => file.value.status === "copied" ? "Copied" : "Renamed");
</script>

<template>
  <div :data-review-path="file.path" :class="{ 'reader-current': current }">
    <section v-if="structured" class="phone-diff">
      <div v-if="reader" class="reader-file-header">
        <h3>
          <button v-if="labelButton" :title="labelTitle" :aria-description="phoneList ? labelTitle : null" @click="openFile(file.path)"><bdi>{{ file.path }}</bdi></button>
          <span v-else><bdi>{{ file.path }}</bdi></span>
          <small :hidden="Boolean(file.binary)"><span>+{{ file.additions }}</span> <span>−{{ file.deletions }}</span></small>
        </h3>
        <button v-if="bookmarked !== null" data-bookmark :aria-label="`Bookmark ${file.path}`" :aria-pressed="String(bookmarked)" @click="emit('bookmark')"></button>
        <button class="reader-collapse" :aria-controls="bodyId" :aria-expanded="String(!collapsed)"
          :aria-label="`${collapsed ? 'Expand' : 'Collapse'} ${file.path}`" @click="emit('collapse')"></button>
      </div>
      <h3 v-else>
        <button v-if="labelButton" :title="labelTitle" :aria-description="phoneList ? labelTitle : null" @click="openFile(file.path)">{{ file.path }}</button>
        <span v-else>{{ file.path }}</span>
        <small>+{{ file.additions }} −{{ file.deletions }}</small>
      </h3>
      <div v-if="reader" :id="bodyId" data-diff-file-body :hidden="collapsed">
        <small v-if="file.previousPath">{{ verb }} from {{ file.previousPath }}{{ file.similarity ? ` · ${file.similarity} similar` : "" }}</small>
        <DiffPatch v-if="mounted" :file="file" :raw-file="entry.rawFile" :hide-whitespace="hideWhitespace"
          :read-context="readContext" :read-image="readImage" :guard="guard" :full-context="fullContext" :historical="historical" @ready="emit('ready')" />
        <button v-else class="reader-mount" @click="emit('show')">Show patch</button>
      </div>
      <template v-else>
        <small v-if="file.previousPath">{{ verb }} from {{ file.previousPath }}{{ file.similarity ? ` · ${file.similarity} similar` : "" }}</small>
        <DiffPatch v-if="mounted" :file="file" :raw-file="entry.rawFile" :hide-whitespace="hideWhitespace"
          :read-context="readContext" :read-image="readImage" :guard="guard" :full-context="fullContext" :historical="historical" @ready="emit('ready')" />
        <button v-else class="reader-mount" @click="emit('show')">Show patch</button>
      </template>
    </section>
    <template v-else>
      <button v-if="labelButton" :title="labelTitle" :aria-description="phoneList ? labelTitle : null" @click="openFile(file.path)">{{ file.path }}</button>
      <span v-else>{{ file.path }}</span>
    </template>
    <button v-if="structured && entry.preview" :hidden="inMenu" @click="emit('preview')">Preview Markdown</button>
    <div v-if="reader" class="reader-stepper">
      <button class="reader-previous" aria-label="Previous file" :disabled="index === 0" @click="emit('step', -1)"></button>
      <span>{{ index + 1 }} of {{ total }}</span>
      <button class="reader-next" aria-label="Next file" :disabled="index === total - 1" @click="emit('step', 1)"></button>
    </div>
  </div>
</template>
