<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef } from "vue";
import { createFeed } from "../chat-feed.js";
import { matchingQuestion } from "../chat-menu.js";
import ChatFoot from "./ChatFoot.vue";
import ChatItem from "./ChatItem.vue";
import ChatRecap from "./ChatRecap.vue";
import { readingProgress } from "../chat-read.js";

// One session's chat: the core's conversation as messages that scroll in their own area, and the
// composer below them. ChatView.vue mounts it for store.chat and unmounts it to close the chat, which
// ends the conversation stream.
const props = defineProps({ chat: { type: Object, required: true } });
const { host, id, root, invoke, Channel } = props.chat;
const OLD_CORE = 'unknown method "Conversation"';
const feed = createFeed(root, host, id);
// A live single choice moves to the footer until it is answered. Keep the
// original node in the feed so its result still joins it in history.
const menu = shallowRef(null);
const question = computed(() => matchingQuestion(feed.list.at(-1), menu.value));
const messages = computed(() => question.value ? feed.list.slice(0, -1) : feed.list);
provide("chatMenu", { menu, question });
const status = ref("");
const history = ref(null);
const recap = ref(null);
const progress = readingProgress(host, id);
const since = shallowRef(null);
const running = computed(() => `${feed.shells.size} shell${feed.shells.size === 1 ? "" : "s"} running: ${[...feed.shells.values()].join(", ")}`);
const scroll = useTemplateRef("scroll");
const foot = useTemplateRef("foot");
let live = true, retry, fit;

// Keep the last message in view while the area shrinks: the keyboard, a menu, a longer message.
// A scroll seen after the area shrank, before the observer, says nothing about the reader.
let pinned = true, height = 0;
const atBottom = () => scroll.value.scrollHeight - scroll.value.scrollTop - scroll.value.clientHeight < 40;
// Scrolled up: a button over the message box brings the latest message back.
const away = ref(false);
const onScroll = () => { away.value = !atBottom(); if (scroll.value.clientHeight === height) pinned = !away.value; };
const toBottom = () => scroll.value.scrollTo({ top: scroll.value.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

// Reconnecting replays the newest items. The start of that window may have moved,
// so keep a visible row at its offset instead of keeping the old scrollTop.
const rows = () => scroll.value.querySelectorAll(".chat-list > [data-chat-id]");
function readingPosition(items) {
  const ids = items && new Set(items.map(item => item.id));
  const view = scroll.value.getBoundingClientRect();
  for (const row of rows()) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= view.bottom) break;
    if (bounds.bottom > view.top && (!ids || ids.has(row.dataset.chatId))) {
      return { id: row.dataset.chatId, offset: bounds.top - view.top };
    }
  }
}

function remember() {
  if (!scroll.value || !scroll.value.clientHeight) return;
  if (atBottom()) return progress.latest();
  const view = scroll.value.getBoundingClientRect();
  for (const row of [...rows()].reverse()) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= view.bottom && rect.bottom > view.top) {
      progress.visible(row.dataset.chatId);
      break;
    }
  }
}

function visibilityChanged() {
  if (document.hidden) remember();
  else if (!since.value) since.value = progress.resume(feed.list);
}

function firstNewReply() {
  pinned = false;
  const divider = scroll.value.querySelector(".chat-unread");
  divider?.focus({ preventScroll: true });
  divider?.scrollIntoView({ block: "start" });
  onScroll();
}

function markRead() {
  progress.latest();
  since.value = null;
}

function setHistory(frame) {
  history.value = frame.more && frame.before ? { before: frame.before, busy: false, error: false } : null;
}

async function loadEarlier() {
  const request = history.value;
  if (!request || request.busy) return;
  request.busy = true;
  request.error = false;
  let page;
  try {
    page = await props.chat.action("ConversationHistory", { id, before: request.before });
    if (!page?.items?.length || (page.more && (!page.before || page.before === request.before))) throw new Error();
  } catch {
    request.busy = false;
    request.error = true;
    return;
  }
  // Any stream reset replaces the request, even if a reconnect reuses its cursor.
  if (!live || history.value !== request) return;
  const anchor = readingPosition();
  const bottom = scroll.value.scrollHeight - scroll.value.scrollTop;
  setHistory(page);
  feed.prepend(page);
  await nextTick();
  if (!live) return;
  // A split work log can lose its old first row when the call and result rejoin.
  if (!restore(anchor)) scroll.value.scrollTop = scroll.value.scrollHeight - bottom;
  onScroll();
}

function restore(anchor) {
  const row = anchor && [...rows()].find(el => el.dataset.chatId === anchor.id);
  if (!row) return false;
  scroll.value.scrollTop += row.getBoundingClientRect().top - scroll.value.getBoundingClientRect().top - anchor.offset;
  return true;
}

