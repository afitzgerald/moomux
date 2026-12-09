<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { core, call, saveVisibility } from "../mac-core-settings.js";
import { openCodeModelIds, readOpenCodeCatalog } from "../model-catalog.js";

const sheet = ref();
const discovered = ref([]);
const catalogStatus = ref("");
let catalogRequest;

const excluded = computed(() => core.cfg?.excluded_models || {});
const catalogAgent = computed(() => core.agents?.find(a => a.name === "opencode") ||
  (excluded.value.opencode?.some(id => id !== "default") && { name: "opencode" }));
function modelIds(agent) {
  const ids = agent.name === "opencode"
    ? openCodeModelIds(discovered.value, excluded.value.opencode || [])
    : agent.models || [];
  return ids.filter(id => id !== "default");
}
const sections = computed(() => {
  if (!core.agents) return [];
  const rows = core.agents.filter(a => a.name !== "opencode");
  if (catalogAgent.value) rows.push(catalogAgent.value);
  return rows.map(agent => ({ agent, ids: modelIds(agent) }))
    .filter(({ agent, ids }) => ids.length || agent.name === "opencode");
});

watch(() => core.modelsOpen, async open => {
  if (!open) {
    if (sheet.value.open) sheet.value.close();
    return;
  }
  if (sheet.value.open) return;
  discovered.value = [];
  catalogStatus.value = "Finding OpenCode models…";
  await nextTick();
  if (!core.modelsOpen) return;
  sheet.value.showModal();
  if (!catalogAgent.value) return;
  const request = catalogRequest = readOpenCodeCatalog(call);
  const { models, status } = await request;
  if (request !== catalogRequest || !sheet.value.open) return;
  discovered.value = models;
  catalogStatus.value = status;
}, { flush: "sync" });
</script>

<template>
<dialog id="hidden-models-sheet" ref="sheet" class="mac-compact-dialog" aria-label="Hidden models" @close="core.modelsOpen = false">
  <fieldset id="model-visibility" aria-label="Model visibility" :disabled="core.disabled">
    <fieldset v-for="{ agent, ids } in sections" :key="`${agent.name}:${core.rev}`">
      <legend>{{ agent.name === "opencode" ? "OpenCode" : agent.name }}</legend>
      <template v-if="agent.name === 'opencode' && catalogStatus">{{ catalogStatus }}</template>
      <label v-for="id in ids" :key="id">{{ agent.model_names?.[id] || id }}<input type="checkbox" switch :name="agent.name" :value="id" :checked="!excluded[agent.name]?.includes(id)" @change="saveVisibility($event, 'SetModelExcluded', { agent: agent.name, model: id })"></label>
      <p v-if="agent.name === 'opencode'">Models are discovered across projects on this core. Hiding a model applies to all projects.</p>
    </fieldset>
    <template v-if="!sections.length">No model lists yet. They come from agent-usage.</template>
  </fieldset>
  <p role="status" id="model-settings-status">{{ core.status }}</p>
  <form method="dialog" class="buttons"><button>Done</button></form>
</dialog>
</template>
