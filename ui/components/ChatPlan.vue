<script>
import { reactive } from "vue";
// Whether the reader opened or closed the plan of each conversation, until the app restarts.
const choices = reactive(new Map());
</script>

<script setup>
import { computed, inject, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import { watchEdges } from "../chat-edges.js";
import { stateWords } from "../chat-plan.js";
import { curve, slideLine, still } from "../chat-slide.js";

// The agent's plan, over the message box: how far along it is, and what it is on. It opens to its steps, which slide up
// from behind this line. So the line stays under the pointer, and a second press closes them again.
const props = defineProps({ feed: Object, id: String });
const emit = defineEmits(["jump", "resize"]);
const { plan } = props.feed;
const working = inject("chatWorking");
const el = useTemplateRef("el");

const items = computed(() => plan.value?.items || []);
const done = computed(() => items.value.filter(item => item.state === "done").length);
const allDone = computed(() => done.value === items.value.length);
// What it is on now, else what comes next, else what went wrong.
const current = computed(() => ["now", "todo", "failed"].map(state => items.value.findIndex(item => item.state === state)).find(at => at >= 0) ?? -1);
const name = computed(() => allDone.value ? "Plan, all done"
  : `Plan, ${done.value} of ${items.value.length} done, ${{ now: "now", todo: "next", failed: "failed" }[items.value[current.value].state]}: ${items.value[current.value].text}`);
// The message can be older than the ones loaded here.
const source = computed(() => props.feed.list.some(node => node.itemId === plan.value?.itemId || node.ids?.includes(plan.value?.itemId)));

// A finished plan says so for four seconds once the turn is over, and then leaves, but not from under the pointer or the
// keyboard's focus (a click leaves the focus on the line too, in some engines). A chat that opens on one long finished never shows it.
const left = shallowRef(null), pointed = ref(false), focused = ref(false);
const shown = computed(() => plan.value && plan.value !== left.value);
watch(plan, (now, was) => { if (now && allDone.value && !working.value && (!was || was === left.value)) left.value = now; }, { immediate: true });
watch(() => shown.value && allDone.value && working.value !== undefined && !working.value && !pointed.value && !focused.value && plan.value, (over, _, cleanup) => {
  if (!over) return;
  const leaving = setTimeout(() => { left.value = over; }, 4000);
  cleanup(() => clearTimeout(leaving));
}, { immediate: true });
watch(shown, on => { if (!on) pointed.value = focused.value = false; });

// A finished plan folds, whatever you chose for the one going on. You can still look at it.
const review = ref(false);
watch(allDone, () => { review.value = false; });
const open = computed(() => allDone.value ? review.value : !!choices.get(props.id));
function toggle() {
  if (allDone.value) review.value = !review.value;
  else choices.set(props.id, !open.value);
}
// Without motion the height changes at once. The chat takes its new end right away: after a second change within the
// frame, the height would be the old one again, and the chat would seem scrolled up.
function finish(done) {
  done();
  emit("resize");
}
// A press in the middle of a slide turns it around from where it is.
function slide(el, done) {
  const tall = () => el.getBoundingClientRect().height, [running] = el.getAnimations();
  const from = running || !open.value ? tall() : 0;
  running?.cancel();
  if (still.matches) return finish(done);
  el.animate({ height: [`${from}px`, `${open.value ? tall() : 0}px`] }, { duration: 200, easing: curve }).onfinish = done;
}
// Its borders go last, so the margin takes them back.
const leave = (el, done) => still.matches ? finish(done) : slideLine(el, false, done, "-2px");
// A long plan shows the steps around the current one. A button for a single hidden step would take that step's room.
const whole = reactive({ earlier: false, later: false });
const range = computed(() => {
  const count = items.value.length;
  if (count <= 6) return [0, count];
  const from = Math.max(0, Math.min((current.value < 0 ? count : current.value) - 1, count - 3)), to = from + 3;
  return [whole.earlier || from === 1 ? 0 : from, whole.later || to === count - 1 ? count : to];
});
// The first step that a button brings takes its focus.
async function more(side, at) {
  whole[side] = true;
  await nextTick();
  el.value?.querySelectorAll("li > button")[at]?.focus();
}
// The list is short on a small screen. It keeps the current step in view as the plan moves on, and as the keyboard or a
// long draft takes from its height.
const list = useTemplateRef("list");
function follow() {
  const at = list.value?.querySelector("[aria-current]");
  if (at) list.value.scrollTop = at.offsetTop - (list.value.clientHeight - at.offsetHeight) / 2;
}
watch([open, plan, shown], follow, { immediate: true, flush: "post" });
watch(list, (box, _, cleanup) => {
  if (!box) return;
  cleanup(watchEdges(box));
  let tall = box.clientHeight;
  const size = new ResizeObserver(() => {
    if (box.clientHeight && box.clientHeight < tall) follow();
    tall = box.clientHeight;
  });
  size.observe(box);
  cleanup(() => size.disconnect());
}, { flush: "post" });
</script>

<template>
  <Transition name="chat-todo" appear @leave="leave">
    <section v-if="shown" ref="el" class="chat-todo" aria-label="Plan"
      @pointerenter="pointed = true" @pointerleave="pointed = false" @focusin="focused = $event.target.matches(':focus-visible')" @focusout="focused = false">
      <button type="button" class="chat-todo-line" :aria-expanded="open" :aria-label="name" @click="toggle">
        <span v-if="allDone" class="chat-check done"></span>
        <span v-else class="chat-todo-ring" :style="{ '--part': done / items.length }"></span>
        <strong>{{ allDone ? "All done" : `${done} of ${items.length}` }}</strong>
        <span v-if="!allDone" class="chat-todo-now">{{ open ? "done" : items[current].state === "failed" ? `Failed: ${items[current].text}` : items[current].text }}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>
      </button>
      <Transition :css="false" @enter="slide" @leave="slide"><div v-show="open" class="chat-todo-body"><div ref="list" class="chat-todo-steps">
        <button v-if="range[0]" type="button" class="chat-todo-more" @click="more('earlier', 0)">{{ range[0] }} earlier</button>
        <ul role="list">
          <li v-for="(item, i) in items.slice(...range)" :key="range[0] + i" :class="item.state" :aria-current="range[0] + i === current ? 'step' : null">
            <span :class="['chat-check', item.state]" role="img" :aria-label="stateWords[item.state]"></span>
            <!-- They all lead to one message, so the keyboard stops at one of them. -->
            <button type="button" :disabled="!source" :tabindex="range[0] + i === Math.max(current, range[0]) ? 0 : -1" @click="$emit('jump', plan.itemId)">{{ item.text }}</button>
          </li>
        </ul>
        <button v-if="range[1] < items.length" type="button" class="chat-todo-more" @click="more('later', range[1] - range[0])">{{ items.length - range[1] }} later</button>
      </div></div></Transition>
    </section>
  </Transition>
</template>
