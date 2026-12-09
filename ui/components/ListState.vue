<template>
  <p id="list-state" aria-live="polite" :hidden="!store.listNotice.message">{{ store.listNotice.message }}<template v-if="store.listNotice.button"><br><button type="button" @click="store.listNotice.add()">Add a project…</button></template></p>
</template>

<script setup>
import { store } from "../store.js";
</script>
