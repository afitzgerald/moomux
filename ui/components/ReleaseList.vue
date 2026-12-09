<template>
  <template v-for="release in releases" :key="release.version">
    <component :is="heading">{{ release.version }}</component>
    <template v-for="section in release.sections" :key="section.title">
      <strong v-if="section.title">{{ section.title }}</strong>
      <ul><li v-for="item in section.items" :key="item">{{ item }}</li></ul>
    </template>
  </template>
</template>

<script setup>
defineProps({ releases: Array, heading: { type: String, default: "h3" } });
</script>
