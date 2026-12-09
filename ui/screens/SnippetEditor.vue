<script setup>
import { vModalDialog } from "glass-controls";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps({
  items: { type: Array, required: true },
  prompt: Boolean,
  desktop: Boolean,
  createItem: { type: Function, required: true },
  usesAgentPrefix: { type: Function, required: true },
  save: { type: Function, required: true },
  defaults: { type: Function, required: true },
  confirm: { type: Function, required: true },
  onDismiss: { type: Function, required: true },
});

// Storage accepts legacy lists with repeated IDs; each draft row still needs
// its own render key so Vue can move it without replacing a sibling's input.
const draftRow = item => ({ key: Symbol(), item: { ...item } });
const draft = ref(props.items.map(draftRow));
const dialog = ref(null);
const content = ref(null);
const rows = ref(null);
const restoring = ref(false);
const error = ref("");
const dropIndex = ref(-1);
let drag;
let frame;
let swipe;

function save() {
  props.save(draft.value.map(row => row.item));
}

function update(item, changes) {
  Object.assign(item, changes);
  save();
}

async function add() {
  clearDrag();
  draft.value.push(draftRow(props.createItem()));
  save();
  await nextTick();
  rows.value?.lastElementChild?.querySelector("input").focus();
}

function remove(index) {
  clearDrag();
  draft.value.splice(index, 1);
  save();
}

async function move(from, to, direction) {
  clearDrag();
  draft.value.splice(to, 0, ...draft.value.splice(from, 1));
  save();
  if (!direction) return;
  await nextTick();
  const row = rows.value?.children[to];
  const button = row?.querySelector(`.${direction}:enabled`) || row?.querySelector(".up:enabled, .down:enabled");
  button?.focus();
}

function scroller() {
  return props.desktop ? content.value : dialog.value;
}

function rowIndexAt(x, y) {
  const hit = document.elementFromPoint(x, y);
  const children = Array.from(rows.value.children);
  // The space between two rows is also a natural place to drop.
  if (hit === rows.value) {
    const index = children.findIndex(row => row.getBoundingClientRect().bottom >= y);
    return index === -1 ? children.length - 1 : index;
  }
  return children.indexOf(hit?.closest(".snippet-rows > div"));
}

function trackDrop() {
  const container = scroller();
  const bounds = container.getBoundingClientRect();
  const { x, y, from } = drag;
  const index = rowIndexAt(x, y);
  dropIndex.value = index === from ? -1 : index;
  const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  const scroll = y < bounds.top + 32 ? -8 : y > bounds.bottom - 32 ? 8 : 0;
  if (inside && scroll) {
    const before = container.scrollTop;
    container.scrollTop += scroll;
    if (before !== container.scrollTop) frame = requestAnimationFrame(trackDrop);
  }
}

function clearDrag() {
  cancelAnimationFrame(frame);
  drag = undefined;
  dropIndex.value = -1;
}

function startDrag(event, from) {
  if (drag || !event.isPrimary || event.button !== 0) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, from };
}

