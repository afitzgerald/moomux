import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { store } from "./store.js";
import { codexQuestion, questionToken } from "./codex-question.js";
import { lostReply } from "./chat-connection.js";
import { compare, isCoreVersion } from "./release-notes.js";

const replyCore = "0.6.155";
const waitMessages = new Map([
  ["input", { label: "Waiting for input", hint: "Answer the question in Codex." }],
  ["approval", { label: "Waiting for approval", hint: "Review the request in Codex." }],
]);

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
  const connected = () => store.online && !store.snapshot.err;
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
  let live = true, timer, previous, writing = false, revision = 0, rechecks = 0, lastStop;
  const current = () => live && store.chat === chat && store.host === chat.host && !store.switching &&
    store.selected === chat.id && store.snapshot.sessions?.find(s => s.id === chat.id)?.agent === "codex";
  const pendingSend = () => feed.sent.some(node => node.pending);
  const questionAllowed = thread => current() && connected() && !document.hidden && !writing && !pendingSend() &&
    canCheck() && !selected.value && threadID.value === thread;
  const question = codexQuestion(chat, questionAllowed, answerQuestion, update);
  provide("chatQuestion", question.controls);

  function pauseReads() {
    // A refresh already in flight can describe the turn before this write.
    clearTimeout(timer);
    revision++;
    connecting.value = false;
    writing = true;
  }
  async function answerQuestion(thread, token) {
    pauseReads();
    try {
      return await chat.action("AnswerChatQuestion", { id: chat.id, thread, token });
    } catch {
      return null;
    } finally {
      writing = false;
      update();
    }
  }

  function clearMessages() {
    question.reset();
    previous = undefined;
    lastStop = null;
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

  function beginWrite(turnStatus = "") {
    question.reset();
    pauseReads();
    composer.value = { busy: true, turnStatus };
  }

  async function send(thread, token, prompt) {
    if (!current() || writing || !canCheck() || !token || selected.value || threadID.value !== thread) {
      throw Error("Check the conversation before sending.");
    }
    beginWrite();
    try {
      const result = await chat.action("SendCodexReply", { id: chat.id, thread, token, prompt });
      return result?.ok === true ? result : { unconfirmed: true };
    } finally {
      writing = false;
      update();
    }
  }

  async function stopTurn(thread, token) {
    if (!current() || !store.online || document.hidden || writing || pendingSend() || !canCheck() ||
        selected.value || threadID.value !== thread || composer.value?.stopKey !== token) return;
    beginWrite("Checking whether the turn stopped…");
    let message = "Couldn’t confirm the stop. Checking Codex.";
    let refused = false;
    try {
      const result = await chat.action("StopChatTurn", { id: chat.id, thread, token });
      if (result?.ok === true && (result.unconfirmed == null || result.unconfirmed === false)) {
        message = "Stop requested. Waiting for Codex.";
      }
    } catch (e) {
      refused = !lostReply(e);
      if (refused) message = "Couldn’t stop this turn. Try again if it’s still active.";
    }
    writing = false;
    if (current() && canCheck() && threadID.value === thread) {
      lastStop = { token, message, refused };
      composer.value = { busy: true, turnStatus: message };
    }
    update();
  }

  async function update() {
    if (connecting.value || writing || !current() || document.hidden) return;
    const read = revision;
    const valid = () => current() && read === revision;
    clearTimeout(timer);
    connecting.value = true;
    const requested = selected.value?.thread;
    try {
      const args = { id: chat.id, allow_choices: true };
      if (requested) args.choice = requested;
      else if (canCheck()) {
        args.check_reply = true;
        args.check_actions = ["stop", "question"];
      }
      const page = await chat.action("CodexMessages", args);
      if (!valid()) return;
      reconnecting.value = false;
      if (requested && page?.thread !== requested) throw Error("choice unavailable");
      if (!page?.thread && Array.isArray(page?.choices) && page.choices.length) {
        // The rollout and the pane can update at different times. For a
        // pending turn, wait briefly for the same sole candidate to verify
        // again. Never choose it, show new content or enable Send on a guess.
        if (args.check_reply && composer.value && pendingSend() &&
            page.choices.length === 1 && page.choices[0].thread === threadID.value && rechecks < 4) {
          question.suspend();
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
      const busy = page.reply_busy === true;
      const verified = args.check_reply && canCheck() && items.length && (token || busy);
      const verifiedBusy = verified && busy && (page.reply_token == null || page.reply_token === "") &&
        typeof page.thread === "string" && page.thread.trim() !== "";
      const waiting = verifiedBusy ? waitMessages.get(page.waiting_for) : undefined;
      const questionKey = page.actions?.question?.token;
      const canAnswer = waiting && page.waiting_for === "input" && questionToken(questionKey) &&
        questionAllowed(page.thread);
      if (waiting && page.waiting_for === "input") question.verify(page.thread, canAnswer ? questionKey : undefined);
      else question.reset();
      const waitStatus = canAnswer ? { label: "Question for you" } : waiting;
      const capability = page.actions?.stop?.token;
      const stopToken = verifiedBusy && typeof capability === "string" && capability.trim() ? capability : null;
      // While core suppresses duplicate Stops the page stays busy without
      // a token. Keep the outcome until the turn ends or another takes over.
      if (!verified || !busy || (stopToken && stopToken !== lastStop?.token)) lastStop = null;
      const canStop = stopToken && !pendingSend() && (!lastStop || lastStop.refused);
      composer.value = waitStatus && !connected() ? { offline: true } : verified ? {
        busy,
        waitStatus,
        send: prompt => send(page.thread, token, prompt),
        turnStatus: lastStop?.message,
        stopKey: canStop ? stopToken : null,
        stop: canStop ? () => stopTurn(page.thread, stopToken) : null,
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
      const pending = composer.value?.busy || pendingSend();
      timer = setTimeout(update, pending ? 1500 : 8000);
    } catch (e) {
      if (!valid()) return;
      const error = String(e);
      // A dropped read tells us nothing about identity. Keep the last verified
      // page and its scroll position. Verification failures still clear it below.
      const unverified = /unavailable|no longer available|cannot verify|no saved Codex|no live Codex/i.test(error);
      if (!unverified && previous?.items.length && (lostReply(error) || /connection refused|network is unreachable/i.test(error))) {
        question.suspend();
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
    if (!enabled) {
      revision++;
      connecting.value = false;
      question.suspend();
      composer.value = null;
    }
    if (enabled && !selected.value && !notice.value?.action) update();
  });

  watch(connected, online => {
    if (online) {
      if (!notice.value?.action) update();
      return;
    }
    // A read begun on the old connection cannot restore the waiting cue.
    revision++;
    connecting.value = false;
    question.suspend();
    if (composer.value?.waitStatus) composer.value = { offline: true };
  });

  function visibility() {
    clearTimeout(timer);
    if (document.hidden) {
      revision++;
      connecting.value = false;
      question.suspend();
    } else if (!notice.value?.action) update();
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
