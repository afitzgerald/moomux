<template>
  <dialog id="about-sheet" ref="sheet" class="mac-compact-dialog" aria-labelledby="about-title" @close="onClose">
    <DrawerGrabber />
    <h2 id="about-title">About Moomux</h2>
    <iframe v-if="loaded" title="Version and acknowledgements" sandbox src="about.html"></iframe>
    <form method="dialog"><button autofocus data-close>Done</button></form>
  </dialog>
</template>

<script setup>
import DrawerGrabber from "./DrawerGrabber.vue";
import { ref, useTemplateRef, watch } from "vue";
import { store } from "../store.js";

const sheet = useTemplateRef("sheet");
// The notices load only while the sheet is open.
const loaded = ref(false);

watch(() => store.aboutOpen, open => {
  if (!open) return;
  store.aboutOpen = false;
  if (document.querySelector("dialog[open]")) return;
  store.pane?.hide(true);
  loaded.value = true;
  sheet.value.showModal();
}, { flush: "sync" });
function onClose() {
  loaded.value = false;
  if (!document.querySelector("dialog[open]")) store.pane?.hide(false);
}
</script>
