<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { usePendingPrompt } from "../claude-prompt.js";
import { store } from "../store.js";
import { lostReply } from "../chat-connection.js";
import { readSuggestion } from "../chat-menu.js";
import { attach, chatDraft, detach, isAttached, kept, uploaded } from "../chat-draft.js";
import { markEdges, watchEdges } from "../chat-edges.js";
import { slideLine } from "../chat-slide.js";
import { remoteDropText, uploadDroppedFile } from "../mac-terminal-drop.js";
import { attachmentPayload } from "../prepare-attachment.js";
import { desktop } from "../platform-info.js";
import { useVoiceInput } from "../voice-input.js";
import ChatChoices from "./ChatChoices.vue";
import ChatMenu from "./ChatMenu.vue";
import ChatPr from "./ChatPr.vue";
import ChatMarkup from "./ChatMarkup.vue";
import ChatCow from "./ChatCow.vue";

// One composer. Prompt-based sessions also have a menu and suggestions.
const props = defineProps({ chat: Object, composer: Object, offline: Boolean, thread: String });
const questionControls = inject("chatQuestion", shallowRef(null));
const { terminalInput } = props.chat.source;
const { host, id, invoke, action } = props.chat;
let live = true;
const box = useTemplateRef("box");
const foot = useTemplateRef("foot");
const picker = useTemplateRef("picker");
const error = ref("");
// The core says what is missing for voice input; the line that tells how to set it up has a link.
const setup = ref("");
const say = message => { if (live) { setup.value = ""; error.value = message; } };
const clearError = () => { error.value = ""; setup.value = ""; };
const sentList = inject("chatSent");
const { preview, busy: checking, notice: promptNotice, supported, check, recover, blocked } =
  usePendingPrompt(props.chat, () => terminalInput && props.thread, appendDraft, message => draft.value.setAside(message));
const activity = inject("chatActivity", null);
// Claude Code's suggested next message (see readSuggestions below); declared before the state watcher that clears it.
const suggested = ref("");
let suggestionReads = [];
defineExpose({ focus: () => box.value.focus({ preventScroll: true }), appendDraft });

// What Claude runs now, from its latest call or the subagents still running, so a long turn says what it is on.
const busyStep = computed(() => {
  if (sending.value || !activity) return "";
  const agents = [...activity.agents.values()];
  if (agents.length) return `${agents.length} agent${agents.length === 1 ? "" : "s"}: ${agents.join(", ")}`;
  return activity.call?.label || "";
});

// Show elapsed time during a turn. Count a sent message as work until
// the agent reports its state, since a snapshot can lag the send.
let current = "", sentAt = 0, since = Date.now(), ticking;
const sending = ref(false), stopping = ref(false);
const recentSend = shallowRef(null);
const waitStatus = computed(() => sending.value ? null : props.composer.waitStatus);
// The last read can still report a wait while the answer is being checked.
const questionStatus = computed(() => waitStatus.value && (!questionControls.value?.open || questionControls.value.retry) &&
  questionControls.value?.note);
const busyShown = ref(false), busyText = ref("");
// What the line shows: a cow word for the turn, drawn once as it starts and kept until it ends, then
// the time. Screen readers hear busyText, once at each change; the word and the time are for the eye.
const COW_WORDS = ["Mooing", "Grazing", "Ruminating", "Chewing the cud", "Moo-ving along", "Udderly busy",
  "Churning", "Milking it", "Herding tokens", "Pasteurizing", "Mooditating", "Cowculating", "Moosing",
  "Hoofing it", "Bovinating", "Cud-crunching"];
