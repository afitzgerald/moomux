<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import ChatFind from "./ChatFind.vue";
import ChatItem from "./ChatItem.vue";
import ChatRecap from "./ChatRecap.vue";
import { revealMatch } from "../chat-find.js";
import { readingProgress } from "../chat-read.js";

// Both live streams and refreshed snapshots deliver frames to the same transcript.
const props = defineProps({ chat: Object, feed: Object, question: Boolean });
const emit = defineEmits(["historyChanged"]);
const { host, id, root } = props.chat;
const { feed } = props;
const messages = computed(() => props.question ? feed.list.slice(0, -1) : feed.list);
const history = ref(null);
const historyRevision = ref(0);
const limited = ref(false);
const hasEarlier = ref(false);
const recap = ref(null);
const progress = readingProgress(host, id);
const since = shallowRef(null);
const running = computed(() => `${feed.shells.size} shell${feed.shells.size === 1 ? "" : "s"} running: ${[...feed.shells.values()].join(", ")}`);
const scroll = useTemplateRef("scroll");
const find = useTemplateRef("find");
const origin = shallowRef(null);
let live = true, fit, transcript;

// Follow replies until the reader scrolls away or picks a search result.
let reading = null, height = 0, lastAutoScrollTop;
const atBottom = () => scroll.value.scrollHeight - scroll.value.scrollTop - scroll.value.clientHeight < 40;
// Scrolled up: a button over the message box brings the latest message back.
const away = ref(false);
function moveTo(top) {
  const area = scroll.value;
  area.scrollTop = top;
  lastAutoScrollTop = area.scrollTop;
}
function followLatest() {
  reading = null;
  moveTo(scroll.value.scrollHeight);
  away.value = false;
}
function onScroll(event) {
  if (origin.value) return;
  // A resize can clamp the scroll position before the observer runs.
  // A receipt can also grow between our own scroll and its event.
  const area = scroll.value;
  if (event && (area.clientHeight !== height || area.scrollTop === lastAutoScrollTop)) return;
  away.value = !atBottom();
  // Closing Find while everything fits cannot change where we were reading.
  if (area.scrollHeight === area.clientHeight) return;
  lastAutoScrollTop = undefined;
  reading = away.value ? { top: area.scrollTop } : null;
}

// A jump chooses a message even if the keyboard is down and every row
// fits. Keep its transcript ID because reconnecting replaces DOM nodes.
function rememberJump(row, target = row) {
  const area = scroll.value;
  const id = row?.dataset.chatId;
  const fits = area.scrollHeight === area.clientHeight;
  if (!id || (!fits && !away.value)) return;
  const top = row.getBoundingClientRect().top;
  if (fits) {
    const rect = target.getBoundingClientRect();
    reading = { id, center: rect.top - top + rect.height / 2 };
  } else {
    reading = { id, offset: top - area.getBoundingClientRect().top };
  }
  lastAutoScrollTop = area.scrollTop;
}

const toBottom = () => scroll.value.scrollTo({ top: scroll.value.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

// Reconnecting replays the newest items. The start of that window may have moved,
// so keep a visible row at its offset instead of keeping the old scrollTop.
const rows = () => scroll.value.querySelectorAll(".chat-list > [data-chat-id]");
function readingPosition(items) {
  const ids = items && new Set(items.map(item => item.id));
  if (!origin.value && reading?.id && (!ids || ids.has(reading.id))) return reading;
  const area = scroll.value;
  const view = area.getBoundingClientRect();
  // A reconnect can arrive while the keyboard is down. Anchor the row
  // at the saved position, even if the browser has clamped it to zero.
  const top = !origin.value && reading?.top != null
    ? view.top + Math.max(0, reading.top - area.scrollTop) : view.top;
  for (const row of rows()) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= view.bottom) break;
    if (bounds.bottom > top && (!ids || ids.has(row.dataset.chatId))) {
      return { id: row.dataset.chatId, offset: bounds.top - top };
    }
  }
}

function remember() {
  if (origin.value || !scroll.value || !scroll.value.clientHeight) return;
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
  const divider = scroll.value.querySelector(".chat-unread");
  divider?.focus({ preventScroll: true });
  divider?.scrollIntoView({ block: "start" });
  onScroll();
  rememberJump(divider?.nextElementSibling);
}

function markRead() {
  progress.latest();
  since.value = null;
}

function setHistory(frame) {
  limited.value = !!frame.more;
  history.value = frame.more && frame.before ? { before: frame.before, busy: false, error: false } : null;
}

