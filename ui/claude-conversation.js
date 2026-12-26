import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef } from "vue";
import { matchingQuestion } from "./chat-menu.js";
import { appendedItems } from "./chat-replay.js";

// Conversation replays at most 300 blocks, even if the first page was smaller.
const replayLimit = 300;
// A replay can include tool calls, edits and images as well as text.
const sameBlock = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function useClaudeConversation(chat, feed, transcript) {
  const { host, id, invoke, Channel } = chat;
  const OLD_CORE = 'unknown method "Conversation"';
  // A live single choice moves to the footer until it is answered. Keep the
  // original node in the feed so its result still joins it in history.
  const menu = shallowRef(null);
  const question = computed(() => matchingQuestion(feed.list.at(-1), menu.value));
  // Replaying history replaces the rows. Repeated questions can have identical
  // labels, so keep a typed answer only for the same call in the same thread.
  const thread = ref();
  const composerKey = ref(0);
  const promptKey = computed(() => {
    const last = feed.list.at(-1);
    const call = last?.t === "ask" && !last.tail.length ? last.toolId : null;
    return JSON.stringify([thread.value, call]);
  });
  provide("chatMenu", { menu, question, promptKey });
  const status = ref("");
  const notice = shallowRef(null);
  const connecting = ref(false);
  let live = true, retry, recent, active;

  async function apply(frame, opening) {
    let continuation;
    if (frame.reset) {
      // A new connection replays the latest page. A reset on an existing
      // stream means the transcript changed or shrank and must replace it.
      if (opening && recent && frame.transcript && frame.transcript === thread.value &&
          frame.more && frame.before && transcript.value?.retainHistory()) {
        continuation = appendedItems(recent, frame, true, sameBlock);
      }
      recent = frame.transcript ? { items: frame.items || [], more: frame.more, before: frame.before } : null;
      // Learning the initial ID must keep the live editor, selection and uploads.
      if (thread.value && thread.value !== frame.transcript) composerKey.value++;
      thread.value = frame.transcript;
    } else if (recent && frame.items?.length) {
      // Once the first block moves the old cursor no longer describes it.
      const items = recent.items.concat(frame.items);
      recent = items.length > replayLimit ? { items: items.slice(-replayLimit) } : { ...recent, items };
    }
    connecting.value = false;
    notice.value = null;
    status.value = frame.reset && !frame.items?.length && !frame.draft ? "Ask a question or describe a task to start." : "";
    // A result can reach us before the pane stops echoing the old choices.
    const pending = question.value && feed.list.at(-1);
    if (pending && frame.items?.some(item => item.kind === "tool_result" && item.tool_id === pending.toolId)) menu.value = null;
    // A successful retry mounts the transcript again after an unavailable notice.
    if (!transcript.value) await nextTick();
    transcript.value?.apply(frame, continuation);
  }
  function reloadHistory() {
    recent = null;
    connect();
  }
  function connect() {
    clearTimeout(retry);
    connecting.value = true;
    const frames = new Channel();
    active = frames;
    let opening = true;
    frames.onmessage = frame => {
      if (live && frames === active) apply(frame, opening);
      opening = false;
    };
    invoke("conversation", { host, id, frames }).catch(error => {
      // Late frames from a dropped stream must not overwrite the next one.
      if (!live || frames !== active) return;
      active = null;
      connecting.value = false;
      // Nobody knows how that reply goes on. The next connection brings it again, and the reader's place in it.
      transcript.value?.keepPlace();
      feed.draft.value = null;
      const text = String(error);
      status.value = "";
      const oldCore = text.includes(OLD_CORE);
      if (oldCore || text.includes("chat works with claude sessions only")) {
        menu.value = null;
        notice.value = oldCore
          ? { unavailable: true, title: "Update required", text: "Update Moomux on the computer running Claude to read this chat." }
          : { unavailable: true, title: "Chat unavailable", text: "This session can’t share messages yet.", retry: true };
        return;
      }
      // A connection failure on Retry cannot re-enable an unsupported conversation.
      const unavailable = notice.value?.unavailable;
      notice.value = text.includes("no claude conversation")
        ? { unavailable, title: "Waiting for Claude", text: "Chat will open when Claude starts.", retry: true }
        : { unavailable, title: "Reconnecting to chat…", text: "Your draft will stay here while Moomux reconnects.", retry: true };
      retry = setTimeout(connect, 2000);
    });
  }

  const composer = shallowRef({
    send: prompt => chat.action("SendPrompt", { id, prompt }),
    stop: () => chat.action("Interrupt", { id }),
  });
  // What Claude runs now, for the busy line; and the questions shown, so the menu needs no copy of one.
  provide("chatActivity", feed.activity);
  provide("chatAsked", () => feed.list.filter(n => n.t === "ask" && !n.plan).flatMap(n => n.questions.map(q => q.q)).slice(-4));

  onMounted(connect);
  onBeforeUnmount(() => {
    live = false;
    clearTimeout(retry);
    invoke("conversation_stop").catch(() => {});
  });

  return { notice, status, connecting, connect, reloadHistory, question, thread, composerKey, composer };
}
