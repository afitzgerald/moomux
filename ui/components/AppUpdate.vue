<template>
  <details id="mac-app-update" :hidden="!store.appUpdate">
    <summary>{{ store.appUpdate?.text }}</summary>
    <p><template v-if="store.appUpdate">{{ store.appUpdate.mac ? "Run brew upgrade, or download it from the " : store.appUpdate.android ? "Download the new APK from the " : "Download it from the " }}<a :href="store.appUpdate.page" @click.prevent="openPage(store.appUpdate)">release page</a>.</template></p>
  </details>
</template>

<script setup>
import { store } from "../store.js";

// A plain link would navigate the app's own webview; open it in the browser instead.
const openPage = ({ open, page }) => Promise.resolve(open(page)).catch(() => {});
</script>
