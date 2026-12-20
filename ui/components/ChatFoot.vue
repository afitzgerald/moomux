<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import { usePendingPrompt } from "../claude-prompt.js";
import { store } from "../store.js";
import { lostReply } from "../chat-connection.js";
import { readSuggestion } from "../chat-menu.js";
import { chatDraft, thumbData } from "../chat-draft.js";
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
const file = useTemplateRef("file");
const error = ref("");
// The core says what is missing for voice input; the line that tells how to set it up has a link.
const setup = ref("");
const say = message => { if (live) { setup.value = ""; error.value = message; } };
const clearError = () => { error.value = ""; setup.value = ""; };
const sentList = inject("chatSent");
const { preview, busy: checking, saved, notice: promptNotice, supported, check, recover, restore, blocked } =
  usePendingPrompt(props.chat, () => terminalInput && props.thread, appendDraft);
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
// the time. Screen readers hear busyText ("Working · 12s"); the word is for the eye.
const COW_WORDS = ["Mooing", "Grazing", "Ruminating", "Chewing the cud", "Moo-ving along", "Udderly busy",
  "Churning", "Milking it", "Herding tokens", "Pasteurizing", "Mooditating", "Cowculating", "Moosing",
  "Hoofing it", "Bovinating", "Cud-crunching"];
const busyShownText = ref("");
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
  busyText.value = sending.value ? "Sending" : `Working · ${time}`;
  busyShownText.value = sending.value ? "Sending…" : `${cowWord()}… · ${time}`;
  ticking = setTimeout(showBusy, 1000);
}
// The session's state from each snapshot: "working" shows the busy line, "needs-input" its menu.
// A sync watcher, so two snapshots in one tick are both seen.
const needsInput = ref(false);
watch(() => terminalInput ? store.snapshot.views?.[id]?.state : props.composer.busy ? "working" : "idle", value => {
  // A new turn drops the last suggestion; a session that just went idle may have a new one.
  if (value === "working" || value === "needs-input") suggested.value = "";
  else if (terminalInput && value !== current) readSuggestions();
  if (value === "working" && current !== "working") {
    if (!justSent()) since = Date.now();
  }
  if (value === "working" || value === "needs-input") sentAt = 0;
  current = value;
  needsInput.value = value === "needs-input";
  showBusy();
}, { flush: "sync", immediate: true });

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
let draft = chatDraft(host, id, props.thread);
const previous = shallowRef(draft.previous());
const text = ref(draft.read());
const startedEmpty = !text.value;
const keep = () => draft.save(text.value);
watch(() => props.thread, thread => {
  if (!thread) return;
  const current = chatDraft(host, id, thread);
  // Only carry over text composed on this visit. If either draft predates
  // it, keep both and let the user decide whether to combine them.
  if (startedEmpty && text.value && !current.read()) {
    current.move({ key: draft.key, text: text.value }, text.value);
  }
  draft = current;
  text.value = draft.read();
  previous.value = draft.previous();
});
const grow = () => {
  const b = box.value;
  if (!b) return;
  b.style.height = "auto";
  b.style.height = `${Math.min(b.scrollHeight, 160)}px`;
};
watch(text, grow, { flush: "post" });
const phone = () => matchMedia("(pointer: coarse)").matches;
function typed(event) { text.value = event.target.value; keep(); }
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
  event.target.form.requestSubmit();
}
const { menu } = inject("chatMenu", { menu: shallowRef(null) });
const uploading = ref(0);
const sendHint = computed(() => {
  if (props.offline) return "Wait for Chat to reconnect.";
  if (props.composer.busy && !props.composer.followUp) {
    return props.composer.turnStatus || waitStatus.value?.hint || "Waiting for confirmation.";
  }
  if (menu.value) return menuShown.value ? "Answer above before sending your draft." : "Checking the question…";
  if (uploading.value) return "Uploading attachments…";
  if (checking.value || (terminalInput && stopping.value)) return "Checking for an unsent message…";
  if (stopping.value) return "Checking whether the turn stopped…";
  return "";
});
const sendDisabled = computed(() => sending.value || blocked.value || !!sendHint.value || recording.value || micDisabled.value || !text.value.trim());
// A draft that starts with `!` runs as a shell command: the box turns into a small terminal.
const shellDraft = computed(() => text.value.trimStart().startsWith("!"));
const followUpHint = computed(() => props.composer.followUp && !props.offline && !sendHint.value && text.value.trim());
async function submit() {
  const prompt = text.value;
  if (sendDisabled.value) return;
  suggested.value = "";
  const mine = sentList.add(prompt);
  // A rejected send must not reuse the previous turn's timer.
  sentAt = 0;
  recentSend.value = mine;
  // A switch during the request must not offer the same text as a new draft.
  text.value = "";
  keep();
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
    if (!draft.read() && !text.value) {
      draft.save(prompt);
      if (live) text.value = prompt;
    }
    if (conflict) {
      if (text.value === prompt) sentList.dismiss(mine);
      await check();
    } else say(String(e));
  } finally {
    sending.value = false;
    syncThumbs();
    showBusy();
  }
}
async function appendDraft(content, from) {
  const current = text.value.trimEnd();
  const combined = current ? `${current}\n\n${content}` : content;
  if (from) {
    if (!draft.move(from, combined)) {
      previous.value = draft.previous();
      return say("The other draft changed. Review it again.");
    }
    previous.value = null;
  } else draft.save(combined);
  text.value = combined;
  await nextTick();
  if (!live) return;
  box.value.focus();
  box.value.selectionStart = box.value.selectionEnd = text.value.length;
}

