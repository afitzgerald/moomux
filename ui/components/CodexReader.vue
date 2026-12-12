<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { store } from "../store.js";
import { desktop } from "../platform.js";
import { createFeed } from "../chat-feed.js";
import ChatTranscript from "./ChatTranscript.vue";
import ChatNotice from "./ChatNotice.vue";

// Opening the reader never creates a Conversation stream or detaches tmux.
// On wide desktops the attached pane stays usable next to the reader.
const emit = defineEmits(["close"]);
const { host, selected: id, pane } = store;
const terminal = document.getElementById("terminal");
const wide = desktop && matchMedia("(min-width: 1040px)");
const side = ref(!!wide?.matches);
const dialog = useTemplateRef("dialog");
const chat = { host, id, onTerminal: () => emit("close") };
const feed = createFeed(undefined, host, id);
const transcript = useTemplateRef("transcript");
const notice = shallowRef({ text: "Opening Codex chat…" });
// On a phone the reader covers Terminal. Closing it is the first step.
// With Terminal alongside the reader the user can leave both open.
const sessionHelp = {
  title: "Confirm the open chat",
  get text() {
    const next = side.value ? "choose Retry" : "reopen Codex chat";
    return `In Codex, enter /status and open the Session tab. Leave the session ID visible, then ${next}.`;
  },
  get retry() { return side.value; },
};
const busy = ref(false);
let live = true, changed = false, thread, timer, previous;
const headerHeight = ref(0);
const measure = () => { headerHeight.value = terminal.offsetTop; };
const observer = new ResizeObserver(measure);
const current = () => live && store.online && !store.switching && store.host === host && store.selected === id &&
  store.pane === pane && !store.chat && store.snapshot.sessions?.find(s => s.id === id)?.agent === "codex";
watch(current, valid => { if (!valid) emit("close"); }, { flush: "sync" });

async function update() {
  clearTimeout(timer);
  if (busy.value || !current() || document.hidden || changed) return;
  busy.value = true;
  try {
    const page = await store.forms.call("CodexMessages", { id });
    if (!current()) return;
    if (!page?.thread || !Array.isArray(page.items)) throw Error();
    if (thread && thread !== page.thread) {
      changed = true;
      throw Error();
    }
    thread = page.thread;
    // Only text belongs in a read-only snapshot. Ignore tool and action fields.
    const items = page.items.filter(m => ["user", "assistant"].includes(m.role) && typeof m.text === "string")
      .map(({ id, role, text, cut }) => ({ id, kind: "text", role, text, cut: !!cut }));
    if (!items.length) feed.list.splice(0);
    notice.value = items.length ? null : { text: "No text messages yet. Continue in Terminal." };
    const more = !!page.more;
    if (items.length && (!previous || more !== previous.more || items.length !== previous.items.length ||
        items.some((m, i) => {
          const old = previous.items[i];
          return m.id !== old.id || m.role !== old.role || m.text !== old.text || m.cut !== old.cut;
        }))) {
      await nextTick();
      if (!current()) return;
      await transcript.value.apply({ reset: true, transcript: "codex:" + thread, more, items });
    }
    previous = { more, items };
    if (current()) timer = setTimeout(update, 8000);
  } catch (e) {
    if (!current()) return;
    previous = undefined;
    feed.list.splice(0);
    const error = String(e);
    if (changed) {
      notice.value = { title: "The conversation changed", text: "Close and reopen Codex chat to read the new conversation." };
    } else if (error.includes("unknown method")) {
      notice.value = { title: "Update required", text: "Update Moomux on the computer running Codex to read this chat." };
    } else if (error.includes("cannot verify the saved Codex thread: show /status in Codex")) {
      notice.value = sessionHelp;
    } else if (error.includes("no live Codex")) {
      notice.value = { title: "Codex isn’t running here", text: "Check Terminal, then retry when Codex is active.", retry: true };
    } else {
      notice.value = {
        title: "Can’t open this chat",
        text: error.includes("no saved Codex thread") || error.includes("cannot verify")
          ? "Moomux can’t tell which conversation is open. You can keep working in Terminal."
          : "Couldn’t load messages from this computer. Check the connection and try again.",
        retry: true,
      };
    }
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
    <div v-if="notice" class="reader-notice">
      <ChatNotice :notice="notice" :busy="busy" @retry="update" @terminal="chat.onTerminal" />
    </div>
    <ChatTranscript v-else ref="transcript" :chat="chat" :feed="feed" />
    <div v-if="!notice?.title" class="reader-controls">
      <span>{{ notice ? "Text messages only" : "Reply in Terminal" }}</span>
      <button type="button" :disabled="busy" aria-label="Refresh messages" @click="update">{{ busy ? "Checking…" : "Refresh" }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.codex-reader { color: CanvasText; background: Canvas; padding: 0; border: 1px solid var(--edge); border-radius: 18px;
  box-sizing: border-box; width: min(620px, 100% - 20px); height: min(820px, 90dvh); max-height: 90dvh; overflow: hidden }
.codex-reader[open], .codex-reader.side { display: flex; flex-direction: column }
.codex-reader::backdrop { background: #10182899 }
.codex-reader:not(.side):has(.reader-notice) { height: fit-content }
.codex-reader.side { position: absolute; inset: 0 0 0 auto; margin: 0; border: 0; border-left: 1px solid var(--edge);
  border-radius: 0; width: 360px; height: auto; max-height: none; margin-block: 0 }
:global(#detail:has(.codex-reader.side)) { position: relative }
:global(#detail:has(.codex-reader.side) > #terminal) { margin-right: 360px }
.reader-title, .reader-controls { display: flex; align-items: center; gap: 10px; padding: 6px 14px;
  border-bottom: 1px solid var(--edge); font-size: 16px }
.reader-controls { border-bottom: 0; border-top: 1px solid var(--edge) }
.reader-title span { background: color-mix(in srgb, CanvasText 7%, Canvas); padding: 4px 8px; border-radius: 12px }
.reader-title span, .reader-controls span { font-size: 13px; line-height: 1.5; color: var(--muted) }
.reader-title button, .reader-controls button { min-height: 44px; background: transparent; padding: 0 6px; font: inherit; font-size: 14px; font-weight: 600;
  color: light-dark(#1159b5,#8ab9ff); cursor: pointer; border: none }
.reader-title button:last-child, .reader-controls button:last-child { margin-left: auto }
.reader-notice { flex: 1; overflow: auto }
.reader-controls button:disabled { opacity: .6; cursor: default }
</style>
