<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef } from "vue";
import { createFeed } from "../chat-feed.js";
import { matchingQuestion } from "../chat-menu.js";
import ChatFoot from "./ChatFoot.vue";
import ChatTranscript from "./ChatTranscript.vue";
import ChatNotice from "./ChatNotice.vue";

const props = defineProps({ chat: { type: Object, required: true } });
const { host, id, root, invoke, Channel } = props.chat;
const OLD_CORE = 'unknown method "Conversation"';
const feed = createFeed(root, host, id);
// A live single choice moves to the footer until it is answered. Keep the
// original node in the feed so its result still joins it in history.
const menu = shallowRef(null);
const question = computed(() => matchingQuestion(feed.list.at(-1), menu.value));
provide("chatMenu", { menu, question });
const status = ref("");
const notice = shallowRef(null);
const connecting = ref(false);
const transcript = useTemplateRef("transcript");
const foot = useTemplateRef("foot");
let live = true, retry;

function apply(frame) {
  connecting.value = false;
  notice.value = null;
  status.value = frame.reset && !frame.items?.length ? "No messages yet. Start with a question below." : "";
  // A result can reach us before the pane stops echoing the old choices.
  const pending = question.value && feed.list.at(-1);
  if (pending && frame.items?.some(item => item.kind === "tool_result" && item.tool_id === pending.toolId)) menu.value = null;
  transcript.value.apply(frame);
}
function connect() {
  clearTimeout(retry);
  connecting.value = true;
  const frames = new Channel();
  frames.onmessage = frame => { if (live) apply(frame); };
  invoke("conversation", { host, id, frames }).catch(error => {
    // Late frames from a dropped stream must not overwrite the next one.
    frames.onmessage = () => {};
    if (!live) return;
    connecting.value = false;
    const text = String(error);
    status.value = "";
    if (text.includes(OLD_CORE)) {
      notice.value = { title: "Update required", text: "Update Moomux on the computer running Claude to read this chat." };
      return;
    }
    if (text.includes("chat works with claude sessions only")) {
      notice.value = { title: "Chat unavailable", text: "You can keep working with this agent in Terminal." };
      return;
    }
    notice.value = text.includes("no claude conversation")
      ? { title: "Waiting for Claude", text: "Chat will open when Claude starts.", retry: true }
      : { title: "Reconnecting to chat…", text: "You can keep working in Terminal.", retry: true };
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
    nextTick(() => transcript.value?.latest());
    return mine;
  },
  fail: mine => feed.fail(mine),
});

defineExpose({ focus: () => foot.value.focus(), appendDraft: text => foot.value.appendDraft(text) });

onMounted(connect);
onBeforeUnmount(() => {
  live = false;
  feed.leave();
  clearTimeout(retry);
  invoke("conversation_stop").catch(() => {});
});
</script>

<template>
  <ChatTranscript ref="transcript" :chat="chat" :feed="feed" :question="!!question" />
  <ChatNotice v-if="notice" :notice="notice" :busy="connecting" @retry="connect" @terminal="chat.onTerminal" />
  <p v-else class="chat-status" role="status">{{ status }}</p>
  <ChatFoot ref="foot" :chat="chat" />
</template>