function updateDrag(event) {
  if (drag?.id !== event.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  cancelAnimationFrame(frame);
  trackDrop();
}

function finishDrag(event) {
  if (drag?.id !== event.pointerId) return;
  const { from } = drag;
  const to = event.type === "pointerup" ? rowIndexAt(event.clientX, event.clientY) : -1;
  if (to !== -1 && from !== to) move(from, to);
  else clearDrag();
}

async function restore(event) {
  if (restoring.value) return;
  restoring.value = true;
  error.value = "";
  const trigger = event.currentTarget;
  trigger.focus({ preventScroll: true });
  try {
    await nextTick();
    if (!dialog.value?.open) return;
    const container = scroller();
    const scrollTop = container.scrollTop;
    const confirmed = await props.confirm(dialog.value, {
      trigger, destructive: true,
      title: "Restore Defaults",
      description: props.prompt ? "Remove all your prompt snippets?" : "Replace your terminal snippets with the defaults?",
      confirmLabel: "Restore Defaults",
    });
    if (!dialog.value?.open) return;
    if (confirmed) {
      const replacement = props.defaults();
      props.save(replacement);
      clearDrag();
      draft.value = replacement.map(draftRow);
      await nextTick();
    }
    container.scrollTop = scrollTop;
  } catch {
    error.value = "Could not restore snippet defaults.";
  } finally {
    restoring.value = false;
  }
}

function dismiss(restoreFocus = true) {
  save();
  dialog.value.close();
  // Restore the software keyboard synchronously in the dismissal gesture.
  props.onDismiss(restoreFocus);
}

function handleEnter(event) {
  if (!props.desktop || event.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || event.target.closest("button") || restoring.value) return;
  event.preventDefault();
  dismiss();
}

function startSwipe(event) {
  if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button")) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
}

function finishSwipe(event) {
  if (swipe?.id !== event.pointerId) return;
  const dy = event.clientY - swipe.y;
  const dx = Math.abs(event.clientX - swipe.x);
  swipe = undefined;
  if (event.type === "pointerup" && dy >= 56 && dy > dx) dismiss();
}

onMounted(() => {
  if (props.desktop) {
    const first = rows.value.querySelector("input");
    (first || dialog.value).focus();
    first?.select();
  }
});
onBeforeUnmount(clearDrag);
defineExpose({ dismiss });
</script>

<template>
  <dialog v-modal-dialog ref="dialog" class="snippet-editor mac-compact-dialog" aria-label="Snippets"
    :tabindex="desktop ? -1 : undefined" @cancel.prevent="dismiss()" @keydown.enter="handleEnter">
    <section ref="content" class="snippet-content">
      <header @pointerdown="startSwipe" @pointerup="finishSwipe" @lostpointercapture="finishSwipe">
        <strong>Snippets</strong>
        <button v-if="!desktop" type="button" class="done" @click="dismiss()">Done</button>
      </header>
      <div class="snippet-group">
        <p v-if="desktop && !draft.length">No snippets yet.</p>
        <div ref="rows" class="snippet-rows" @pointermove="updateDrag" @pointerup="finishDrag"
          @pointercancel="finishDrag" @lostpointercapture="finishDrag">
          <div v-for="({ key, item }, index) in draft" :key="key"
            :data-drop="dropIndex === index ? (index < drag.from ? 'before' : 'after') : undefined">
            <button v-if="!desktop" type="button" class="snippet-delete" aria-label="Delete snippet"
              @click="remove(index)">−</button>
            <input :value="item.text" placeholder="Text" aria-label="Text" autocapitalize="none"
              autocorrect="off" :spellcheck="false" @input="update(item, { text: $event.target.value })">
            <button type="button" aria-label="Use agent’s skill prefix" title="Use agent’s skill prefix"
              :aria-pressed="usesAgentPrefix(item)" @click="update(item, { skill: !usesAgentPrefix(item) })">@</button>
            <button v-if="!prompt" type="button" aria-label="Send Return" title="Send Return"
              :aria-pressed="item.submit" @click="update(item, { submit: !item.submit })">↵</button>
            <button type="button" class="up" aria-label="Move up" :disabled="index === 0"
              @click="move(index, index - 1, 'up')">↑</button>
            <button type="button" class="down" aria-label="Move down" :disabled="index === draft.length - 1"
              @click="move(index, index + 1, 'down')">↓</button>
            <span class="snippet-grip" title="Drag to reorder" aria-hidden="true"
              @pointerdown="startDrag($event, index)">☰</span>
            <button v-if="desktop" type="button" class="snippet-delete" aria-label="Delete snippet"
              @click="remove(index)">−</button>
          </div>
        </div>
        <button type="button" class="add" @click="add">Add Snippet</button>
      </div>
      <p>@ adjusts a skill’s leading /, $ or @ to match the agent.<template v-if="prompt"><br v-if="desktop">
        Added to the end of the prompt.</template><template v-else> ↵ sends Return after pasting.
        Turn it off for a command you want to finish yourself; a trailing space is kept.</template></p>
      <p v-if="error" class="snippet-error" role="alert">{{ error }}</p>
    </section>
    <footer>
      <button type="button" class="restore" @click="restore">Restore Defaults</button>
      <button v-if="desktop" type="button" class="done mac-dialog-primary" @click="dismiss()">Done</button>
    </footer>
  </dialog>
</template>
