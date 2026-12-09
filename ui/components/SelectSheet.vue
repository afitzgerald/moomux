<template>
  <dialog id="select-sheet" ref="sheet" aria-labelledby="select-sheet-title">
    <DrawerGrabber />
    <h2 id="select-sheet-title">{{ store.selectSheet.title }}</h2>
    <div class="select-sheet-list">
      <section v-for="(group, i) in store.selectSheet.groups" :key="i">
        <h3 v-if="group.label">{{ group.label }}</h3>
        <div class="select-sheet-rows">
          <button v-for="(choice, j) in group.choices" :key="j" type="button" :aria-pressed="String(choice.selected)" :disabled="choice.disabled"
            @click="pick(choice)">{{ choice.label }}</button>
        </div>
      </section>
    </div>
  </dialog>
</template>

<script setup>
import { useTemplateRef } from "vue";
import { store } from "../store.js";
import DrawerGrabber from "./DrawerGrabber.vue";

// android-select-sheet.js fills the sheet and opens it.
const sheet = useTemplateRef("sheet");
function pick(choice) {
  sheet.value.close();
  choice.pick();
}
</script>
