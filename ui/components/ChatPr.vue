<script setup>
import { computed, inject } from "vue";
import { store } from "../store.js";
import { prStatus, webTag } from "../mac-inspector.js";
import { prBadge, symbols, filledSymbols } from "../session-badges.js";

// The session's pull request under the message box, as Claude Code's footer shows the branch's PR:
// "PR #128" and its state, a link that opens in the browser (ChatView.vue). The session's PR tag wins,
// with the checks and comments the core watches; otherwise the last link a `gh pr` command printed.
const props = defineProps({ id: String });
const activity = inject("chatActivity", null);
const session = computed(() => store.snapshot.sessions?.find(s => s.id === props.id));
const tagged = computed(() => {
  const tag = session.value?.pr?.trim();
  return tag && webTag(/^www\./i.test(tag) ? `https://${tag}` : tag);
});
const url = computed(() => tagged.value || activity?.pr || null);
const status = computed(() => tagged.value ? store.snapshot.views?.[props.id]?.pr : null);
const number = computed(() => /\/(?:pull|merge_requests)\/(\d+)/.exec(url.value || "")?.[1]);
const badge = computed(() => prBadge(status.value));
const summary = computed(() => prStatus(status.value));
</script>

<template>
  <p v-if="url" class="chat-pr">
    <a :href="url" :class="['chat-pr-link', badge[2] && `tone-${badge[2]}`]" :title="`${badge[1]}: ${url}`">
      <svg viewBox="0 0 16 16" aria-hidden="true" :class="{ filled: filledSymbols.includes(badge[0]) }"><path :d="symbols[badge[0]]" /></svg>
      <span>{{ number ? `PR #${number}` : "Pull request" }}</span>
    </a>
    <span v-if="summary" class="chat-pr-status">{{ summary }}</span>
  </p>
</template>
