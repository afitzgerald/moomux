<script setup>
import { computed, ref, watch } from "vue";
import { readMenu } from "../chat-menu.js";
import { canPrepareChatInput } from "../chat-source.js";
import { store } from "../store.js";

const props = defineProps({ chat: Object });
const expanded = ref(false);
const previews = ref(new Map());
const needsInput = computed(() => store.snapshot.views?.[props.chat.id]?.state === "needs-input");
const hadQuestion = ref(false);
watch(needsInput, value => { if (value) hadQuestion.value = true; }, { immediate: true });
const waiting = computed(() => {
  const { snapshot, online, host, switching } = store;
  if (!online || switching || snapshot.err || host !== props.chat.host || store.chat !== props.chat) return [];
  return (snapshot.sessions || []).filter(s => s.id !== props.chat.id && !s.archived &&
    canPrepareChatInput(s) && snapshot.views?.[s.id]?.state === "needs-input");
});

// Read only on expansion or a change of waiting sessions. Ordinary snapshots
// (e.g. a git status refresh) must not keep capturing every waiting terminal.
watch([expanded, () => JSON.stringify(waiting.value.map(s => s.id))], async ([open], _, onCleanup) => {
  previews.value = new Map();
  if (!waiting.value.length) expanded.value = false;
  if (!open || !waiting.value.length) return;
  let live = true;
  onCleanup(() => { live = false; });
  const ids = waiting.value.map(s => s.id);
  const reply = await props.chat.action("Capture", { ids }).catch(() => null);
  if (!live) return;
  for (const id of ids) {
    // A permission prompt may include a whole command above the question.
    const text = readMenu(reply?.screens?.[id])?.text;
    const question = text?.split(/\n\s*\n/).at(-1).trim();
    if (question && /[?？]$/.test(question)) previews.value.set(id, question);
  }
});
function openChat(id) {
  if (waiting.value.some(s => s.id === id)) props.chat.openWaiting(id);
}
</script>

<template>
  <div v-if="waiting.length" class="chat-waiting">
    <button type="button" :aria-expanded="expanded" @click="expanded = !expanded">
      <strong>{{ waiting.length }} {{ waiting.length === 1 ? "chat" : "chats" }} waiting for you</strong>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <button v-if="hadQuestion && !needsInput && !expanded" type="button" class="chat-next" aria-label="Next waiting chat"
      @click="openChat(waiting[0].id)">Next</button>
    <div v-if="expanded" class="chat-waiting-list">
      <button v-for="s in waiting" :key="s.id" type="button" @click="openChat(s.id)">
        <span>{{ s.project }} · {{ s.name }}</span>
        <span>{{ previews.get(s.id) || "Open to review" }}</span>
      </button>
    </div>
  </div>
</template>