async function loadEarlier(keepPage) {
  const request = history.value;
  if (!request || request.busy) return;
  const revision = historyRevision.value;
  const finder = origin.value;
  const wanted = () => live && historyRevision.value === revision &&
    (!keepPage || (origin.value === finder && keepPage()));
  request.busy = true;
  request.error = false;
  let page;
  try {
    const result = await props.chat.action("ConversationHistory", { id, before: request.before });
    page = props.chat.source.historyPage(result);
    if (!page?.items?.length || (page.more && page.before === request.before)) throw new Error();
  } catch (error) {
    if (wanted()) {
      request.error = true;
      // A transport failure can retry this page. A rejected boundary
      // needs a fresh page from the same open conversation.
      if (/invalid conversation cursor|conversation changed, reopen chat/i.test(String(error))) emit("historyChanged");
    }
    return;
  } finally {
    request.busy = false;
  }
  // Any stream reset replaces the request, even if a reconnect reuses its cursor.
  if (history.value !== request || !wanted()) return;
  const anchor = readingPosition();
  const bottom = scroll.value.scrollHeight - scroll.value.scrollTop;
  setHistory(page);
  hasEarlier.value = true;
  feed.prepend(page);
  await nextTick();
  if (!wanted()) return;
  // A split work log can lose its old first row when the call and result rejoin.
  if (!restore(anchor)) scroll.value.scrollTop = scroll.value.scrollHeight - bottom;
  onScroll();
  return page;
}

function restore(anchor) {
  const row = anchor && [...rows()].find(el => el.dataset.chatId === anchor.id);
  if (!row) return false;
  const area = scroll.value;
  const offset = anchor.offset ?? area.clientHeight / 2 - anchor.center;
  moveTo(area.scrollTop + row.getBoundingClientRect().top - area.getBoundingClientRect().top - offset);
  return true;
}

// Jump to the latest recorded user message. Pending bubbles are outside
// this list and cannot serve as proof of delivery.
function reviewMessages() {
  const list = scroll.value.querySelector(".chat-list");
  const last = [...list.querySelectorAll(":scope > .chat-msg.user")].at(-1)
    || [...list.querySelectorAll(":scope > .chat-msg.assistant")].at(-1) || list.lastElementChild;
  if (!last) return;
  last.tabIndex = -1;
  last.addEventListener("blur", () => last.removeAttribute("tabindex"), { once: true });
  last.scrollIntoView({ block: "center" });
  last.focus({ preventScroll: true });
}

// Matches are previews. Only an explicit jump changes where the reader left off.
function openFind() {
  if (find.value) return find.value.focus();
  remember();
  origin.value = { anchor: readingPosition(), bottom: atBottom(), top: scroll.value.scrollTop, focus: document.activeElement };
}
async function closeFind(match) {
  const start = origin.value;
  origin.value = null;
  // Find shows folded messages whole. Keep the one the reader chose open.
  match?.message.querySelector(".chat-more[aria-expanded=false]")?.click();
  await nextTick();
  if (!live) return;
  if (match) revealMatch(scroll.value, match);
  else if (!restore(start.anchor)) scroll.value.scrollTop = start.bottom ? scroll.value.scrollHeight : start.top;
  onScroll();
  if (match) {
    const row = match.message;
    rememberJump(row, match.range);
    row.tabIndex = -1;
    row.addEventListener("blur", () => row.removeAttribute("tabindex"), { once: true });
    row.focus({ preventScroll: true });
  } else {
    const target = start.focus.isConnected && start.focus !== document.body ? start.focus : document.getElementById("chat-find-open");
    target?.focus({ preventScroll: true });
  }
}
watch(() => messages.value.some(node => ["user", "assistant", "shell"].includes(node.t)), available => {
  props.chat.find.value = available ? openFind : null;
}, { immediate: true });

async function apply(frame, continuation) {
  // Hiding the keyboard can make the whole conversation fit. An incoming
  // reply should not take the reader away from a selected search result.
  const wasAtBottom = !reading && atBottom();
  const sameThread = transcript === frame.transcript;
  const anchor = frame.reset && sameThread && !continuation && !wasAtBottom && readingPosition(frame.items || []);
  if (frame.reset) {
    if (!sameThread) origin.value = null;
    transcript = frame.transcript;
    historyRevision.value++;
    if (continuation) {
      // Invalidate the old connection's in-flight pull, even if the
      // earlier messages and their cursor can stay on screen.
      if (history.value?.busy) history.value = { ...history.value, busy: false };
    } else {
      hasEarlier.value = false;
      setHistory(frame);
    }
  }
  if (frame.reset || frame.recap) recap.value = frame.recap || null;
  if (continuation) frame = { items: continuation };
  feed.apply(frame);
  const update = progress.frame(frame, feed.list);
  if (update !== undefined) since.value = update;
  if (since.value?.first && !feed.list.some(n => n.t === "assistant" && n.itemId === since.value.first)) {
    since.value = progress.resume(feed.list);
  }
  await nextTick();
  if (!live || origin.value) return;
  if (restore(anchor)) reading = anchor;
  else if (frame.reset || wasAtBottom) followLatest();
  away.value = !atBottom();
  if (!document.hidden && !since.value && !away.value) progress.latest();
}

