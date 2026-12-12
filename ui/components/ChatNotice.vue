<script setup>
defineProps({ notice: Object, busy: Boolean });
defineEmits(["retry", "terminal"]);
</script>

<template>
  <div class="notice">
    <div role="status" :aria-busy="busy">
      <strong v-if="notice.title">{{ notice.title }}</strong>
      <p>{{ notice.text }}</p>
    </div>
    <div v-if="notice.title || !busy" class="notice-actions">
      <button v-if="notice.retry" type="button" :disabled="busy" @click="$emit('retry')">{{ busy ? "Checking…" : "Retry" }}</button>
      <button type="button" @click="$emit('terminal')">Return to Terminal</button>
    </div>
  </div>
</template>

<style scoped>
.notice { margin: 12px 16px; overflow-wrap: anywhere; font-size: 14px; line-height: 1.5; color: var(--muted); padding: 12px; border-radius: 12px; background: color-mix(in srgb, CanvasText 5%, Canvas) }
.notice strong { font-size: 16px; color: CanvasText }
.notice p { margin: 4px 0 0; font-size: 14px }
.notice-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; margin-top: 12px }
.notice-actions button { min-width: 44px }
.notice-actions button:first-child:not(:last-child) { padding-inline: 16px; border-radius: 22px; color: white; background: #145ec0 }
button { min-height: 44px; background: transparent; padding: 0 6px; font: inherit; font-size: 14px; font-weight: 600;
  color: light-dark(#1159b5,#8ab9ff); cursor: pointer; border: none }
button:disabled { opacity: .6; cursor: default }
</style>
