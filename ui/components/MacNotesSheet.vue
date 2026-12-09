<template>
  <dialog id="mac-notes-sheet" ref="sheet" class="mac-compact-dialog" aria-labelledby="mac-notes-title" @close="onClose">
    <h2 id="mac-notes-title">What’s New</h2>
    <div class="mac-notes-body" ref="body">
      <section v-for="group in groups" :key="group.name">
        <h3>{{ group.name }}</h3>
        <ReleaseList :releases="group.releases" heading="h4" />
      </section>
    </div>
    <form method="dialog"><button autofocus data-close>Done</button></form>
  </dialog>
</template>

<script setup>
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { store } from "../store.js";
import { appData, appKey, coreKey, previewVersion, releaseList, takeUnseen } from "../release-notes.js";
import ReleaseList from "./ReleaseList.vue";

const sheet = useTemplateRef("sheet");
const body = useTemplateRef("body");
const groups = ref([]);
const bundled = releaseList(appData);
let core = [], version, ready = false, historyMode = false;
let macShown = [], coreShown = [];
const hidePane = hidden => store.pane?.hide(hidden);

function render(mac, core) {
  groups.value = [["Moomux", mac], ["Core", core]].filter(([, releases]) => releases.length)
    .map(([name, releases]) => ({ name, releases }));
  if (!sheet.value.open) {
    hidePane(true);
    sheet.value.showModal();
    nextTick(() => { body.value.scrollTop = 0; });
  }
}
function present() {
  if (!ready || document.querySelector("dialog[open]:not(#mac-notes-sheet)")) return;
  if (sheet.value.open && historyMode) return;
  const mac = takeUnseen(previewVersion, bundled, appKey);
  const fresh = takeUnseen(version, core, coreKey);
  if (!mac.length && !fresh.length) return;
  if (!sheet.value.open) {
    macShown = mac;
    coreShown = [];
  }
  const versions = new Set(fresh.map(r => r.version));
  coreShown = fresh.concat(coreShown.filter(r => !versions.has(r.version)));
  historyMode = false;
  render(macShown, coreShown);
}
function history() {
  if (document.querySelector("dialog[open]")) return;
  historyMode = true;
  // Opening history before Watch answers counts as viewing the bundled notes.
  takeUnseen(previewVersion, bundled, appKey);
  takeUnseen(version, core, coreKey);
  render(bundled, core);
}
function onClose() {
  if (!document.querySelector("dialog[open]")) hidePane(false);
}
const afterClose = () => queueMicrotask(present);

let timeout, signature;
onMounted(() => {
  window.addEventListener("moomux-release-history", history);
  document.addEventListener("close", afterClose, true);
  timeout = setTimeout(() => { ready = true; present(); }, 2000);
});
onUnmounted(() => {
  clearTimeout(timeout);
  window.removeEventListener("moomux-release-history", history);
  document.removeEventListener("close", afterClose, true);
});

// Each snapshot replaces store.whatsNew, so present() also runs when the notes themselves did not change.
watch(() => store.whatsNew, ({ version: current, releases }) => {
  clearTimeout(timeout);
  ready = true;
  const next = JSON.stringify([current, releases]);
  if (next !== signature) {
    signature = next;
    version = current;
    core = releases;
    if (historyMode && sheet.value.open) {
      takeUnseen(version, core, coreKey);
      render(bundled, core);
    }
  }
  present();
});
</script>
