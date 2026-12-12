<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { store } from "../store.js";
import { desktop } from "../platform.js";
import { renderSafeMarkdown } from "../iphone-markdown.js";

// Opening the reader never creates a Conversation stream or detaches tmux.
// On wide desktops the attached pane stays usable next to the reader.
const emit = defineEmits(["close"]);
const { host, selected: id, pane } = store;
const terminal = document.getElementById("terminal");
const wide = desktop && matchMedia("(min-width: 1040px)");
const side = ref(!!wide?.matches);
const dialog = useTemplateRef("dialog");
const log = useTemplateRef("log");
const messages = shallowRef([]);
const status = ref("Looking up the linked thread…");
const more = ref(false), busy = ref(false), changed = ref(false), away = ref(false);
let live = true, thread, timer;
const headerHeight = ref(0);
const measure = () => { headerHeight.value = terminal.offsetTop; };
const observer = new ResizeObserver(measure);
const current = () => live && store.online && !store.switching && store.host === host && store.selected === id &&
  store.pane === pane && !store.chat && store.snapshot.sessions?.find(s => s.id === id)?.agent === "codex";
watch(current, valid => { if (!valid) emit("close"); }, { flush: "sync" });

function latest() {
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
  away.value = false;
}
function scrolled() {
  const el = log.value;
  away.value = el.scrollHeight - el.clientHeight - el.scrollTop > 30;
}
async function update() {
  clearTimeout(timer);
  if (busy.value || !current() || document.hidden || changed.value) return;
  busy.value = true;
  try {
    const page = await store.forms.call("CodexMessages", { id });
    if (!current()) return;
    if (!page?.thread || !Array.isArray(page.items)) throw Error();
    if (thread && thread !== page.thread) {
      changed.value = true;
      throw Error();
    }
    thread = page.thread;
    const items = page.items.filter(item => ["user", "assistant"].includes(item.role) && typeof item.text === "string");
    more.value = !!page.more;
    status.value = items.length ? "" : "No text messages yet. Continue in Terminal.";
    const previous = messages.value;
    if (items.length !== previous.length || items.some((m, i) => m.id !== previous[i].id || m.text !== previous[i].text)) {
      const follow = !away.value;
      messages.value = items.map(m => ({ ...m, html: m.role === "assistant" ? renderSafeMarkdown(m.text) : "" }));
      await nextTick();
      if (current() && follow) latest();
    }
    if (current()) timer = setTimeout(update, 8000);
  } catch (e) {
    if (!current()) return;
    messages.value = [];
    more.value = false;
    away.value = false;
    const error = String(e);
    status.value = changed.value ? "The linked thread changed. Close and reopen Codex chat to read it."
      : error.includes("unknown method") ? "Update Moomux on this computer to read Codex chat."
      : error.includes("no saved Codex thread") ? "This session has no linked thread. Keep using Terminal here. For a new conversation, Start fresh can link Codex through its session hook."
      : error.includes("no live Codex") ? "Codex isn’t active in this terminal."
      : "Couldn’t verify this conversation. Check the terminal and try again.";
  } finally { busy.value = false; }
}
function resize() {
  side.value = !!wide?.matches;
  if (dialog.value) {
    if (side.value && dialog.value.open) dialog.value.close();
    if (!side.value && !dialog.value.open) dialog.value.showModal();
  }
}
function visibility() {
  clearTimeout(timer);
  if (!document.hidden) update();
}
onMounted(() => {
  measure();
  observer.observe(terminal);
  document.addEventListener("visibilitychange", visibility);
  if (wide) wide.addEventListener("change", resize);
  resize();
  update();
});
onBeforeUnmount(() => {
  live = false;
  observer.disconnect();
  clearTimeout(timer);
  document.removeEventListener("visibilitychange", visibility);
  if (wide) wide.removeEventListener("change", resize);
});
</script>

