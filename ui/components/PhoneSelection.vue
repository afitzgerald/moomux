<template>
  <!-- Clicking Copy or Done must not focus a button we are about to hide. -->
  <div class="phone-selection" :hidden="!ui.shown" @mousedown="$event.target.closest('button') && $event.preventDefault()">
    <div class="selection-menu"><button type="button" @click="copy">Copy</button><button type="button" @click="done">Done</button></div>
    <span class="selection-grip" data-side="start" aria-hidden="true" :style="ui.start"></span>
    <span class="selection-grip" data-side="end" aria-hidden="true" :style="ui.end"></span>
  </div>
</template>

<script setup>
// phone-selection.js owns the selection and drives `ui`: whether the menu shows and where the two grips sit.
defineProps({ ui: Object, copy: Function, done: Function });
</script>