const busyWord = ref(""), busyTime = ref("");
let word = "", wordFor = -1;
function cowWord() {
  if (wordFor !== since) {
    const others = COW_WORDS.filter(w => w !== word);
    word = others[Math.floor(Math.random() * others.length)];
    wordFor = since;
  }
  return word;
}
const justSent = () => sentAt && !recentSend.value?.answered && Date.now() - sentAt < 8000;
watch([() => recentSend.value?.answered, waitStatus], showBusy);
function showBusy() {
  clearTimeout(ticking);
  busyShown.value = live && (sending.value || current === "working" || (justSent() && current !== "needs-input"));
  if (!busyShown.value || waitStatus.value) return;
  const s = Math.floor((Date.now() - since) / 1000);
  const time = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  busyText.value = sending.value ? "Sending" : "Working";
  busyWord.value = sending.value ? "Sending…" : `${cowWord()}…`;
  busyTime.value = sending.value ? "" : ` · ${time}`;
  ticking = setTimeout(showBusy, 1000);
}
// The whole chat asks whether a turn runs: true, false, or null for a send that was answered before any state said that
// its turn runs. That turn can be over, or still at work. Undefined is a chat nobody can tell about.
const working = inject("chatWorking");
// Another turn starts, so the one that was answered is over.
const settle = () => { if (working.value === null) working.value = false; };
// The session's state from each snapshot: "working" shows the busy line, "needs-input" its menu.
// A sync watcher, so two snapshots in one tick are both seen.
const needsInput = ref(false);
watch(() => terminalInput ? store.snapshot.views?.[id]?.state : props.composer.busy ? "working" : "idle", value => {
  // A new turn drops the last suggestion; a session that just went idle may have a new one.
  if (value === "working" || value === "needs-input") suggested.value = "";
  else if (terminalInput && value !== current) readSuggestions();
  // The state comes after the send, and can come after its first words too: that is still the same turn.
  if ((value === "working" || value === "needs-input") && !(sentAt && Date.now() - sentAt < 8000)) {
    settle();
    if (value === "working" && current !== "working") since = Date.now();
  }
  if (value === "working" || value === "needs-input") sentAt = 0;
  current = value;
  needsInput.value = value === "needs-input";
  showBusy();
}, { flush: "sync", immediate: true });
// While the chat is offline, being checked or failing nobody knows, so the last answer holds: a phone that comes back
// mid-turn must not call the turn finished.
watch([() => busyShown.value || needsInput.value, () => props.offline || !!store.snapshot.err], ([on, offline]) => {
  if (!offline) working.value = on || (sentAt ? null : false);
}, { immediate: true });

const stopOffline = computed(() => !terminalInput && (props.offline || !store.online));
const canStop = computed(() => props.composer.stop && busyShown.value && !stopOffline.value &&
  !sending.value && !stopping.value && !blocked.value && !questionControls.value?.answering);
async function interrupt() {
  if (!canStop.value) return;
  const request = recentSend.value;
  stopping.value = true;
  try {
    await props.composer.stop();
    if (terminalInput) {
      if (request === recentSend.value) sentAt = 0;
      check(true);
    }
  } catch (e) {
    say(String(e));
  } finally {
    stopping.value = false;
    showBusy();
  }
}
// A popup or a dialog gets Escape first. A Claude menu takes it as a
// cancel key even when the current turn cannot be stopped.
const menuShown = ref(false);
const questionPanel = useTemplateRef("questionPanel");
const questionButton = useTemplateRef("questionButton");
async function openQuestion() {
  questionControls.value?.open?.();
  await nextTick();
  questionPanel.value?.focus({ preventScroll: true });
}
async function dismissQuestion() {
  questionControls.value.dismiss();
  await nextTick();
  questionButton.value?.focus({ preventScroll: true });
}
const onKey = event => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat ||
      (!canStop.value && !menuShown.value && !questionControls.value?.panel) || document.querySelector("dialog[open]") ||
      (!foot.value.closest("#chat").contains(event.target) && event.target !== document.body)) return;
  event.preventDefault();
  if (questionControls.value?.panel) dismissQuestion();
  else if (menuShown.value) action("SendKeys", { id, keys: ["Escape"] }).catch(e => say(String(e)));
  else interrupt();
};