<template>
  <dialog ref="dialog" class="codex-reader" :class="{ side }" :style="side ? { top: headerHeight + 'px' } : {}" aria-label="Codex messages"
    @cancel.prevent="emit('close')" @keydown.esc.stop.prevent="emit('close')">
    <div class="reader-title">
      <strong>Codex chat</strong>
      <span>Read only</span>
      <button type="button" aria-label="Close Codex chat" @click="emit('close')">Close</button>
    </div>
    <div ref="log" class="messages" role="log" aria-label="Messages" @scroll="scrolled">
      <p v-if="more" class="notice">Earlier messages are in Terminal.</p>
      <div v-if="status" class="notice" role="status">
        <p>{{ status }}</p>
        <button v-if="!busy" type="button" @click="emit('close')">Return to Terminal</button>
      </div>
      <article v-for="m in messages" :class="m.role" :key="m.id">
        <b>{{ m.role === "user" ? "You" : "Codex" }}</b>
        <div v-if="m.role === 'user'" class="prompt">{{ m.text }}</div>
        <div v-else v-html="m.html"></div>
        <small v-if="m.cut">See the full message in Terminal.</small>
      </article>
    </div>
    <div v-if="!status || !changed" class="reader-controls">
      <button v-if="away" type="button" @click="latest">Jump to latest</button>
      <span v-else>{{ status ? "Text messages only" : "Reply in Terminal" }}</span>
      <button v-if="!changed" type="button" :disabled="busy" aria-label="Refresh messages" @click="update">{{ busy ? "Checking…" : "Refresh" }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.codex-reader { color: CanvasText; background: Canvas; padding: 0; border: 1px solid var(--edge); border-radius: 18px;
  box-sizing: border-box; width: min(620px, 100% - 20px); height: min(820px, 90dvh); max-height: 90dvh; overflow: hidden }
.codex-reader[open], .codex-reader.side { display: flex; flex-direction: column }
.codex-reader::backdrop { background: #10182899 }
.codex-reader.side { position: absolute; inset: 0 0 0 auto; margin: 0; border: 0; border-left: 1px solid var(--edge);
  border-radius: 0; width: 360px; height: auto; max-height: none; margin-block: 0 }
:global(#detail:has(> .codex-reader.side)) { position: relative }
:global(#detail:has(> .codex-reader.side) > #terminal) { margin-right: 360px }
.reader-title, .reader-controls { display: flex; align-items: center; gap: 10px; padding: 6px 14px;
  border-bottom: 1px solid var(--edge); font-size: 16px }
.reader-controls { border-bottom: 0; border-top: 1px solid var(--edge) }
.reader-title span { background: color-mix(in srgb, CanvasText 7%, Canvas); padding: 4px 8px; border-radius: 12px }
.reader-title span, .reader-controls span, small, .notice { font-size: 13px; line-height: 1.5; color: var(--muted) }
button { min-height: 44px; background: transparent; padding: 0 6px; font: inherit; font-size: 14px; font-weight: 600;
  color: light-dark(#1159b5,#8ab9ff); cursor: pointer; border: none }
button:last-child { margin-left: auto }
.notice { padding: 12px; border-radius: 12px; background: color-mix(in srgb, CanvasText 5%, Canvas) }
.notice p { margin: 0 0 6px }
.messages { flex: 1; overflow: auto; padding: 16px; line-height: 1.5; font-size: 15px; overflow-wrap: anywhere }
article { margin-bottom: 18px }
article > b { display: block; font-size: 12px; color: var(--muted); margin-bottom: 5px }
.user { margin-left: 10% }
.user b { text-align: right }
.prompt { white-space: pre-wrap; background: color-mix(in srgb, AccentColor 12%, Canvas); padding: 10px 14px; border-radius: 14px 14px 4px 14px }
article :deep(p) { margin: 4px 0 10px }
article :deep(pre) { overflow: auto }
</style>
