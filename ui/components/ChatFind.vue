<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { findMessages, revealMatch } from "../chat-find.js";

const props = defineProps({ scroll: HTMLElement, limited: Boolean, history: Object });
const emit = defineEmits(["close", "earlier"]);
const input = useTemplateRef("input");
const query = ref("");
const matches = shallowRef([]);
const index = ref(0);
const current = computed(() => matches.value[index.value]);
const offerEarlier = computed(() => props.history && query.value.trim() && !current.value);
const count = computed(() => {
  if (offerEarlier.value && props.history.error) return "Couldn’t load";
  if (!matches.value.length) return query.value.trim() ? "No matches" : "";
  return `${(index.value + 1).toLocaleString()} of ${matches.value.length.toLocaleString()}`;
});
const codePositions = new Map();
let list, observer;

function focus() {
  input.value.focus({ preventScroll: true });
  input.value.select();
}
function reveal() {
  if (current.value) revealMatch(props.scroll, current.value, codePositions);
}
defineExpose({ focus, reveal, offerEarlier });

// Ranges leave Vue's text nodes, links and copy actions intact. Older
// webviews without custom highlights can still point out the matching message.
function clear() {
  if (CSS.highlights) {
    CSS.highlights.delete("chat-matches");
    CSS.highlights.delete("chat-current");
  } else {
    for (const { message } of matches.value) message.classList.remove("chat-find-match", "chat-find-current");
  }
}
function show(i) {
  if (!CSS.highlights) current.value?.message.classList.remove("chat-find-current");
  index.value = i;
  if (!current.value) return;
  if (CSS.highlights) CSS.highlights.set("chat-current", new Highlight(current.value.range));
  else current.value.message.classList.add("chat-find-current");
  nextTick(reveal);
}
function move(delta) {
  const length = matches.value.length;
  if (length) show((index.value + delta + length) % length);
}
function enter(event) {
  if (event.isComposing) return;
  event.preventDefault();
  move(event.shiftKey ? -1 : 1);
}
// Escape in the transcript normally interrupts the agent. Find owns it
// even when a click in the message list moved focus away from the input.
function escape(event) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]") ||
      (event.target !== document.body && !event.target.closest("#chat, #chat-find-open"))) return;
  event.preventDefault();
  event.stopPropagation();
  emit("close");
}
function search(previous) {
  clear();
  matches.value = findMessages(list, query.value.trim());
  if (CSS.highlights && matches.value.length) {
    const highlights = new Highlight();
    for (const match of matches.value) highlights.add(match.range);
    CSS.highlights.set("chat-matches", highlights);
  } else {
    for (const { message } of matches.value) message.classList.add("chat-find-match");
  }
  // Loading earlier messages or refreshing the transcript can renumber a match.
  const found = previous ? matches.value.findIndex(m => m.id === previous.id && m.occurrence === previous.occurrence) : 0;
  show(Math.max(0, found));
}
watch(query, () => search());
onMounted(() => {
  list = props.scroll.querySelector(".chat-list");
  observer = new MutationObserver(() => search(current.value));
  observer.observe(list, { subtree: true, childList: true, characterData: true, attributeFilter: ["open", "hidden"] });
  document.addEventListener("keydown", escape, true);
  focus();
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", escape, true);
  observer.disconnect();
  clear();
  for (const [pre, top] of codePositions) pre.scrollTop = top;
});
</script>

<template>
  <div class="chat-find" role="search" aria-label="Chat messages" @click.stop>
    <div class="find-row">
      <input ref="input" v-model="query" type="search" aria-label="Find in chat" placeholder="Find in chat"
        autocapitalize="none" autocomplete="off" spellcheck="false" enterkeyhint="next"
        @keydown.enter="enter">
      <div class="find-count" role="status" aria-atomic="true">
        <span>{{ count }}</span><small v-if="limited">{{ history ? "Loaded" : "Recent" }}<span> messages</span> only</small>
      </div>
      <button type="button" class="prev" title="Previous match" aria-label="Previous match" :disabled="matches.length < 2" @mousedown.prevent @click="move(-1)">
        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m5 12 5-5 5 5"/></svg>
      </button>
      <button type="button" class="next" title="Next match" aria-label="Next match" :disabled="matches.length < 2" @mousedown.prevent @click="move(1)">
        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m5 8 5 5 5-5"/></svg>
      </button>
      <button v-if="offerEarlier" class="go" type="button" :disabled="history.busy" @mousedown.prevent @click="emit('earlier')">
        {{ history.busy ? "Loading…" : history.error ? "Try again" : "Load earlier" }}
      </button>
      <button v-else class="go" type="button" :disabled="!current" @click="emit('close', current)">Go to message</button>
      <button class="cancel" type="button" @click="emit('close')">Cancel</button>
    </div>
  </div>
</template>

<style scoped>
.chat-find { flex: none; container-type: inline-size; width: min(100% - 32px, 820px); margin-inline: auto; border-bottom: 1px solid var(--edge) }
.find-row { display: grid; align-items: center; gap: 0 4px; padding-block: 6px;
  grid-template-columns: minmax(0, 1fr) auto 44px 44px auto auto; grid-template-areas: "query count prev next go cancel" }
input[type=search] { grid-area: query; box-sizing: border-box; width: 100%; min-width: 0; height: 38px; appearance: none; padding: 0 12px; border: 0;
  border-radius: 10px; background: color-mix(in srgb, CanvasText 7%, Canvas); color: CanvasText; font: inherit; font-size: 16px }
input:focus { outline: 2px solid var(--chat-accent); outline-offset: -1px }
.find-count { grid-area: count; display: grid; justify-items: center; font-size: 13px; color: var(--muted); padding: 0 4px;
  font-variant-numeric: tabular-nums; text-align: center }
small { font-size: 11px }
button { cursor: pointer; border: 0; padding: 0 6px; background: none; font: inherit; font-size: 14px; font-weight: 600;
  min-height: 44px; color: light-dark(#1159b5, #8ab9ff); border-radius: 9px }
button:disabled { color: var(--muted); opacity: .55; cursor: default }
@media (hover: hover) { button:enabled:hover { background: color-mix(in srgb, var(--chat-accent) 10%, transparent) } }
svg { display: block; margin: auto; width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
.prev { grid-area: prev }
.next { grid-area: next }
.go { grid-area: go }
.cancel { grid-area: cancel; font-weight: 500 }
@container (max-width: 590px) {
  .find-row { padding-block: 4px 0; grid-template-columns: 1fr 44px 44px auto auto; gap: 0;
    grid-template-areas: "query query query query cancel" "count prev next go go" }
  .find-count { justify-items: start; text-align: left; padding: 0; line-height: 1.2 }
  .go { padding-inline: 6px 0; justify-self: end }
  .cancel { padding-inline: 12px 0; justify-self: end }
}
@container (max-width: 322px) { small span { display: none } }
</style>