// ChatSession remounts the composer when the actual conversation changes.
// Any late response still holds the original draft and cannot edit the next one.
const draft = shallowRef(chatDraft(host, id, props.thread));
const previous = shallowRef(draft.value.previous());
const text = computed({
  get: () => draft.value.draft.text,
  set(value) { draft.value.draft.text = value; draft.value.save(); },
});
const files = computed(() => draft.value.draft.files);
const uploading = computed(() => files.value.some(f => !f.path));
const filled = computed(() => !!text.value.trim() || files.value.length > 0);
const startedEmpty = draft.value.empty, startedWith = new Set(files.value);
watch(() => props.thread, (thread, was) => {
  if (!thread) return;
  const current = chatDraft(host, id, thread);
  // Only carry over text composed on this visit. If either draft predates
  // it, keep both and let the user decide whether to combine them. Files of this visit are in nobody's way.
  if (startedEmpty && !draft.value.empty && current.empty) current.move({ thread: "", ...draft.value.draft }, text.value);
  if (!was) current.adopt(draft.value, files.value.filter(f => !startedWith.has(f)));
  draft.value = current;
  previous.value = current.previous();
});
// One row, or tall: the files, the words at full width, then the buttons. What decides is whether the words fit in the
// row, so the room they gain by going tall can't undo it. The CSS limits the height.
let sliding;
function grow(snap) {
  const b = box.value, form = b?.form;
  if (!b) return;
  const heightOf = el => el.getBoundingClientRect().height;
  const from = heightOf(form);
  // Hold the space while measuring, or the chat above loses its place.
  foot.value.style.height = `${heightOf(foot.value)}px`;
  sliding?.cancel();
  form.removeAttribute("data-tall");
  b.style.height = "auto";
  form.toggleAttribute("data-tall", files.value.length > 0 || (!!text.value && b.scrollHeight > b.clientHeight + 2));
  b.style.height = `${b.scrollHeight}px`;
  markEdges(b);
  const to = heightOf(form);
  if (!snap && from && Math.abs(to - from) > 1 && matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    sliding = form.animate({ height: [`${from}px`, `${to}px`] }, { duration: 180, easing: "cubic-bezier(.22, 1, .36, 1)" });
  }
  foot.value.style.height = "";
}
watch([text, () => files.value.length, () => props.thread], ([, , thread], [, , was]) => grow(thread !== was), { flush: "post" });
const phone = () => matchMedia("(pointer: coarse)").matches;
function typed(event) { text.value = event.target.value; }
// Enter sends, Shift+Enter is a new line. A phone has no Shift: there
// Enter is a new line and Send sends.
function enter(event) {
  if (event.key === "Tab" && !event.shiftKey && suggesting.value && desktop) {
    event.preventDefault();
    useSuggestion();
    return;
  }
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || phone()) return;
  event.preventDefault();
  // A held key is one press. Sending or stopping from the keyboard moves the focus here with the key still down.
  if (!event.repeat) event.target.form.requestSubmit();
}
const { menu } = inject("chatMenu", { menu: shallowRef(null) });
// The ring on the file says it on screen.
const uploadHint = "Uploading attachments…";
const sendHint = computed(() => {
  if (props.offline) return "Wait for Chat to reconnect.";
  if (props.composer.busy && !props.composer.followUp) {
    return props.composer.turnStatus || waitStatus.value?.hint || "Waiting for confirmation.";
  }
  if (menu.value) return menuShown.value ? "Answer above before sending your draft." : "Checking the question…";
  if (uploading.value) return uploadHint;
  if (checking.value || (terminalInput && stopping.value)) return "Checking for an unsent message…";
  if (stopping.value) return "Checking whether the turn stopped…";
  return "";
});
const sendDisabled = computed(() => sending.value || blocked.value || !!sendHint.value || recording.value || micDisabled.value || !filled.value);
// A draft that starts with `!` runs as a shell command: the box turns into a small terminal.
const shellDraft = computed(() => text.value.trimStart().startsWith("!"));
const followUpHint = computed(() => props.composer.followUp && !props.offline && !sendHint.value && filled.value);
async function submit() {
  if (sendDisabled.value) return;
  const words = text.value, taken = files.value;
  // The agent gets the paths of the files after the words.
  const prompt = taken.reduce((all, file) => all + (/\S$/.test(all) ? " " : "") + file.path + " ", words);
  suggested.value = "";
  settle();
  const mine = sentList.add(prompt, kept({ text: words, files: taken }));
  // It waits its turn when one is already running.
  mine.queued = busyShown.value;
  // A rejected send must not reuse the previous turn's timer.
  sentAt = 0;
  recentSend.value = mine;
  // A switch during the request must not offer the same text as a new draft.
  draft.value.draft.files = [];
  text.value = "";
  sending.value = true;
  clearError();
  showBusy();
  try {
    const result = await props.composer.send(prompt);
    mine.submitted = true;
    if (result?.unconfirmed) {
      mine.uncertain = true;
      return;
    }
    // The transcript normally has it by now. A queued one waits for the turn to end (ChatTranscript), but
    // Codex takes no Stop or Send until then, so there the reader gets to dismiss it sooner.
    if (!mine.queued || !terminalInput) setTimeout(() => { mine.late = true; }, mine.queued ? 20000 : 4000);
    sentAt = current === "working" || needsInput.value ? 0 : Date.now();
    if (sentAt) since = sentAt;
  } catch (e) {
    // A lost acknowledgement can follow a successful send. Never resend it.
    if (lostReply(e)) {
      mine.uncertain = mine.submitted = true;
      return;
    }
    const conflict = live && supported() && String(e).includes("prompt has typed text");
    sentList.fail(mine);
    // Back to how it was. If you have started on the next message, this one waits beside it.
    const restored = draft.value.empty;
    if (restored) {
      draft.value.draft.files = taken;
      text.value = words;
    } else draft.value.setAside({ text: words, files: taken });
    if (conflict) {
      if (restored) sentList.dismiss(mine);
      await check();
    } else say(String(e));
  } finally {
    sending.value = false;
    showBusy();
  }
}
async function appendDraft(content, files, from) {
  const current = text.value.trimEnd();
  const combined = [current, content].filter(Boolean).join("\n\n");
  if (from) {
    if (!draft.value.move(from, combined)) {
      previous.value = draft.value.previous();
      return say("The other draft changed. Review it again.");
    }
    previous.value = null;
  } else draft.value.add(combined, files);
  await nextTick();
  if (!live) return;
  box.value.focus();
  box.value.selectionStart = box.value.selectionEnd = text.value.length;
}