// --- Claude Code's suggested next message, read off the terminal after a reply. It shows in the
// empty box as its placeholder, as the terminal shows it dimmed in its own. Tab takes it on a
// computer; a phone has no Tab, so a Use button in the box does. A plain screen has no dim, so it is
// read only while the session is idle; in the chat nothing is typed into the terminal's box.
const suggesting = computed(() => !!suggested.value && !text.value && !recording.value && !micDisabled.value);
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
  keep();
  await nextTick();
  box.value.focus();
  box.value.selectionStart = box.value.selectionEnd = text.value.length;
}

// Keep the path separate even when the draft ends in a word or punctuation.
function insertAttachment(path) {
  const at = box.value.selectionEnd ?? text.value.length;
  const before = text.value.slice(0, at);
  text.value = before + (/\S$/.test(before) ? " " : "") + path + text.value.slice(at);
}

// --- Attached images show as thumbnails above the box until sent or their path is taken out of the message.
const thumbs = reactive([]);
let thumbCount = 0;
const addThumb = (src, alt) => { const thumb = reactive({ id: ++thumbCount, src, alt, path: undefined }); thumbs.push(thumb); return thumb; };
const dropThumb = thumb => { thumbData.delete(thumb.path); thumbs.splice(thumbs.indexOf(thumb), 1); };
for (const [path, src] of thumbData) if (text.value.includes(path)) addThumb(src, path.split("/").pop()).path = path;
const syncThumbs = () => { for (const t of [...thumbs]) if (t.path && !text.value.includes(t.path)) dropThumb(t); };
// While a send is out, the thumbnails stay: a failed send puts the message back.
watch(text, () => { if (!sending.value) syncThumbs(); });
// A file goes up through SaveFile and its path into the message, as a
// file dropped on the terminal does. An image shows dimmed while it uploads.
async function attachFiles(files) {
  // A paste may overlap a picker upload. Neither can send the caption alone.
  uploading.value++;
  try {
    for (const file of files) {
      if (!live) break;
      await attachFile(file);
    }
  } finally {
    uploading.value--;
  }
}
async function attachFile(f) {
  let thumb;
  if (f.type.startsWith("image/")) {
    // A data: URL: the app's CSP loads images from data: but not blob:.
    const src = await new Promise(done => {
      const reader = new FileReader();
      reader.onloadend = () => done(reader.result || "");
      reader.readAsDataURL(f);
    });
    thumb = addThumb(src, f.name);
  }
  await uploadDroppedFile(f, () => live, payload => action("SaveFile", payload), pasted => {
    insertAttachment(pasted);
    if (thumb) thumbData.set(thumb.path = pasted.trim(), thumb.src);
    keep();
  }).catch(e => say(String(e)));
  if (thumb && !thumb.path) dropThumb(thumb);
}
const editing = ref(null);
async function saveMarkup(thumb, file) {
  const original = thumb.path;
  const current = () => live && editing.value === thumb && thumbs.includes(thumb) && text.value.includes(original);
  const payload = await attachmentPayload(file);
  if (!current()) throw Error("The attachment changed.");
  const result = await action("SaveFile", payload);
  if (!current()) throw Error("The attachment changed.");
  const path = remoteDropText(result?.path).trim();
  // Swap only this attachment. Preserve any edits and the other images.
  text.value = text.value.replace(original, () => path);
  thumbData.delete(original);
  thumb.src = "data:image/png;base64," + payload.data;
  thumb.path = path;
  thumb.alt = file.name;
  thumbData.set(path, thumb.src);
  keep();
}

async function picked() {
  await attachFiles(Array.from(file.value.files));
  file.value.value = "";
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
  action, invoke, box: () => box.value, text: () => text.value, write: value => { text.value = value; keep(); },
  live: () => live, say, setup: note => { error.value = ""; setup.value = note; },
});
const placeholder = computed(() => micStatus.value || "Write a message");

