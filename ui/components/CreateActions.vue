<template>
  <div class="buttons">
    <button class="chrome-glass-button" type="button" data-close :disabled="uploading" @click="$emit('cancel')">Cancel</button>
    <button id="submit-create" class="chrome-glass-button" :disabled="disabled" :data-prominent="disabled ? null : ''"
      aria-label="Create session">{{ compact ? "Create" : "Create session" }}</button>
  </div>
</template>

<script setup>
defineProps({ compact: Boolean, uploading: Boolean, disabled: Boolean });
defineEmits(["cancel"]);
</script>