async function apply(frame) {
  const wasAtBottom = atBottom();
  const anchor = frame.reset && !wasAtBottom && readingPosition(frame.items || []);
  status.value = frame.reset && !frame.items?.length ? "No messages yet. Start with a question below." : "";
  // A result can reach us before the pane stops echoing the old choices.
  const pending = question.value && feed.list.at(-1);
  if (pending && frame.items?.some(item => item.kind === "tool_result" && item.tool_id === pending.toolId)) menu.value = null;
  if (frame.reset) setHistory(frame);
  if (frame.reset || frame.recap) recap.value = frame.recap || null;
  feed.apply(frame);
  const update = progress.frame(frame, feed.list);
  if (update !== undefined) since.value = update;
  if (since.value?.first && !feed.list.some(n => n.t === "assistant" && n.itemId === since.value.first)) {
    since.value = progress.resume(feed.list);
  }
  await nextTick();
  if (!live) return;
  if (!restore(anchor) && (frame.reset || wasAtBottom)) scroll.value.scrollTop = scroll.value.scrollHeight;
  away.value = !atBottom();
  if (!document.hidden && !since.value && !away.value) progress.latest();
}
function connect() {
  const frames = new Channel();
  frames.onmessage = frame => { if (live) apply(frame); };
  invoke("conversation", { host, id, frames }).then(() => {}, error => {
    if (!live) return;
    const text = String(error);
    if (text.includes(OLD_CORE)) { status.value = "Chat needs a newer moomux on this computer."; return; }
    status.value = text.includes("chat works with claude sessions only") ? "Chat is unavailable for this agent. Use Terminal instead."
      : text.includes("no claude conversation") ? "Waiting for Claude to start. You can also open Terminal."
      : "Reconnecting to chat…";
    // A fixed 2 s retry like watch; back off if a refusing core gets hammered.
    retry = setTimeout(connect, 2000);
  });
}

// Commands, quotes and review notes all go through the same editable draft.
provide("chatDraft", text => foot.value.appendDraft(text));
// What Claude runs now, for the busy line; and the questions shown, so the menu needs no copy of one.
provide("chatActivity", feed.activity);
provide("chatAsked", () => feed.list.filter(n => n.t === "ask" && !n.plan).flatMap(n => n.questions.map(q => q.q)).slice(-4));
provide("chatSent", {
  add(prompt) {
    const mine = feed.send(prompt);
    nextTick(() => { scroll.value.scrollTop = scroll.value.scrollHeight; });
    return mine;
  },
  fail: mine => feed.fail(mine),
});

defineExpose({ focus: () => foot.value.focus(), appendDraft: text => foot.value.appendDraft(text) });

onMounted(() => {
  fit = new ResizeObserver(() => {
    height = scroll.value.clientHeight;
    if (!pinned) return;
    // When the area grows (the keyboard hides), WebKit on iOS clamps scrollTop
    // but leaves its native scroll view on the old offset, and the messages
    // catch up with the message box about half a second later. Only a script
    // scroll that changes scrollTop moves that view: step off the bottom and
    // back, in the same frame.
    scroll.value.scrollTop = scroll.value.scrollHeight - scroll.value.clientHeight - 1;
    scroll.value.scrollTop = scroll.value.scrollHeight;
  });
  document.addEventListener("visibilitychange", visibilityChanged);
  fit.observe(scroll.value);
  // A thumbnail may finish loading after its conversation frame is rendered.
  fit.observe(scroll.value.querySelector(".chat-list"));
  fit.observe(scroll.value.querySelector(".chat-sent"));
  connect();
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", visibilityChanged);
  if (!document.hidden) remember();
  live = false;
  feed.leave();
  clearTimeout(retry);
  fit?.disconnect();
  invoke("conversation_stop").catch(() => {});
});
</script>

<template>
  <ChatRecap v-if="recap || since" :recap="recap" :id="id" :root="root" :since="since" :question="!!question"
    @first="firstNewReply" @read="markRead" />
  <div ref="scroll" class="chat-scroll" @scroll="onScroll">
    <div v-if="history" class="chat-history">
      <button type="button" :disabled="history.busy" @click="loadEarlier">{{ history.busy ? "Loading…" : "Load earlier messages" }}</button>
      <p v-if="history.error" role="alert">Couldn’t load earlier messages. Try again or open Terminal.</p>
    </div>
    <div class="chat-list" role="log">
      <template v-for="node in messages" :key="node.key">
        <div v-if="since?.first && node.itemId === since.first" class="chat-unread" tabindex="-1">New replies</div>
        <ChatItem :node="node" :chat="chat" />
      </template>
    </div>
    <p v-if="messages.at(-1)?.matched" role="status" class="chat-recorded">In chat</p>
    <div class="chat-sent">
      <template v-for="node in feed.sent" :key="node.key">
        <ChatItem :node="node" :chat="chat" />
        <div v-if="node.pending && node.returned && !node.submitted" class="chat-receipt" role="status">Sending…</div>
        <div v-if="node.pending && node.submitted" class="chat-receipt">
          <span role="status">{{ node.uncertain ? "Connection lost. Check before sending again." : "Awaiting confirmation" }}</span>
          <button type="button" @click="chat.onTerminal">Check in Terminal</button>
          <button type="button" aria-label="Dismiss unconfirmed message" @click="feed.dismiss(node)">Dismiss</button>
        </div>
      </template>
    </div>
    <p class="chat-running" :hidden="!feed.shells.size">{{ running }}</p>
  </div>
  <div class="chat-jump-anchor"><button type="button" class="chat-jump" :hidden="!away" aria-label="Scroll to latest" title="Scroll to latest" @click="toBottom"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg></button></div>
  <p class="chat-status" role="status">{{ status }}</p>
  <ChatFoot ref="foot" :chat="chat" />
</template>