// A width change can wrap an unchanged draft. Resize before the next layout
// so ResizeObserver can deliver the textarea and shallower transcript sizes.
let composerSize, resizeFrame;
onMounted(() => {
  let width = box.value.clientWidth;
  composerSize = new ResizeObserver(() => {
    if (box.value.clientWidth === width || resizeFrame !== undefined) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined;
      width = box.value.clientWidth;
      grow();
    });
  });
  composerSize.observe(box.value);
  document.addEventListener("keydown", onKey);
  grow();
});
onBeforeUnmount(() => {
  live = false;
  composerSize?.disconnect();
  if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
  document.removeEventListener("keydown", onKey);
  clearTimeout(ticking);
  for (const t of suggestionReads) clearTimeout(t);
});
</script>

<template>
  <div ref="foot" class="chat-foot">
    <div class="chat-busy" :hidden="!busyShown">
      <template v-if="!waitStatus">
        <ChatCow />
        <span class="chat-busy-text" aria-hidden="true">{{ busyShownText }}</span>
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
      <button v-if="composer.stop" :key="composer.stopKey" type="button" class="chat-stop" :aria-keyshortcuts="questionControls?.panel ? null : 'Escape'" :title="desktop && !questionControls?.panel ? 'Stop (Esc)' : null" :hidden="sending || stopOffline" :disabled="stopping || blocked || questionControls?.answering" @click="interrupt">Stop</button>
    </div>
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
          <button type="button" :disabled="checking || offline" @click="recover(true)">{{ text.trim() ? "Add to draft" : "Edit message" }}</button>
          <button type="button" :disabled="checking || offline" @click="recover(false)">Set aside</button>
        </div>
      </template>
      <div v-else>
        <button type="button" :disabled="checking || offline" @click="check()">Check again</button>
        <button type="button" @click="promptNotice = ''">Dismiss</button>
      </div>
    </section>
    <div v-else-if="saved" class="chat-aside">
      <span role="status">Message set aside</span>
      <button type="button" @click="restore">Restore</button>
      <button type="button" aria-label="Dismiss set-aside message" @click="saved = ''">Dismiss</button>
    </div>
    <section v-else-if="previous && !menuShown" class="chat-recovery" aria-label="Previous draft">
      <strong>Draft from another chat</strong>
      <p>{{ previous.text }}</p>
      <div>
        <button type="button" @click="appendDraft(previous.text, previous)">Bring draft here</button>
        <button type="button" @click="previous = null">Leave there</button>
      </div>
    </section>
    <div class="chat-thumbs" :style="sending ? { display: 'none' } : null">
      <button v-for="t in thumbs" :key="t.id" type="button" class="chat-thumb" :data-path="t.path" :disabled="!t.path"
        :aria-description="t.path ? 'Uploaded and in your draft.' : null"
        :aria-label="(t.path ? 'Mark up ' : 'Uploading ') + t.alt" @click="editing = t"><img :src="t.src" :alt="t.alt">
        <span v-if="t.path"><small>In draft</small>Mark up</span><span v-else>Uploading…</span>
      </button>
    </div>
    <ChatMarkup v-if="editing" :thumb="editing" :save="saveMarkup" @close="editing = null" />
    <p class="chat-mic-hint" :hidden="!recording">{{ micHint }}</p>
    <p v-if="sendHint && !offline && !sending && (composer.turnStatus || (!waitStatus && text.trim())) && (!menu || menuShown)" class="chat-status" role="status">{{ sendHint }}</p>
    <p v-else-if="followUpHint" id="chat-follow-up" class="chat-status" role="status">Adds to the current reply.</p>
    <p v-else-if="shellDraft" class="chat-status chat-shell-hint" role="status"><kbd>!</kbd> Shell command. Runs in the session's folder; output shows here.</p>
    <form :class="['chat-compose', { suggesting, shell: shellDraft }]" @submit.prevent="submit()">
      <button type="button" class="chat-attach" aria-label="Attach" title="Attach a file" @click="file.click()"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>
      <textarea id="chat-message" ref="box" rows="1" :placeholder="suggesting ? suggested : placeholder" aria-label="Message" :value="text"
        :aria-description="suggesting ? `Suggested: ${suggested}.${desktop ? ' Press Tab to use it.' : ''}` : null"
        @input="typed" @keydown="enter" @paste="paste"></textarea>
      <kbd v-if="suggesting && desktop" class="chat-suggestion-tab" aria-hidden="true">Tab</kbd>
      <button v-if="suggesting && !desktop" type="button" class="chat-suggestion-use" aria-label="Use the suggested message" @click="useSuggestion">Use</button>
      <button type="button" :class="['chat-mic', { recording }]" :aria-label="micLabel" :title="micLabel" :disabled="micDisabled" v-on="micEvents"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <button type="submit" :key="composer.sendKey" class="chat-send" aria-label="Send" :aria-describedby="followUpHint ? 'chat-follow-up' : null"
        :title="sendHint || 'Send (Enter)'" :disabled="sendDisabled"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      <input ref="file" type="file" multiple hidden @change="picked">
    </form>
    <ChatPr :id="id" />
  </div>
</template>
