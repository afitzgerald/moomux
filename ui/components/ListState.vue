<template>
  <p id="list-state" aria-live="polite" :hidden="!store.listNotice.message">{{ store.listNotice.message }}<template v-if="store.listNotice.action"><br><button type="button" @click="store.listNotice.action.run()">{{ store.listNotice.action.label }}</button></template></p>
</template>

<script setup>
import { store } from "../store.js";
</script>