defineExpose({
  apply, limited, hasEarlier,
  retainHistory: () => !!reading || !!origin.value || hasEarlier.value || !!history.value?.busy,
  latest: followLatest,
});

onMounted(() => {
  fit = new ResizeObserver(() => {
    const area = scroll.value;
    const resized = height !== area.clientHeight;
    height = area.clientHeight;
    if (origin.value) return find.value?.reveal();
    if (reading) {
      // A temporarily taller viewport can clamp the offset to zero.
      if (resized || area.scrollTop === lastAutoScrollTop) {
        if (reading.id) restore(reading);
        else moveTo(reading.top);
      }
      away.value = !atBottom();
      return;
    }
    // When the area grows (the keyboard hides), WebKit on iOS clamps scrollTop
    // but leaves its native scroll view on the old offset, and the messages
    // catch up with the message box about half a second later. Only a script
    // scroll that changes scrollTop moves that view: step off the bottom and
    // back, in the same frame.
    area.scrollTop = area.scrollHeight - area.clientHeight - 1;
    followLatest();
  });
  document.addEventListener("visibilitychange", visibilityChanged);
  fit.observe(scroll.value);
  // A thumbnail may finish loading after its conversation frame is rendered.
  fit.observe(scroll.value.querySelector(".chat-list"));
  fit.observe(scroll.value.querySelector(".chat-sent"));
});
onBeforeUnmount(() => {
  props.chat.find.value = null;
  document.removeEventListener("visibilitychange", visibilityChanged);
  if (!document.hidden) remember();
  live = false;
  fit?.disconnect();
});
</script>

<template>
  <ChatFind v-if="origin" ref="find" :scroll="scroll" :history="history" :limited="limited" :has-earlier="hasEarlier"
    :history-revision="historyRevision" :load-earlier="loadEarlier" @close="closeFind" />
  <ChatRecap v-if="recap || since" :recap="recap" :id="id" :root="root" :since="since" :question="question"
    @first="firstNewReply" @read="markRead" />
  <div ref="scroll" class="chat-scroll" @scroll="onScroll">
    <div v-if="history && !find?.offerEarlier" class="chat-history">
      <button type="button" :disabled="history.busy" @click="loadEarlier()">{{ history.busy ? "Loading…" : "Load earlier messages" }}</button>
      <p v-if="history.error" role="alert">Couldn’t load earlier messages. Try again.</p>
    </div>
    <p v-else-if="limited && !origin && chat.source.terminalInput" class="chat-history chat-cut">Only recent messages are available.</p>
    <div class="chat-list" role="log" aria-label="Messages">
      <template v-for="node in messages" :key="node.key">
        <div v-if="since?.first && node.itemId === since.first" class="chat-unread" tabindex="-1">New replies</div>
        <ChatItem :node="node" :chat="chat" />
      </template>
    </div>
    <slot v-if="!messages.length && !feed.sent.length" />
    <p v-if="messages.at(-1)?.matched" role="status" class="chat-recorded">In chat</p>
    <div class="chat-sent">
      <div v-if="feed.delivery.missing.length" class="chat-receipt chat-unconfirmed">
        <span role="status">{{ feed.delivery.missing.length === 1 ? "A previous message may not have arrived." : "Some previous messages may not have arrived." }}</span>
        <button v-if="messages.length" type="button" @click="reviewMessages">Review messages</button>
        <button type="button" aria-label="Dismiss delivery warning" @click="feed.delivery.dismiss">Dismiss</button>
      </div>
      <template v-for="node in feed.sent" :key="node.key">
        <ChatItem :node="node" :chat="chat" />
        <div v-if="node.pending && node.returned && !node.submitted" class="chat-receipt" role="status">Sending…</div>
        <div v-if="node.pending && node.submitted" class="chat-receipt">
          <span role="status">{{ node.uncertain ? "Connection lost. Check before sending again." : "Awaiting confirmation" }}</span>
          <button v-if="messages.length" type="button" @click="reviewMessages">Review messages</button>
          <button v-else-if="chat.onTerminal" type="button" @click="chat.onTerminal">Check in Terminal</button>
          <button type="button" aria-label="Dismiss unconfirmed message" @click="feed.dismiss(node)">Dismiss</button>
        </div>
      </template>
    </div>
    <p class="chat-running" :hidden="!feed.shells.size">{{ running }}</p>
  </div>
  <div class="chat-jump-anchor"><button type="button" class="chat-jump" :hidden="!away || !!origin" aria-label="Scroll to latest" title="Scroll to latest" @click="toBottom"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg></button></div>
</template>
