<script setup>
import DrawerGrabber from "../components/DrawerGrabber.vue";
import { onBeforeUnmount, ref } from "vue";

// Passing messages are never toasts: they go here, and errors are alerts.
const { getPane } = defineProps({ getPane: { type: Function, required: true } });
const dialog = ref(null);
const historyOpen = ref(false);
const key = "moomuxRecentMessages";
const limit = 50;
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
const history = ref([]);
try {
  const saved = JSON.parse(sessionStorage.getItem(key));
  if (Array.isArray(saved)) history.value = saved.filter(entry => entry &&
    typeof entry.message === "string" && Number.isFinite(Date.parse(entry.time))).slice(0, limit);
} catch { /* History still works for the current page if storage is unavailable. */ }

function show(message) {
  if (!message) return;
  history.value.unshift({ time: new Date().toISOString(), message: String(message) });
  if (history.value.length > limit) history.value.pop();
  try { sessionStorage.setItem(key, JSON.stringify(history.value)); }
  catch { /* Keep the in-memory history if storage is unavailable. */ }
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
  if (dialog.value.open) {
    dialog.value.close();
    close();
  }
});
defineExpose({ show, open });
</script>

<template>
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
