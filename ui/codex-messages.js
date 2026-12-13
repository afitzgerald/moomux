import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { store } from "./store.js";
import { lostReply } from "./chat-connection.js";
import { compare, isCoreVersion } from "./release-notes.js";

const replyCore = "0.6.155";

// Codex supplies text only. Drop other item types and any action metadata.
function codexText(items) {
  return items.filter(item => typeof item?.id === "string" && item.id &&
    (item.role === "user" || item.role === "assistant") && typeof item.text === "string" &&
    (item.kind === undefined || item.kind === "text"))
    .map(({ id, role, text, cut }) => ({ id, kind: "text", role, text, cut: !!cut }));
}

function historyScope({ more, before }) {
  return { more: more === true, before: more === true && typeof before === "string" && before ? before : undefined };
}

export function codexHistoryPage(page) {
  if (page?.reset !== false || !Array.isArray(page.items)) return null;
  return { ...historyScope(page), items: codexText(page.items) };
}

function appendedItems(previous, items, scope, retainHistory) {
  const start = previous.items.findIndex(item => item.id === items[0].id);
  if (start < 0 || (start > 0 && !retainHistory)) return null;
  // A different cursor for the same boundary can mean the host restarted.
  if (start === 0 && (previous.before !== scope.before || previous.more !== scope.more)) return null;
  const overlap = previous.items.length - start;
  if (overlap > items.length) return null;
  for (let i = 0; i < overlap; i++) {
    const item = items[i], old = previous.items[start + i];
    if (item.id !== old.id || item.role !== old.role || item.text !== old.text || item.cut !== old.cut) return null;
  }
  return items.slice(overlap);
}

