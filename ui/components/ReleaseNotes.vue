<template>
  <section class="release-notes" aria-label="Release notes">
    <p v-if="!phoneListToolbar" id="core-update" :hidden="desktop || !store.notes.update">{{ desktop ? "" : store.notes.update }}</p>
    <details id="mac-core-update" :hidden="!desktop || !store.notes.update" :open="coreUpdateOpen" @toggle="coreUpdateOpen = $event.target.open">
      <summary>{{ desktop ? store.notes.update : "" }}</summary>
      <p>Update the core on the computer running <code>moomux serve</code>. For a Homebrew install, run <code>brew update &amp;&amp; brew upgrade moomux</code>; otherwise use the original install method. Restart the core after upgrading. This does not update Moomux.</p>
    </details>
    <AppUpdate v-if="!phoneListToolbar" />
    <details v-for="[id, panel] in panels" :id="id" :key="id" :hidden="!panel" :open="panel?.open" @toggle="panel && (panel.open = $event.target.open)">
      <summary>{{ panel?.subject }}</summary>
      <div><ReleaseList v-if="panel" :releases="panel.releases" /></div>
    </details>
  </section>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { desktop, phoneListToolbar } from "../platform.js";
import { store } from "../store.js";
import ReleaseList from "./ReleaseList.vue";
import AppUpdate from "./AppUpdate.vue";

const coreUpdateOpen = ref(false);
watch(() => store.notes.update, () => { coreUpdateOpen.value = false; });
const panels = computed(() => [["app-notes", store.notes.app], ["core-notes", store.notes.core]]);
</script>
