<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { vModalDialog } from "glass-controls";
import { renderComparison } from "@afitzgerald/hunkwork-web";
import "@afitzgerald/hunkwork-web/comparison.css";
import { mountMarkdownDiagrams, renderSafeMarkdown } from "../iphone-markdown.js";
import { safeCurrentPath } from "../changed-files.js";

// The rendered, before-and-after view of a Markdown file. Hunkwork renders the comparison as
// markup (renderSafeMarkdown only ever serializes allowlisted nodes); each side's text arrives
// later and replaces just its own pane, so a late reply never restarts the other's diagrams.
const { file, base, revision, readBefore, readAfter, current } = defineProps({
  file: { type: Object, required: true },
  base: String, revision: String,
  readBefore: Function, readAfter: Function,
  current: { type: Function, default: () => true },
});
const emit = defineEmits(["close"]);
const dialog = ref(null);
const comparison = ref(null);
const deleted = !file.currentPath;
const revisionKey = ref(deleted ? "before" : "after");
const disposers = [];
const pinned = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(base || "");
const options = { path: file.path, kind: "markdown", renderMarkdown: renderSafeMarkdown,
  before: { ref: pinned ? base.slice(0, 12) : "", missing: "Loading…" },
  after: { ref: revision ? revision.slice(0, 12) : "Working tree", missing: "Loading…" } };

async function side(key, unavailable, read) {
  const target = options[key];
  try {
    if (unavailable) target.missing = unavailable;
    else {
      const text = await read();
      if (text == null) target.missing = "File not present at this commit.";
      else Object.assign(target, { status: "ready", text });
    }
  } catch (error) {
    target.missing = `Revision unavailable: ${error.message || error}`;
  }
  if (!dialog.value?.open || !current()) return;
  const template = document.createElement("template");
  template.innerHTML = renderComparison({ ...options, [key === "before" ? "after" : "before"]: null });
  const selector = `.file-preview-pane.${key}`;
  const pane = template.content.querySelector(selector);
  comparison.value.querySelector(selector).replaceWith(pane);
  disposers.push(mountMarkdownDiagrams(pane));
}
function choose(key) {
  if (key === revisionKey.value) return;
  revisionKey.value = key;
  comparison.value.scrollTop = 0;
}
const dispose = () => disposers.splice(0).forEach(fn => fn());
onMounted(() => {
  comparison.value.innerHTML = renderComparison(options);
  const old = file.previousPath || file.path;
  if (!file.addedFile) side("before",
    !pinned ? "Base commit unavailable" : !safeCurrentPath(old) ? "Invalid base path" : "",
    () => readBefore(old, base));
  if (!deleted) side("after",
    !readAfter || !safeCurrentPath(file.currentPath) ? (revision ? "Revision unavailable" : "Worktree unavailable") : "",
    () => readAfter(file.currentPath));
});
onBeforeUnmount(dispose);
</script>

<template>
  <Teleport to="body">
    <dialog v-modal-dialog ref="dialog" class="file-reader markdown-revisions" :aria-label="file.path" :data-revision="revisionKey"
      @close="dispose(); emit('close')">
      <header>
        <button autofocus @click="dialog.close()">Back to diff</button>
        <p v-if="file.addedFile || deleted" class="markdown-revision-status">{{ file.addedFile ? "Added file" : "Deleted file" }}</p>
        <div v-else class="markdown-revision-controls" role="group" aria-label="Markdown revision">
          <button v-for="[key, label] in [['before', 'Before'], ['after', 'After']]" :key="key"
            :aria-pressed="String(key === revisionKey)" @click="choose(key)">{{ label }}</button>
        </div>
        <h2 :title="file.path">{{ file.path }}</h2>
      </header>
      <div ref="comparison" class="file-reader-body" tabindex="0" role="region" aria-label="Rendered Markdown"></div>
    </dialog>
  </Teleport>
</template>