// Adapt Codex snapshots to the same transcript frames as a live chat. Only
// this open view remembers a manual choice. The core checks it on every read.
export function useCodexMessages(chat, feed, transcript) {
  const notice = shallowRef({ text: "Opening chat…" });
  const checking = ref("");
  const connecting = ref(false);
  const choices = shallowRef([]);
  const selected = shallowRef(null);
  const composer = shallowRef(null);
  const threadID = ref();
  const thread = computed(() => threadID.value && "codex:" + threadID.value);
  const canCheck = () => store.snapshot.views?.[chat.id]?.check_chat_reply === true;
  const reconnecting = ref(false);
  const status = computed(() => checking.value || [
    !composer.value && "Read only",
    transcript.value?.limited && (transcript.value.hasEarlier ? "Limited history" : "Recent messages"),
  ].filter(Boolean).join(" · "));
  const readOnlyHint = computed(() => {
    if (composer.value || notice.value || reconnecting.value) return "";
    // A missing reply check can also mean a saved conversation. Only
    // recommend updating when the connected computer reports an old core.
    const { whats_new, update_available } = store.snapshot;
    const version = whats_new?.version ?? update_available?.current;
    if (!canCheck() && isCoreVersion(version) && compare(version, replyCore) < 0) {
      return `Update the Moomux core to ${replyCore} or later on the computer running Codex.`;
    }
    return selected.value ? "Only the active chat can receive replies." : "Moomux can’t confirm where to send replies.";
  });
  let live = true, timer, previous, sending = false, revision = 0, rechecks = 0;
  const current = () => live && store.chat === chat && store.host === chat.host && !store.switching &&
    store.selected === chat.id && store.snapshot.sessions?.find(s => s.id === chat.id)?.agent === "codex";

  function clearMessages() {
    previous = undefined;
    rechecks = 0;
    checking.value = "";
    composer.value = null;
    feed.list.splice(0);
  }

  function select(choice) {
    if (connecting.value) return;
    clearMessages();
    threadID.value = undefined;
    selected.value = choice;
    choices.value = [];
    notice.value = { text: "Opening chat…" };
    return update();
  }

  // A different thread needs a deliberate action, even after a visibility
  // change. A refresh or a restored connection cannot accept it for the user.
  function connect() {
    if (notice.value?.action) return select(null);
    return update();
  }

  async function send(thread, token, prompt) {
    if (!current() || sending || !canCheck() || !token || selected.value || threadID.value !== thread) {
      throw Error("Check the conversation before sending.");
    }
    // A refresh already in flight may describe the thread before this turn.
    // Ignore it and read again after the write, including a lost reply.
    clearTimeout(timer);
    revision++;
    connecting.value = false;
    sending = true;
    composer.value = { busy: true };
    try {
      const result = await chat.action("SendCodexReply", { id: chat.id, thread, token, prompt });
      return result?.ok === true ? result : { unconfirmed: true };
    } finally {
      sending = false;
      update();
    }
  }

  async function update() {
    if (connecting.value || sending || !current() || document.hidden) return;
    const read = revision;
    const valid = () => current() && read === revision;
    clearTimeout(timer);
    connecting.value = true;
    const requested = selected.value?.thread;
    try {
      const args = { id: chat.id, allow_choices: true };
      if (requested) args.choice = requested;
      else if (canCheck()) args.check_reply = true;
      const page = await chat.action("CodexMessages", args);
      if (!valid()) return;
      reconnecting.value = false;
      if (requested && page?.thread !== requested) throw Error("choice unavailable");
      if (!page?.thread && Array.isArray(page?.choices) && page.choices.length) {
        // The rollout and the pane can update at different times. For a
        // pending turn, wait briefly for the same sole candidate to verify
        // again. Never choose it, show new content or enable Send on a guess.
        if (args.check_reply && composer.value && feed.sent.some(node => node.pending) &&
            page.choices.length === 1 && page.choices[0].thread === threadID.value && rechecks < 4) {
          rechecks++;
          composer.value = { offline: true };
          checking.value = "Checking the conversation…";
          timer = setTimeout(update, 1500);
          return;
        }
        clearMessages();
        choices.value = page.choices;
        const single = page.choices.length === 1;
        notice.value = {
          title: single ? "Open this chat?" : "Choose a conversation",
          text: single ? "This chat opens read-only. Moomux can’t confirm it’s the active chat."
            : "These chats open read-only. Moomux can’t confirm which one is active.",
          retry: true, secondary: true, action: "Refresh list",
        };
        return;
      }
      if (!page?.thread || !Array.isArray(page.items)) throw Error();
      if (threadID.value && threadID.value !== page.thread) {
        clearMessages();
        notice.value = { title: "The conversation changed", text: "Open the new conversation for this session?",
          retry: true, action: "Open conversation" };
        return;
      }
      threadID.value = page.thread;
      rechecks = 0;
      const items = codexText(page.items);
      const scope = historyScope(page);
      const sourceID = typeof page.transcript === "string" ? page.transcript : "";
      const token = typeof page.reply_token === "string" && page.reply_token;
      const verified = args.check_reply && canCheck() && items.length && (token || page.reply_busy === true);
      composer.value = verified ? {
        busy: page.reply_busy === true,
        send: prompt => send(page.thread, token, prompt),
      } : null;
      checking.value = "";
      notice.value = items.length ? null : { title: "No messages yet", text: "Messages will appear here as Codex saves them.", retry: true };
      if (!items.length) {
        clearMessages();
      } else {
        await nextTick();
        if (!valid()) return;
        const retainHistory = transcript.value.retainHistory;
        // Offsets and text alone can match after a rollout has been replaced.
        const sameSource = previous && previous.sourceID === sourceID && (sourceID || !retainHistory);
        const append = sameSource && appendedItems(previous, items, scope, retainHistory);
        if (!append) await transcript.value.apply({ reset: true, transcript: thread.value, items, ...scope });
        else if (append.length) await transcript.value.apply({ items: append });
        if (!valid()) return;
        previous = { items, ...scope, sourceID };
      }
      const pending = composer.value?.busy || feed.sent.some(node => node.pending);
      timer = setTimeout(update, pending ? 1500 : 8000);
    } catch (e) {
      if (!valid()) return;
      const error = String(e);
      // A dropped read tells us nothing about identity. Keep the last verified
      // page and its scroll position. Verification failures still clear it below.
      const unverified = /unavailable|no longer available|cannot verify|no saved Codex|no live Codex/i.test(error);
      if (!unverified && previous?.items.length && (lostReply(error) || /connection refused|network is unreachable/i.test(error))) {
        if (composer.value) composer.value = { offline: true };
        reconnecting.value = true;
        checking.value = composer.value ? "Reconnecting…" : "Read only · Reconnecting…";
        timer = setTimeout(update, 3000);
        return;
      }
      clearMessages();
      choices.value = [];
      if (error.includes("unknown method")) {
        notice.value = { title: "Update required", text: "Update Moomux on the computer running Codex to read this chat." };
      } else if (requested && unverified) {
        notice.value = { title: "Conversation no longer available", text: "Check which conversations are still active in this folder.",
          retry: true, action: "Check conversations" };
      } else if (error.includes("show /status in Codex")) {
        notice.value = { title: "Can’t confirm this chat", text: "Update Moomux on the computer running Codex to choose a conversation here.", retry: true };
      } else if (error.includes("no live Codex")) {
        notice.value = { title: "Waiting for Codex", text: "Chat will open when Codex starts.", retry: true };
        timer = setTimeout(update, 3000);
      } else {
        notice.value = {
          title: "Can’t open this chat",
          text: error.includes("no saved Codex thread") || error.includes("cannot verify")
            ? "Moomux can’t tell which conversation belongs to this session."
            : "Couldn’t load messages from this computer. Check the connection and try again.",
          retry: true,
        };
      }
    } finally { if (read === revision) connecting.value = false; }
  }

  watch(canCheck, enabled => {
    if (!enabled) composer.value = null;
    if (enabled && !selected.value && !notice.value?.action) update();
  });

  function visibility() {
    clearTimeout(timer);
    if (!document.hidden && !notice.value?.action) update();
  }
  onMounted(() => {
    document.addEventListener("visibilitychange", visibility);
    update();
  });
  onBeforeUnmount(() => {
    live = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", visibility);
  });
  return { notice, status, readOnlyHint, connecting, connect, choices, selected, select, composer, thread, composerKey: thread };
}
