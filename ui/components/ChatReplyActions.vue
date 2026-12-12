<script setup>
import { inject, ref } from "vue";
import { copyText } from "../clipboard.js";

// Under Claude's reply: when it came and how long it took, Copy (the reply as Claude wrote it) and
// Quote (the selection, or its opening lines, in the message box).
const props = defineProps({ text: String, meta: String });
const addToDraft = inject("chatDraft", null);
const copied = ref("Copy");
let reset;
async function copy() {
  try { await copyText(props.text.trim()); copied.value = "Copied"; }
  catch { copied.value = "Couldn’t copy"; }
  clearTimeout(reset);
  reset = setTimeout(() => { copied.value = "Copy"; }, 1500);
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
  addToDraft?.(lines.map(l => `> ${l}`).join("\n") + "\n\n");
}
</script>

<template>
  <div class="chat-actions">
    <span v-if="meta" class="chat-meta">{{ meta }}</span>
    <button type="button" class="chat-action" title="Copy the reply" @click="copy">{{ copied }}</button>
    <button type="button" class="chat-action" title="Quote the selection or reply in your message"
      @pointerdown="picked = selected($event)" @pointercancel="picked = ''" @click="quote">Quote</button>
  </div>
</template>