function restoreAside() {
  const { text, files } = draft.value.takeAside();
  appendDraft(text, files);
}

// --- Claude Code's suggested next message, read off the terminal after a reply. It shows in the
// empty box as its placeholder, as the terminal shows it dimmed in its own. Tab takes it on a
// computer; a phone has no Tab, so a Use button in the box does. A plain screen has no dim, so it is
// read only while the session is idle; in the chat nothing is typed into the terminal's box.
const suggesting = computed(() => !!suggested.value && !text.value && !files.value.length && !recording.value && !micDisabled.value);
function readSuggestions() {
  for (const t of suggestionReads) clearTimeout(t);
  // Claude Code writes the suggestion a moment after the reply, so a few reads.
  suggestionReads = [300, 2000, 5000].map(ms => setTimeout(async () => {
    if (!live || current === "working" || needsInput.value) return;
    const reply = await action("Capture", { ids: [id] }).catch(() => null);
    if (!live || current === "working" || needsInput.value) return;
    suggested.value = readSuggestion(reply?.screens?.[id]);
  }, ms));
}
async function useSuggestion() {
  if (!suggested.value) return;
  text.value = suggested.value;
  await nextTick();
  box.value.focus();
  box.value.selectionStart = box.value.selectionEnd = text.value.length;
}

// --- Attached files, in the message box until sent or removed. They go up through SaveFile, as a file dropped on the
// terminal does, one after the other. That goes on after you leave the chat.
async function attachFiles(list) {
  clearError();
  const added = list.map(f => [attach(draft.value.draft, f.name, f.type.startsWith("image/")), f]);
  for (const [file, f] of added) if (isAttached(file)) await attachFile(file, f);
}
const fileRow = useTemplateRef("fileRow");
watch(fileRow, (row, _, cleanup) => { if (row) cleanup(watchEdges(row.$el)); }, { flush: "post" });
// An upload can fail while you are elsewhere, or be cut off by a restart. The chat says so when you are back, and names each.
watch(() => draft.value.draft.failed, failed => {
  if (!failed) return;
  say([error.value, failed].filter(Boolean).join("\n"));
  draft.value.draft.failed = "";
  draft.value.save();
}, { immediate: true });
// To the computer this chat is on, even if the app shows another one by now.
const saveFile = args => host === store.host ? action("SaveFile", args)
  : invoke("session_action", { host, action: { method: "SaveFile", args } });
