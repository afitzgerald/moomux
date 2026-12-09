<template>
  <div v-if="phoneClient" class="drawer-grabber" aria-hidden="true"></div>
</template>

<script setup>
import { phoneClient } from "../platform.js";
</script>
