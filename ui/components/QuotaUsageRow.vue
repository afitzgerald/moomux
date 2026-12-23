<template>
  <div class="quota-row">
    <span>{{ name }}</span>
    <span v-if="window.awaitingUpdate">{{ awaitingUpdateText }}</span>
    <span v-else :class="`quota-${window.level}`">{{ window.percent }}% {{ store.freeQuota ? "free" : "used" }}</span>
  </div>
  <template v-if="window.pace">
    <div class="quota-pace-track" :class="`quota-${window.level}`" :style="track" aria-hidden="true">
      <span></span>
    </div>
    <small class="quota-pace-text">{{ window.pace.text }}</small>
  </template>
</template>

<script setup>
import { computed } from "vue";
import { store } from "../store.js";
import { awaitingUpdateText } from "../usage.js";

const props = defineProps({ window: { type: Object, required: true } });
const name = computed(() => props.window.kind === "weekly_all" ? "Weekly" :
  props.window.kind === "session" ? "5-hour" : props.window.label);
const track = computed(() => ({
  "--quota": `${Math.max(0, Math.min(100, props.window.percent))}%`,
  "--quota-pace": `${store.freeQuota ? 100 - props.window.pace.expected : props.window.pace.expected}%`,
}));
</script>