async function attachFile(file, f) {
  if (file.image) {
    // A data: URL: the app's CSP loads images from data: but not blob:.
    file.src = await new Promise(done => {
      const reader = new FileReader();
      reader.onloadend = () => done(reader.result || "");
      reader.readAsDataURL(f);
    });
  }
  await uploadDroppedFile(f, () => isAttached(file), saveFile, path => uploaded(file, path.trim()))
    .catch(e => detach(file, `${file.name} was not attached: ${e}`));
}
// The next file gets the focus, or the message box. A tap leaves it where it is, and the keyboard with it.
async function remove(file, { currentTarget }) {
  const row = currentTarget.closest(".chat-files"), at = files.value.indexOf(file);
  const held = currentTarget === document.activeElement;
  detach(file);
  if (!held && !desktop) return;
  await nextTick();
  if (live) (row.querySelectorAll(".chat-file:not(.chat-file-leave-active) > .chat-file-remove")[at] || box.value).focus({ preventScroll: true });
}
// A removed file fades where it was, out of the way of the others. A sent one is in the chat already.
function leaveFile(el) {
  if (sending.value) el.style.display = "none";
  else Object.assign(el.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px` });
}
const editing = ref(null);
async function saveMarkup(file, marked) {
  const current = () => live && editing.value === file && isAttached(file);
  const payload = await attachmentPayload(marked);
  if (!current()) throw Error("The attachment changed.");
  const result = await saveFile(payload);
  if (!current()) throw Error("The attachment changed.");
  const path = remoteDropText(result?.path).trim();
  Object.assign(file, { name: marked.name, src: "data:image/png;base64," + payload.data });
  uploaded(file, path);
}

function picked() {
  attachFiles(Array.from(picker.value.files));
  // The same file can be picked again after it is removed.
  picker.value.value = "";
}
// Cmd+V / Ctrl+V of an image, or of files copied in the file manager.
function paste(event) {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  attachFiles(files);
}

// --- The mic (voice-input.js): the words go into the box at the cursor, to edit and send.
const { recording, busy: micDisabled, status: micStatus, label: micLabel, hint: micHint, events: micEvents } = useVoiceInput({
  action, invoke, box: () => box.value, text: () => text.value, write: value => { text.value = value; },
  live: () => live, say, setup: note => { error.value = ""; setup.value = note; },
});
const placeholder = computed(() => micStatus.value || "Write a message");

// --- Send and Stop share the round button. Stop takes it only while there is nothing to send and nothing else to
// answer; at any other time it sits on the busy line, so one is always in view.
const stopAt = computed(() => {
  if (!(props.composer.stop || stopping.value) || !busyShown.value || stopOffline.value || sending.value) return null;
  return filled.value || recording.value || micDisabled.value ||
    menu.value || menuShown.value || questionControls.value?.panel || waitStatus.value ? "line" : "slot";
});
// Sending empties the box, which puts Stop under the second tap of a double tap. A Stop that has just come into view,
// moved or changed its turn takes no press for 400ms, counted from the frame that shows it.
const stopReady = ref(Infinity);
let arming, armed;
watch([stopAt, () => props.composer.stopKey], ([at]) => {
  cancelAnimationFrame(arming);
  clearTimeout(armed);
  stopReady.value = Infinity;
  if (at) arming = requestAnimationFrame(() => { armed = setTimeout(() => { stopReady.value = performance.now(); }, 400); });
}, { immediate: true });
// What counts is where and when the finger went down, by the event's own clock: a busy page can deliver a tap late, and
// a tap that began on Send can end on Stop. A click without a pointer (`detail` 0) is a key or a screen reader.
let pressed = {};
function pressStop(event) {
  const from = event.detail ? pressed : { at: event.timeStamp, on: event.currentTarget };
  if (from.at >= stopReady.value && event.currentTarget.contains(from.on)) interrupt();
}
// A button that goes while it has the focus gives it to the message box. On a phone that would raise the keyboard.
watch([stopAt, canStop, sendDisabled, () => props.composer.stopKey, () => props.composer.sendKey], async () => {
  const held = document.activeElement;
  if (!desktop || !held?.matches(".chat-send, .chat-stop") || !foot.value?.contains(held)) return;
  await nextTick();
  if (live && (!held.isConnected || held.disabled || held.closest("[inert]"))) box.value.focus({ preventScroll: true });
});

// A width change can wrap an unchanged draft. Resize before the next layout
// so ResizeObserver can deliver the box and shallower transcript sizes.
let composerSize, resizeFrame;
onMounted(() => {
  const { form } = box.value;
  let width = form.clientWidth;
  composerSize = new ResizeObserver(() => {
    if (form.clientWidth === width || resizeFrame !== undefined) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined;
      width = form.clientWidth;
      grow(true);
    });
  });
  composerSize.observe(form);
  document.addEventListener("keydown", onKey);
  grow(true);
});
onBeforeUnmount(() => {
  live = false;
  working.value = undefined;
  composerSize?.disconnect();
  if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
  document.removeEventListener("keydown", onKey);
  clearTimeout(ticking);
  for (const t of suggestionReads) clearTimeout(t);
});
</script>

<template>
  <div ref="foot" class="chat-foot" @pointerdown="pressed = { at: $event.timeStamp, on: $event.target }">
    <slot />
    <Transition :css="false" @enter="(el, done) => slideLine(el, true, done)" @leave="(el, done) => slideLine(el, false, done)"><div v-show="busyShown" :class="['chat-busy', { on: busyShown }]">
      <template v-if="!waitStatus">
        <ChatCow />
        <span class="chat-busy-text" aria-hidden="true"><strong>{{ busyWord }}</strong>{{ busyTime }}</span>
      </template>
      <button v-if="questionControls?.panel" type="button" class="chat-choice-back"
        aria-keyshortcuts="Escape" @click="dismissQuestion">Back</button>
      <div v-else :class="waitStatus ? 'chat-busy-wait' : 'chat-busy-said'" role="status">
        <strong v-if="questionStatus">{{ questionStatus }}</strong>
        <template v-else-if="waitStatus">
          <strong>{{ waitStatus.label }}</strong>
          <span v-if="waitStatus.hint">{{ waitStatus.hint }}</span>
        </template>
        <template v-else>{{ busyText }}</template>
      </div>
      <span v-if="!waitStatus" class="chat-busy-step" :title="busyStep">{{ busyStep }}</span>
      <button v-if="questionControls?.open && !offline" ref="questionButton" type="button" class="chat-answer-here"
        @click="openQuestion">{{ questionControls.retry ? "Check again" : "Answer here" }}</button>
      <button v-if="stopAt" :key="composer.stopKey" type="button" :class="['chat-stop', { spare: stopAt === 'slot' }]" :aria-keyshortcuts="questionControls?.panel ? null : 'Escape'"
        :title="desktop && !questionControls?.panel ? 'Stop (Esc)' : null" :disabled="!canStop" :aria-disabled="stopReady === Infinity || null" @click="pressStop">Stop</button>
    </div></Transition>
    <ChatMenu v-if="terminalInput" :chat="chat" :needs-input="needsInput" @error="say" @visible="menuShown = $event" />
    <div v-if="questionControls?.panel && !offline" ref="questionPanel" class="chat-menu chat-choice chat-live-question"
      role="group" aria-label="Question for you" tabindex="-1">
      <p v-if="questionControls.panel.loading" class="chat-status" role="status">Checking the question…</p>
      <ChatChoices v-else :question="questionControls.panel.question" :options="questionControls.panel.options" />
    </div>
    <p v-if="questionControls?.note && !questionStatus" class="chat-status" role="status">{{ questionControls.note }}</p>
    <p class="chat-compose-error" role="alert"><template v-if="setup">{{ setup }}. Set it up on that computer (Mac, Windows or Linux) as <a href="https://github.com/erickgnclvs/moomux#voice-input">Voice input in the moomux README</a> says.</template><template v-else>{{ error }}</template></p>
    <section v-if="preview || promptNotice" class="chat-recovery" aria-label="Unsent message">
      <div v-if="promptNotice" role="status">{{ promptNotice }}</div>
      <template v-if="preview">
        <strong>{{ preview.stash_only ? "Claude has a folded paste" : "Claude has an unsent message" }}</strong>
        <p>{{ preview.text }}</p>
        <template v-if="preview.stash_only">
          <div>Claude will keep the full text and bring it back after your next send.</div>
          <div><button type="button" :disabled="checking || offline" @click="recover(false)">Keep in Claude</button></div>
        </template>
        <div v-else>
          <button type="button" :disabled="checking || offline" @click="recover(true)">{{ filled ? "Add to draft" : "Edit message" }}</button>
          <button type="button" :disabled="checking || offline" @click="recover(false)">Set aside</button>
        </div>
      </template>
      <div v-else>
        <button type="button" :disabled="checking || offline" @click="check()">Check again</button>
        <button type="button" @click="promptNotice = ''">Dismiss</button>
      </div>
    </section>
    <div v-else-if="draft.hasAside" class="chat-aside">
      <span role="status">Message set aside</span>
      <button type="button" @click="restoreAside">Restore</button>
      <button type="button" aria-label="Dismiss set-aside message" @click="draft.takeAside()">Dismiss</button>
    </div>
    <section v-else-if="previous && !menuShown" class="chat-recovery" aria-label="Previous draft">
      <strong>Draft from another chat</strong>
      <p v-if="previous.text">{{ previous.text }}</p>
      <p v-if="previous.files.length">{{ previous.files.map(f => f.name).join(", ") }}</p>
      <div>
        <button type="button" @click="appendDraft(previous.text, [], previous)">Bring draft here</button>
        <button type="button" @click="previous = null">Leave there</button>
      </div>
    </section>
    <ChatMarkup v-if="editing" :file="editing" :save="saveMarkup" @close="editing = null" />
    <p class="chat-mic-hint" :hidden="!recording">{{ micHint }}</p>
    <p v-if="sendHint && !offline && !sending && (composer.turnStatus || (!waitStatus && filled)) && (!menu || menuShown)" :class="['chat-status', { 'chat-said': sendHint === uploadHint }]" role="status">{{ sendHint }}</p>
    <p v-else-if="followUpHint" id="chat-follow-up" class="chat-status" role="status">Adds to the current reply.</p>
    <p v-else-if="shellDraft" class="chat-status chat-shell-hint" role="status"><kbd>!</kbd> Shell command. Runs in the session's folder; output shows here.</p>
    <form :class="['chat-compose', { suggesting, sending, shell: shellDraft }]" @submit.prevent="submit()">
      <TransitionGroup ref="fileRow" tag="ul" name="chat-file" class="chat-files" role="list" aria-label="Attachments" @before-leave="leaveFile">
        <li v-for="f in files" :key="f.id" class="chat-file" :data-path="f.path || null">
          <button v-if="f.image" type="button" class="chat-file-picture" :disabled="!f.path" :aria-label="(f.path ? 'Mark up ' : 'Uploading ') + f.name" :title="f.name" @click="editing = f"><img v-if="f.src" :src="f.src" alt="" @error="f.image = false"></button>
          <span v-else class="chat-file-name" :title="f.name"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5zv5.5H19M9 13h6M9 16.5h4"/></svg><span>{{ f.name }}</span></span>
          <span v-if="!f.path" class="chat-file-ring" aria-hidden="true"></span>
          <button type="button" class="chat-file-remove" :aria-label="'Remove ' + f.name" @mousedown.prevent @click="remove(f, $event)"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6"/></svg></button>
        </li>
      </TransitionGroup>
      <textarea id="chat-message" ref="box" rows="1" :placeholder="suggesting ? suggested : placeholder" aria-label="Message" :value="text"
        :aria-description="suggesting ? `Suggested: ${suggested}.${desktop ? ' Press Tab to use it.' : ''}` : null"
        @input="typed" @scroll.passive="markEdges(box)" @keydown="enter" @paste="paste"></textarea>
      <button type="button" class="chat-attach" aria-label="Attach" title="Attach a file" @click="picker.click()"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>
      <kbd v-if="suggesting && desktop" class="chat-suggestion-tab" aria-hidden="true">Tab</kbd>
      <button v-if="suggesting && !desktop" type="button" class="chat-suggestion-use" aria-label="Use the suggested message" @click="useSuggestion">Use</button>
      <button type="button" :class="['chat-mic', { recording }]" :aria-label="micLabel" :title="micLabel" :disabled="micDisabled" v-on="micEvents"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <div class="chat-go">
        <span :class="{ on: stopAt !== 'slot' }" :inert="stopAt === 'slot'" :aria-hidden="stopAt === 'slot' || null"><button type="submit" :key="composer.sendKey" class="chat-send" aria-label="Send" :aria-describedby="followUpHint ? 'chat-follow-up' : null"
        :title="sendHint || 'Send (Enter)'" :disabled="sendDisabled"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></span>
        <span :class="{ on: stopAt === 'slot' }" :inert="stopAt !== 'slot'" :aria-hidden="stopAt !== 'slot' || null"><button v-if="composer.stop || stopping" type="button" :key="composer.stopKey" class="chat-stop" aria-label="Stop" aria-keyshortcuts="Escape"
          :title="desktop ? 'Stop (Esc)' : null" :disabled="!canStop" :aria-disabled="stopReady === Infinity || null" @click="pressStop"><svg viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="3" fill="currentColor"/></svg></button></span>
      </div>
      <input ref="picker" type="file" multiple hidden @change="picked">
    </form>
    <ChatPr :id="id" />
  </div>
</template>
