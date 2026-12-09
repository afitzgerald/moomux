<script setup>
import { onMounted, useTemplateRef, watch } from "vue";

// Shows a DOM node that an imperative helper built (check-timings.js ticks its own clocks).
const props = defineProps({ node: Object });
const host = useTemplateRef("host");
const fill = () => host.value.replaceChildren(...(props.node ? [props.node] : []));
onMounted(fill);
watch(() => props.node, fill);
</script>

<template><span ref="host" class="dom-node" /></template>

<style>
.dom-node { display: contents }
</style>
