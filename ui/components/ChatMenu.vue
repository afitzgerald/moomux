<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from "vue";
import { readMenu } from "../chat-menu.js";

// While the session needs input, read the pane and show its menu: one
// button per option, each pressing that option's key.
const props = defineProps({ chat: Object, needsInput: Boolean });
const emit = defineEmits(["error", "visible"]);
const { id, action, onTerminal } = props.chat;
let live = true, polling, shown = "", serial = 0, fields = 0;
const { menu: found, question, promptKey } = inject("chatMenu");
const questionId = useId();
// The question is already in its card above, from Claude's call: the buttons need no copy of it.
// Computed, so it is checked again as messages arrive (the card can come after the screen was read).
const asked = inject("chatAsked", () => []);
const flat = text => typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
const repeat = computed(() => {
  const shown = flat(found.value?.text || "");
  return !!shown && asked().some(q => { q = flat(q); return q && (q.endsWith(shown) || shown.endsWith(q)); });
});
// Keep an unfinished typed answer if the same menu comes back. Hide it
// while the pane is being checked after a switch to another app.
const rechecking = ref(false);
const hidden = computed(() => rechecking.value || !found.value);
let read = 0;
const checkingAnswer = ref(false);
const sending = ref(false);
const busy = computed(() => checkingAnswer.value || sending.value);
// The field for a typed answer: { digit, n }; a new n is a new, empty field.
const typing = ref(null);
const field = useTemplateRef("field");
watch(promptKey, () => { typing.value = null; });
watch(hidden, value => emit("visible", !value), { immediate: true });

function refreshMenu() { readPane(false); }
async function readPane(forAnswer) {
  clearTimeout(polling);
  const request = ++read;
  // A new read supersedes a pending check, never a send already in flight.
  checkingAnswer.value = forAnswer;
  if (!live) return;
  if (!props.needsInput) return showMenu(null);
  // Nobody sees the menu of a hidden page: ask the core again when the page is back.
  if (document.hidden) { rechecking.value = true; return; }
  const reply = await action("Capture", { ids: [id] }).catch(() => null);
  if (!live || !props.needsInput || request !== read || document.hidden) return;
  checkingAnswer.value = false;
  // A dropped request or an omitted pane tells us nothing about the menu.
  // Keep the field mounted and hide all actions until a fresh read succeeds.
  const screen = reply?.screens?.[id];
  rechecking.value = typeof screen !== "string";
  if (!rechecking.value) showMenu(readMenu(screen));
  // Polls every 1.5 s while a menu waits; a key pressed in the terminal shows within that.
  polling = setTimeout(refreshMenu, 1500);
  return !rechecking.value;
}
function showMenu(next) {
  const key = JSON.stringify(next);
  if (key === shown) return;
  shown = key;
  found.value = next?.options.length ? next : null;
  sending.value = false;
  typing.value = null;
  serial++;
}
watch(() => props.needsInput, refreshMenu, { immediate: true });
document.addEventListener("visibilitychange", refreshMenu);

// An option that asks for typed text takes it in a field here. The
// arrows move Claude's cursor onto it (in a multi-select a digit only
// ticks it), and SendText types the answer there and presses Enter.
const typed = label => /^\d\. (\[.\] )?(Type something|Tell Claude what to change)/.test(label);
const buttons = computed(() => {
  const menu = found.value;
  if (!menu) return [];
  const pick = k => menu.preview ? [k, "Enter"] : [k];
  const keys = k => () => answer(() => action("SendKeys", { id, keys: k }));
  const count = question.value?.options.length || 0;
  return [...menu.options.map((o, i) => ({ label: o.label, run: i >= count && typed(o.label) ? () => typeInto(o.key) : keys(pick(o.key)) })),
    ...(menu.next ? [{ label: menu.next.label, run: keys([menu.next.key]) }] : []),
    ...(menu.cancel ? [{ label: "Cancel", cancel: true, run: keys(["Escape"]) }] : [])];
});
const choices = computed(() => question.value ? buttons.value.slice(0, question.value.options.length) : buttons.value);
const extras = computed(() => question.value ? buttons.value.slice(choices.value.length) : []);
// The menu may have changed since it was drawn, answered in the terminal
// or followed by another: keys then go only to the menu shown now, after
// it is drawn again.
async function answer(send) {
  if (hidden.value || document.hidden || busy.value || !props.needsInput) return;
  const drawn = found.value, original = question.value, key = promptKey.value;
  if (!await readPane(true)) return;
  if (!live || !props.needsInput || hidden.value || document.hidden || found.value !== drawn ||
      question.value !== original || promptKey.value !== key) return;
  sending.value = true;
  await send().catch(e => { if (live) emit("error", String(e)); });
  if (!live || found.value !== drawn) return;
  shown = "";
  clearTimeout(polling);
  polling = setTimeout(refreshMenu, 300);
}
async function typeInto(digit) {
  if (typing.value?.digit !== digit) typing.value = { digit, n: ++fields };
  await nextTick();
  field.value?.focus();
}
function submit() {
  // A newline would press Enter in the field before the answer ends.
  const text = field.value.value.replace(/\s+/g, " ").trim();
  const { digit } = typing.value;
  const menu = found.value;
  if (text) answer(async () => {
    const moves = Number(digit) - menu.cursor;
    if (moves) await action("SendKeys", { id, keys: Array(Math.abs(moves)).fill(moves > 0 ? "Down" : "Up") });
    await action("SendText", { id, key: digit, text }).catch(e => {
      // An older core types only in the terminal; its cursor is on the field now.
      if (!String(e).includes('unknown method "SendText"')) throw e;
      onTerminal();
    });
  });
}
onBeforeUnmount(() => { live = false; clearTimeout(polling); document.removeEventListener("visibilitychange", refreshMenu); });
</script>

<template>
  <p v-if="rechecking && found" class="chat-status" role="status">Checking the question again…</p>
  <div class="chat-menu" :class="{ 'chat-choice': question }" :hidden="hidden">
    <template v-if="found">
      <div class="chat-menu-body">
        <template v-if="question">
          <div v-if="question.header" class="chat-choice-header">{{ question.header }}</div>
          <div :id="questionId" class="chat-choice-question">{{ question.q }}</div>
        </template>
        <pre v-else-if="found.text" :hidden="repeat">{{ found.text }}</pre>
        <div class="chat-menu-options" role="group" :aria-labelledby="question ? questionId : undefined">
          <button v-for="(b, i) in choices" :key="`${serial}-${i}`" type="button" :disabled="busy" @click="b.run()"
            :aria-label="question ? b.label : undefined" :aria-describedby="question?.options[i].description ? `${questionId}-${i}` : undefined">
            <template v-if="question">
              <span>
                <strong>{{ question.options[i].label }}</strong>
                <span v-if="question.options[i].description" :id="`${questionId}-${i}`" class="chat-ask-d">{{ question.options[i].description }}</span>
              </span>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg>
            </template>
            <template v-else>{{ b.label }}</template>
          </button>
        </div>
      </div>
      <div v-if="extras.length" class="chat-choice-actions">
        <button v-for="b in extras" :key="b.label" :class="{ 'chat-choice-cancel': b.cancel }" type="button" :disabled="busy" @click="b.run()">
          {{ typed(b.label) ? "Other…" : b.label.replace(/^\d\. /, "") }}
        </button>
      </div>
      <form v-if="typing" :key="typing.n" class="chat-menu-answer" @submit.prevent="submit"><input ref="field" aria-label="Your answer" maxlength="1000" enterkeyhint="send"><button :disabled="busy">Answer</button></form>
    </template>
  </div>
</template>
