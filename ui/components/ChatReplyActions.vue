<script setup>
import { inject, ref } from "vue";
import { copyText } from "../clipboard.js";

// Under Claude's reply: when it came and how long it took, Copy (the reply as Claude wrote it) and
// Quote (its opening lines into the message box, to answer a part of it).
const props = defineProps({ text: String, meta: String });
const quoteInBox = inject("chatQuote", null);
const copied = ref("Copy");
let reset;
async function copy() {
  try { await copyText(props.text.trim()); copied.value = "Copied"; }
  catch { copied.value = "Couldn’t copy"; }
  clearTimeout(reset);
  reset = setTimeout(() => { copied.value = "Copy"; }, 1500);
}
function quote() {
  const lines = props.text.trim().split("\n").filter(l => l.trim()).slice(0, 6);
  quoteInBox?.(lines.map(l => `> ${l}`).join("\n"));
}
</script>

<template>
  <div class="chat-actions">
    <span v-if="meta" class="chat-meta">{{ meta }}</span>
    <button type="button" class="chat-action" title="Copy the reply" @click="copy">{{ copied }}</button>
    <button type="button" class="chat-action" title="Quote the reply in your message" @click="quote">Quote</button>
  </div>
</template>
