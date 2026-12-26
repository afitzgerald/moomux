<script setup>
import { computed, nextTick, onBeforeUnmount, provide, ref, useTemplateRef } from "vue";
import { createFeed } from "../chat-feed.js";
import ChatCow from "./ChatCow.vue";
import ChatWaiting from "./ChatWaiting.vue";
import ChatFoot from "./ChatFoot.vue";
import ChatTranscript from "./ChatTranscript.vue";
import ChatNotice from "./ChatNotice.vue";
import ChatPlan from "./ChatPlan.vue";

const { chat } = defineProps({ chat: { type: Object, required: true } });
const feed = createFeed(chat.root, chat.host, chat.id, chat.source.stepsLeave);
const transcript = useTemplateRef("transcript");
const foot = useTemplateRef("foot");
const { notice, status, readOnlyHint, connecting, connect, reloadHistory, question, thread, composerKey, composer,
  choices, selected, select } = chat.source.useConversation(chat, feed, transcript);
// A new Claude chat, once its first read says it is empty. Codex explains an empty chat in its notice.
const starting = computed(() => chat.source.terminalInput && !!status.value && !feed.list.length && !feed.sent.length);
const standalone = computed(() => notice.value && (!composer.value || notice.value.unavailable));
// Draft actions and delivery tracking follow the open conversation, even when
// the host changes its reply capability between two reads of the same thread.
const appendDraft = (...message) => foot.value?.appendDraft(...message);
provide("chatDraft", computed(() => composer.value ? appendDraft : null));
// A turn is running or waits for an answer. ChatFoot writes it; a read-only chat has no foot, so nobody knows.
provide("chatWorking", ref());
provide("chatOpened", feed.opened);
provide("chatSent", {
  add(prompt, message) {
    const mine = feed.send(prompt, message);
    nextTick(() => transcript.value?.latest(mine));
    return mine;
  },
  fail: mine => feed.fail(mine),
  dismiss: mine => feed.dismiss(mine),
});
onBeforeUnmount(feed.leave);

// A repeated prompt can give two chats the same title within one minute.
// Keep the label while reading, but select and refresh only by thread ID.
const options = computed(() => {
  const list = choices?.value || [];
  const counts = new Map();
  for (const { title } of list) counts.set(title, (counts.get(title) || 0) + 1);
  return list.map((choice, i) => {
    const duplicate = choice.title && counts.get(choice.title) > 1;
    const label = duplicate ? `Chat ${i + 1} · ${choice.title}` : choice.title || `Conversation ${i + 1}`;
    const date = Date.parse(choice.started_at);
    const started = Number.isFinite(date) ? new Date(date).toLocaleString(undefined, {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      second: duplicate ? "2-digit" : undefined, timeZoneName: "shortGeneric",
    }) : "";
    return { ...choice, label, started };
  });
});
defineExpose({ focus: () => foot.value?.focus(), appendDraft });
</script>

<template>
  <ChatWaiting :chat="chat" />
  <ChatTranscript v-if="!standalone" ref="transcript" :chat="chat" :feed="feed" :question="!!question"
    @history-changed="reloadHistory">
    <div v-if="starting && !notice" class="chat-empty">
      <ChatCow />
      <p role="status"><strong>Ready when you are</strong>{{ status }}</p>
    </div>
  </ChatTranscript>
  <ChatNotice v-if="notice" :class="{ standalone }" :notice="notice" :busy="connecting" @retry="connect">
    <div v-if="options.length" class="chat-choices">
      <button v-for="choice in options" :key="choice.thread" type="button" :disabled="connecting" @click="select(choice)">
        <span>{{ choice.label }}</span>
        <small v-if="choice.started">Started {{ choice.started }}</small>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m6 3 5 5-5 5"/></svg>
      </button>
    </div>
  </ChatNotice>
  <p v-else-if="composer && !starting" class="chat-status" role="status">{{ status }}</p>
  <ChatFoot v-if="composer && !standalone" ref="foot" :key="composerKey" :thread="thread" :chat="chat"
    :composer="composer" :offline="!!notice || composer.offline">
    <ChatPlan :feed="feed" :id="JSON.stringify([chat.host, chat.id, thread])" @jump="transcript.jumpTo($event)" @resize="transcript?.settle()" />
  </ChatFoot>
  <div v-if="!composer && (!notice || (selected && notice.retry && !notice.action))" class="chat-controls">
    <div role="status">
      <div class="chat-read-title">
        <strong>{{ notice ? "Read only" : status }}</strong>
        <span v-if="selected" :title="selected.label">{{ selected.label }}</span>
      </div>
      <span v-if="readOnlyHint" class="chat-read-hint">{{ readOnlyHint }}</span>
    </div>
    <div class="chat-read-actions">
      <button v-if="selected" type="button" :disabled="connecting" aria-label="Choose another conversation" @click="select(null)">Switch chat</button>
      <button v-if="!notice" type="button" :disabled="connecting" aria-label="Refresh messages" @click="connect">{{ connecting ? "Checking…" : "Refresh" }}</button>
    </div>
  </div>
</template>

<style scoped>
.standalone { width: min(100% - 32px, 480px); box-sizing: border-box; margin: auto; padding: 20px; overflow: auto }
.chat-choices { display: grid; gap: 8px; margin-top: 16px }
.chat-choices button { display: grid; grid-template-columns: minmax(0, 1fr) 16px; align-items: center; gap: 4px 12px;
  text-align: left; min-height: 52px; border-radius: 12px; cursor: pointer; padding: 12px; border: 1px solid var(--edge);
  font: inherit; font-weight: 600; background: Canvas; color: CanvasText }
.chat-choices span { overflow-wrap: anywhere }
.chat-choices button:hover { border-color: var(--chat-accent) }
.chat-choices small { grid-column: 1; font-size: 13px; color: var(--muted); font-weight: 400 }
.chat-choices svg { grid-area: 1 / 2 / 3; color: var(--muted) }
.chat-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px;
  width: min(100% - 32px, var(--chat-column)); margin: 0 auto; border-top: 1px solid var(--edge); font-size: 13px; color: var(--muted) }
.chat-controls [role="status"] { flex: 1 1 250px; min-width: 0; padding-block: 8px; line-height: 1.4; overflow-wrap: anywhere }
.chat-read-title { display: flex; align-items: baseline; gap: 6px }
.chat-read-title strong { flex: none; max-width: 100%; font-weight: 600; color: CanvasText }
.chat-read-title span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.chat-read-title span::before { content: "· " }
.chat-read-hint { display: block }
.chat-read-actions { display: flex; margin-left: auto; gap: 12px }
.chat-controls button { flex-shrink: 0; min-height: 44px; cursor: pointer; border: none; background: transparent; font: inherit;
  font-size: 14px; font-weight: 600; color: light-dark(#1159b5, #8ab9ff) }
.chat-controls button:disabled { opacity: .6; cursor: default }
</style>
