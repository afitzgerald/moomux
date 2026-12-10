<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { patchLines, renderPatch } from "@afitzgerald/hunkwork-web";
import { safeCurrentPath } from "../changed-files.js";
import { placeContextHosts } from "../diff-context.js";
import { mountDiffImage, showsImage } from "../diff-image.js";
import DiffContext from "./DiffContext.vue";

// One file's patch body. Hunkwork renders the rows once as markup (fast path) and owns them from
// then on: search paints them, DiffContext teleports its buttons into hosts placed among them.
const props = defineProps({
  file: { type: Object, required: true },
  rawFile: Boolean,             // show the file's raw patch text instead of rows
  hideWhitespace: Boolean,
  readContext: Function,        // (file) => the context reader, or null
  guard: Function,              // (file) => () => whether the review is still the same
  fullContext: Boolean,
  historical: Boolean,
  readImage: Function,          // (file, side) => the image's data URL, or null
});
const emit = defineEmits(["ready"]);
const { file } = props;
const lines = ref(null);
const contexts = shallowRef([]);
const load = shallowRef(null);
const image = ref(null);
const showImage = !props.rawFile && showsImage(file, props.readImage);
let unmountImage;
onBeforeUnmount(() => unmountImage?.());
const html = props.rawFile ? "" :
  (file.patch ? '<div class="diff-row diff-columns"><span>Old</span><span>New</span><span></span><span>Line</span></div>' : "") + renderPatch(file);
const visible = !props.rawFile && file.patch ? new Set(patchLines(file.patch, true).map(line => line.id)) : null;
const whitespaceOnly = Boolean(visible) && !visible.size;

function applyWhitespace() {
  for (const el of lines.value.parentElement.querySelectorAll("[data-whitespace-only]")) el.hidden = props.hideWhitespace;
}
onMounted(() => {
  if (image.value) unmountImage = mountDiffImage(image.value, file, props.readImage);
  const scroll = lines.value;
  if (scroll && visible) {
    for (const row of scroll.querySelectorAll("[data-stream-row]")) {
      if (!visible.has(Number(row.dataset.streamRow))) row.dataset.whitespaceOnly = "";
    }
    if (whitespaceOnly) scroll.dataset.whitespaceOnly = "";
    if (safeCurrentPath(file.currentPath)) {
      const placed = placeContextHosts(scroll, file, props.readContext, { fullContext: props.fullContext });
      load.value = placed.load;
      contexts.value = placed.hosts;
    }
    applyWhitespace();
  }
  emit("ready");
});
watch(() => props.hideWhitespace, () => lines.value && visible && applyWhitespace());
</script>

<template>
  <pre v-if="rawFile" class="diff-file-raw" role="region" :aria-label="`Changes in ${file.path}`">{{ file.rawPatch }}</pre>
  <div v-else-if="showImage" ref="image" role="region" :aria-label="`Changes in ${file.path}`"></div>
  <template v-else>
    <div ref="lines" class="diff-lines" role="region" :aria-label="`Changes in ${file.path}`" v-html="html"></div>
    <p v-if="whitespaceOnly" data-whitespace-placeholder :hidden="!hideWhitespace">Only whitespace changed</p>
    <DiffContext v-for="c in contexts" :key="c.index" :file="file" :gap="c.gap" :index="c.index" :host="c.host" :load="load"
      :guard="guard" :historical="historical" />
  </template>
</template>
