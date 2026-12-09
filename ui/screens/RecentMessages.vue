<script setup>
import DrawerGrabber from "../components/DrawerGrabber.vue";
import { nextTick, onBeforeUnmount, ref } from "vue";

const { getPane, terminalContainer } = defineProps({ getPane: { type: Function, required: true }, terminalContainer: Function });
const dialog = ref(null);
const output = ref(null);
// The toast sits in the live terminal on a phone, so it moves with the terminal; elsewhere it stays in place.
const container = ref(null);
const historyOpen = ref(false);
const toast = ref("");
const nativeNotice = ref(false);
const key = "moomuxRecentMessages";
const limit = 50;
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
const history = ref([]);
try {
  const saved = JSON.parse(sessionStorage.getItem(key));
  if (Array.isArray(saved)) history.value = saved.filter(entry => entry &&
    typeof entry.message === "string" && Number.isFinite(Date.parse(entry.time))).slice(0, limit);
} catch { /* History still works for the current page if storage is unavailable. */ }

const swipeDistance = 44;
let timeout, noticePane, noticeID = 0;
let drag, wheelX = 0, lastWheel = -Infinity;
function syncPane() {
  const next = terminalContainer?.() ?? null;
  if (next !== container.value) {
    resetDrag();
    container.value = next;
  }
  nativeNotice.value = !!noticePane?.showNotice && noticePane === getPane();
}
function resetDrag() {
  const pointer = drag?.id;
  drag = null;
  const el = output.value;
  if (!el) return;
  el.style.removeProperty("transform");
  if (pointer !== undefined && el.hasPointerCapture(pointer)) el.releasePointerCapture(pointer);
}
function hideToast() {
  clearTimeout(timeout);
  resetDrag();
  wheelX = 0;
  lastWheel = -Infinity;
  toast.value = "";
  noticePane?.showNotice?.("");
  noticePane = null;
  syncPane();
}
function dismissNative(source, id) {
  if (toast.value && source === noticePane && source === getPane() && id === noticeID) hideToast();
}
function down(event) {
  if (drag || !event.isPrimary || event.button !== 0) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  output.value.setPointerCapture(event.pointerId);
}
function move(event) {
  if (drag?.id !== event.pointerId) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  output.value.style.transform = Math.abs(dx) > Math.abs(dy) ? `translateX(${dx}px)` : "";
}
function up(event) {
  if (drag?.id !== event.pointerId) return;
  const dx = Math.abs(event.clientX - drag.x), dy = Math.abs(event.clientY - drag.y);
  if (dx >= swipeDistance && dx > dy) hideToast();
  else resetDrag();
}
function cancelDrag(event) {
  if (drag?.id === event.pointerId) resetDrag();
}
function wheel(event) {
  if (event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
    wheelX = 0;
    return;
  }
  event.preventDefault();
  if (event.timeStamp - lastWheel > 150) wheelX = 0;
  lastWheel = event.timeStamp;
  wheelX += event.deltaX;
  if (Math.abs(wheelX) >= swipeDistance) hideToast();
}
function show(message, { pending = false } = {}) {
  hideToast();
  if (!message) return;
  message = String(message);
  noticePane = getPane();
  syncPane();
  toast.value = message;
  const id = ++noticeID, shown = noticePane;
  // The native pane measures the element, so wait for it to render the new text and move into the terminal.
  nextTick(() => { if (toast.value && id === noticeID) shown?.showNotice?.(message, id, output.value); });
  if (pending) return;
  history.value.unshift({ time: new Date().toISOString(), message });
  if (history.value.length > limit) history.value.pop();
  try { sessionStorage.setItem(key, JSON.stringify(history.value)); }
  catch { /* Keep the in-memory history if storage is unavailable. */ }
  timeout = setTimeout(hideToast, 6000);
}

function open() {
  if (document.querySelector("dialog[open]")) return;
  getPane()?.hide(true);
  dialog.value.showModal();
  historyOpen.value = true;
}
function close() {
  // A native dialog queues its close event. It may already have reopened.
  if (dialog.value?.open) return;
  historyOpen.value = false;
  if (dialog.value && !document.querySelector("dialog[open]")) getPane()?.hide(false);
}
onBeforeUnmount(() => {
  clearTimeout(timeout);
  hideToast();
  if (dialog.value.open) {
    dialog.value.close();
    close();
  }
});
defineExpose({ show, open, syncPane, dismissNative });
</script>

<template>
  <Teleport :to="container" :disabled="!container">
    <output id="notice" ref="output" role="status" :hidden="!toast" :data-native-notice="nativeNotice ? '' : null"
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag"
      @wheel="wheel">{{ toast }}</output>
  </Teleport>
  <dialog id="notice-history" ref="dialog" class="mac-compact-dialog" aria-labelledby="notice-history-title" @close="close">
    <DrawerGrabber />
    <h2 id="notice-history-title">Recent Messages</h2>
    <template v-if="historyOpen">
      <p v-if="!history.length" class="notice-history-empty">No messages yet.</p>
      <ol v-else aria-label="Messages">
        <li v-for="{ time, message } in history">
          <time :datetime="time">{{ clock.format(new Date(time)) }}</time>
          <p>{{ message }}</p>
        </li>
      </ol>
    </template>
    <form method="dialog" class="buttons"><button autofocus data-close>Done</button></form>
  </dialog>
</template>
