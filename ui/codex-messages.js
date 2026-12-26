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

// Codex supplies messages, and what it did between them: its finished steps. Take only the fields and the tools
// known here. A tool of Claude's could ask a question, propose a plan or start an agent, and nothing here may.
const isMessage = item => item.kind === "text";
const isText = value => typeof value === "string";
const codexTool = /^(shell|apply_patch|web_search|view_image|mcp__.+__.+)$/;
const isPatch = patch => Array.isArray(patch) && patch.every(file => isText(file?.file) && Array.isArray(file.hunks) &&
  file.hunks.every(hunk => Number.isInteger(hunk?.old_start) && Number.isInteger(hunk.new_start) && Array.isArray(hunk.lines) && hunk.lines.every(isText)));
function codexItem(item) {
  if (!isText(item?.id) || !item.id) return null;
  const { id, ts, role, kind = "text", tool, tool_id, summary, patch, images } = item;
  const common = { id, ts: isText(ts) ? ts : "", role, kind, text: item.text ?? "", cut: !!item.cut };
  if (kind === "text") return (role === "user" || role === "assistant") && isText(item.text) ? common : null;
  if (!isText(common.text)) return null;
  if (kind === "thinking") return role === "assistant" && common.text ? common : null;
  if (!isText(tool_id) || !tool_id) return null;
  if (kind === "tool_call") return role === "assistant" && isText(tool) && codexTool.test(tool)
    ? { ...common, tool, tool_id, summary: isText(summary) ? summary : "" } : null;
  if (kind !== "tool_result" || role !== "user" || (patch !== undefined && !isPatch(patch))) return null;
  return { ...common, tool_id, error: item.error === true, images: Number.isInteger(images) && images > 0 ? images : 0,
    patch: patch?.map(({ file, hunks }) => ({ file, hunks: hunks.map(({ old_start, new_start, lines }) => ({ old_start, new_start, lines })) })) };
}
// A step comes when it ends, so its call and its result come together. One without the other would seem to run on.
function codexItems(list) {
  const items = list.map(codexItem).filter(Boolean);
  const ids = kind => new Set(items.filter(item => item.kind === kind).map(item => item.tool_id));
  const calls = ids("tool_call"), results = ids("tool_result");
  return items.filter(item => !item.tool_id || (calls.has(item.tool_id) && results.has(item.tool_id)));
}
// A full page leaves out its oldest steps. A line says so before the first one it has.
function markCut(items, cut) {
  const at = cut ? items.findIndex(item => !isMessage(item)) : -1;
  return at < 0 ? items : [...items.slice(0, at), { id: `${items[at].id}:cut`, kind: "work_cut" }, ...items.slice(at)];
}

function historyScope({ more, before }) {
  return { more: more === true, before: more === true && typeof before === "string" && before ? before : undefined };
}

export function codexHistoryPage(page) {
  if (page?.reset !== false || !Array.isArray(page.items)) return null;
  return { ...historyScope(page), items: markCut(codexItems(page.items), page.work_cut === true) };
}

const sameText = (a, b) => a.role === b.role && a.text === b.text && a.cut === b.cut;

// What a page adds to the chat, or null if it doesn't continue it. Only the messages tell: they are an unbroken run.
// New items come last. What else a page has or lacks at its old end, because it was full or looked further back,
// changes nothing on screen.
function newItems(previous, page) {
  if (!previous || previous.expired || previous.sourceID !== page.sourceID) return null;
  const held = previous.shown.filter(isMessage);
  let messages = page.items.filter(isMessage);
  if (page.sourceID) {
    // A changed cursor at the same message can mean the host restarted.
    if (previous.items.find(isMessage).id === messages[0].id && previous.before !== page.before) return null;
    messages = messages.slice(Math.max(0, messages.findIndex(item => item.id === held[0].id)));
  } else if (previous.before || previous.more !== page.more) return null;
  // An older core can extend the current page. Only a verified transcript can carry messages across a page boundary.
  if (!appendedItems({ items: held }, { items: messages, more: page.more }, !!page.sourceID, sameText)) return null;
  const known = new Set(previous.shown.map(item => item.id));
  const start = page.items.findLastIndex(item => known.has(item.id)) + 1;
  // Steps are missing in between only if the oldest one it has is new too.
  return markCut(page.items.slice(start), page.cut && page.items.slice(0, start).every(isMessage));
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
      // The core sends no items again that this chat still holds.
      args.work = true;
      if (previous?.revision) args.revision = previous.revision;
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
      const same = page.unchanged === true;
      if (same && !previous) throw Error();
      const items = same ? previous.items : codexItems(page.items);
      const messages = items.filter(isMessage);
      const scope = historyScope(page);
      const sourceID = typeof page.transcript === "string" ? page.transcript : "";
      refreshComposer(page, messages, args.check_reply);
      notice.value = messages.length ? null : { title: "No messages yet", text: "Messages will appear here as Codex saves them.", retry: true };
      if (!messages.length) {
        clearMessages();
      } else {
        // The end of a turn and its last words belong to one frame, or the work above folds before there is anything to
        // take its room. Only a chat that was not on screen has to come first.
        if (!transcript.value) await nextTick();
        if (!valid()) return;
        const currentPage = { items, cut: same ? previous.cut : page.work_cut === true, ...scope, sourceID,
          revision: typeof page.revision === "string" ? page.revision : "" };
        const added = newItems(previous, currentPage);
        currentPage.shown = added ? previous.shown.concat(added) : markCut(items, currentPage.cut);
        // Before the wait: a send can make this read stale, but its items are in the chat by then.
        previous = currentPage;
        if (!added) await transcript.value.apply({ reset: true, transcript: thread.value, items: currentPage.shown, ...scope });
        else if (added.length) await transcript.value.apply({ items: added });
        if (!valid()) return;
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
