import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { store } from "./store.js";
import { codexQuestion } from "./codex-question.js";
import { actionToken, lostReply } from "./chat-connection.js";
import { appendedItems } from "./chat-replay.js";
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

const sameText = (a, b) => a.role === b.role && a.text === b.text && a.cut === b.cut;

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
  const checkingCandidate = () => canCheck() && !selected.value && !threadID.value && choices.value.length === 1;
  const mayRefresh = () => !notice.value?.action || checkingCandidate();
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

  function keepDraft() {
    question.suspend();
    composer.value = { offline: true };
    checking.value = "Checking this chat. You can keep typing.";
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

  function reloadHistory() {
    if (previous) previous.expired = true;
    return update();
  }

  function beginWrite(turnStatus = "") {
    question.reset();
    pauseReads();
    composer.value = { busy: true, turnStatus };
  }

  async function send(thread, token, prompt, followUp) {
    if (!current() || !connected() || document.hidden || writing || !canCheck() || selected.value ||
        threadID.value !== thread || !token || composer.value?.sendKey !== token) {
      throw Error("Check the conversation before sending.");
    }
    beginWrite();
    try {
      // A follow-up belongs to this turn. Never retry it as a new turn.
      const result = await chat.action(followUp ? "SteerChatTurn" : "SendCodexReply", { id: chat.id, thread, token, prompt });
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

  function refreshComposer(page, items, checkReply) {
    const token = actionToken(page.reply_token) && page.reply_token;
    const busy = page.reply_busy === true;
    const verified = checkReply && canCheck() && items.length && (token || busy);
    const verifiedBusy = verified && busy && (page.reply_token == null || page.reply_token === "") &&
      typeof page.thread === "string" && page.thread.trim() !== "";
    const waiting = verifiedBusy ? waitMessages.get(page.waiting_for) : undefined;
    const questionKey = page.actions?.question?.token;
    const canAnswer = waiting && page.waiting_for === "input" && actionToken(questionKey) &&
      questionAllowed(page.thread);
    if (waiting && page.waiting_for === "input") question.verify(page.thread, canAnswer ? questionKey : undefined);
    else question.reset();
    const waitStatus = canAnswer ? { label: "Question for you" } : waiting;
    const capability = page.actions?.stop?.token;
    const stopToken = verifiedBusy && actionToken(capability) ? capability : null;
    // While core suppresses duplicate Stops the page stays busy without
    // a token. Keep the outcome until the turn ends or another takes over.
    if (!verified || !busy || (stopToken && stopToken !== lastStop?.token)) lastStop = null;
    const canStop = stopToken && !pendingSend() && (!lastStop || lastStop.refused);
    const steer = page.actions?.steer?.token;
    const followUp = verifiedBusy && !lastStop && (page.waiting_for == null || page.waiting_for === "") &&
      actionToken(steer);
    const sendKey = followUp ? steer : !busy && token;
    if (!verified && checkReply && canCheck() && composer.value && items.length) {
      // The transcript is still readable, but the live check can time
      // out. Keep the local draft while all writes are unavailable.
      keepDraft();
      return;
    }
    checking.value = "";
    rechecks = 0;
    if (!verified || !connected()) {
      composer.value = verified ? { offline: true } : null;
      return;
    }
    composer.value = {
      busy,
      waitStatus,
      sendKey,
      get followUp() { return followUp && !pendingSend(); },
      send: prompt => send(page.thread, sendKey, prompt, followUp),
      turnStatus: lastStop?.message || (busy && !waiting && !followUp ? "You can send this when the reply is ready." : ""),
      stopKey: canStop ? stopToken : null,
      stop: canStop ? () => stopTurn(page.thread, stopToken) : null,
    };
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
        args.check_actions = ["stop", "question", "steer"];
      }
      const page = await chat.action("CodexMessages", args);
      if (!valid()) return;
      reconnecting.value = false;
      if (requested && page?.thread !== requested) throw Error("choice unavailable");
      if (!page?.thread && Array.isArray(page?.choices) && page.choices.length) {
        // When the pane scrolls, the last verified chat may temporarily
        // become the only candidate. Keep the draft and last verified text,
        // but drop every action until an automatic read proves identity.
        if (args.check_reply && canCheck() && composer.value && previous?.items.length &&
            page.choices.length === 1 && page.choices[0]?.thread === threadID.value) {
          keepDraft();
          timer = setTimeout(update, ++rechecks <= 4 ? 1500 : 5000);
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
        // A first read can coincide with a screen redraw. Only a new
        // automatic read can establish access. Never pass the candidate ID.
        if (checkingCandidate()) timer = setTimeout(update, 5000);
        return;
      }
      if (!page?.thread || !Array.isArray(page.items)) throw Error();
      const priorThread = threadID.value || (checkingCandidate() && choices.value[0]?.thread);
      choices.value = [];
      if (priorThread && priorThread !== page.thread) {
        clearMessages();
        notice.value = { title: "The conversation changed", text: "Open the new conversation for this session?",
          retry: true, action: "Open conversation" };
        return;
      }
      threadID.value = page.thread;
      const items = codexText(page.items);
      const scope = historyScope(page);
      const sourceID = typeof page.transcript === "string" ? page.transcript : "";
      refreshComposer(page, items, args.check_reply);
      notice.value = items.length ? null : { title: "No messages yet", text: "Messages will appear here as Codex saves them.", retry: true };
      if (!items.length) {
        clearMessages();
      } else {
        await nextTick();
        if (!valid()) return;
        // An older core can extend the current page. Only a verified
        // transcript can carry earlier messages across a page boundary.
        const currentPage = { items, ...scope, sourceID };
        const retain = !!sourceID && transcript.value.retainHistory();
        const sameSource = previous && !previous.expired && previous.sourceID === sourceID && (sourceID || !previous.before);
        const append = sameSource && (retain || !previous.keptPrefix) &&
          appendedItems(previous, currentPage, retain, sameText);
        if (!append) {
          await transcript.value.apply({ reset: true, transcript: thread.value, items, ...scope });
        } else {
          // Drop a temporary prefix on the first refresh back at the latest
          // message. Pages the reader loaded explicitly stay available.
          currentPage.keptPrefix = previous.keptPrefix || previous.items[0].id !== items[0].id;
          if (append.length) await transcript.value.apply({ items: append });
        }
        if (!valid()) return;
        previous = currentPage;
      }
      const pending = composer.value?.busy || pendingSend();
      timer = setTimeout(update, checking.value ? 5000 : pending ? 1500 : 8000);
    } catch (e) {
      if (!valid()) return;
      const error = String(e);
      // A dropped read tells us nothing about identity. Keep the last verified
      // page and its scroll position. Verification failures still clear it below.
      const unverified = /unavailable|no longer available|cannot verify|no saved Codex|no live Codex/i.test(error);
      if (!unverified && (previous?.items.length || checkingCandidate()) &&
          (lostReply(error) || /connection refused|network is unreachable/i.test(error))) {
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
    if (enabled && !selected.value && mayRefresh()) update();
  });

  watch(connected, online => {
    if (online) {
      if (mayRefresh()) update();
      return;
    }
    // A read begun on the old connection cannot restore the waiting cue.
    revision++;
    connecting.value = false;
    question.suspend();
    if (composer.value) composer.value = { offline: true };
  });

  function visibility() {
    clearTimeout(timer);
    if (document.hidden) {
      revision++;
      connecting.value = false;
      // A turn can change while the app is in the background. Keep the
      // mounted draft but require a fresh read before another action.
      if (composer.value) keepDraft();
      else question.suspend();
    } else if (mayRefresh()) update();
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
  return { notice, status, readOnlyHint, connecting, connect, reloadHistory, choices, selected, select, composer, thread, composerKey: thread };
}
