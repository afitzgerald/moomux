<script setup>
import { inject, ref } from "vue";
import { copyText } from "../clipboard.js";

// Copy uses the original text. Quote requires an editable draft.
const props = defineProps({ text: String, meta: String });
const addToDraft = inject("chatDraft");
const note = ref("");
let reset;
async function copy() {
  try { await copyText(props.text.trim()); note.value = "Copied"; }
  catch { note.value = "Couldn’t copy"; }
  clearTimeout(reset);
  reset = setTimeout(() => { note.value = ""; }, 1500);
}
// Pressing the button can collapse the selection before click fires.
let picked = "";
function selected(event) {
  const reply = event.currentTarget.parentElement.previousElementSibling;
  const selection = getSelection();
  if (!selection?.isCollapsed && reply?.contains(selection?.anchorNode) && reply.contains(selection.focusNode)) {
    return selection.toString().trim();
  }
  return "";
}
function quote(event) {
  const excerpt = picked || selected(event);
  picked = "";
  const lines = excerpt ? excerpt.split("\n") : props.text.trim().split("\n").filter(l => l.trim()).slice(0, 6);
  addToDraft.value?.(lines.map(l => `> ${l}`).join("\n") + "\n\n");
}
</script>

<template>
  <div class="chat-actions">
    <span v-if="meta" class="chat-meta">{{ meta }}</span>
    <button type="button" class="chat-action" aria-label="Copy the reply" title="Copy the reply" @click="copy">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path v-if="note === 'Copied'" d="M20 6 9 17l-5-5"/><template v-else><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2"/></template></svg>
    </button>
    <button v-if="addToDraft" type="button" class="chat-action" aria-label="Quote in your message" title="Quote in your message"
      @pointerdown="picked = selected($event)" @pointercancel="picked = ''" @click="quote">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2zM5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/></svg>
    </button>
    <!-- The tick shows a copy worked: only a failure needs words on screen. The message log around
         this row is already a live region, so the note is read out as it comes in. -->
    <span v-if="note" role="status" :class="{ 'chat-copied': note === 'Copied' }">{{ note }}</span>
  </div>
</template>
