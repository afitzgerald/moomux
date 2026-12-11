<template>
  <!-- Only an explicit choice can launch an agent in a parked worktree. -->
  <details class="parked-picker" ref="picker" :hidden="!store.parkedPicker" :open="open" @toggle="onToggle" @keydown.esc="onEscape">
    <summary ref="arrow" aria-label="Start fresh with an agent" title="Start a fresh conversation in this worktree">{{ phone ? "Start fresh with…" : "▾" }}</summary>
    <div>
      <template v-if="shown">
        <strong :hidden="phone">Start fresh with…</strong>
        <button v-for="name in agents" :key="name" @click="launch(name)">{{ name }}</button>
        <template v-if="message">{{ message }}</template>
      </template>
    </div>
  </details>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { store } from "../store.js";

defineProps({ phone: Boolean });
const picker = useTemplateRef("picker"), arrow = useTemplateRef("arrow");
const open = ref(false), shown = ref(false), agents = ref([]), message = ref("");
let revision = 0;

// Another session's picker starts closed.
watch(() => store.parkedPicker, () => { revision++; open.value = false; }, { flush: "sync" });

async function onToggle(event) {
  const current = ++revision;
  open.value = event.target.open;
  if (!open.value || !store.parkedPicker) return;
  shown.value = true;
  agents.value = [];
  message.value = "Loading agents…";
  try {
    const [options, config] = await Promise.all([store.dispatch("AgentOptions"), store.dispatch("Config")]);
    if (!open.value || current !== revision) return;
    const names = options.agents.map(agent => agent.name).filter(Boolean);
    const visible = names.filter(name => !config.cfg?.excluded_agents?.includes(name));
    agents.value = visible.length ? visible : names.slice(0, 1);
    message.value = names.length ? "" : "No agents available.";
  } catch (error) {
    if (open.value && current === revision) { agents.value = []; message.value = String(error); }
  }
}
function launch(name) {
  open.value = false;
  store.launchParked(name);
}
function onEscape() {
  open.value = false;
  arrow.value.focus();
}
const outside = event => { if (open.value && !picker.value.contains(event.target)) open.value = false; };
const close = () => { open.value = false; };
onMounted(() => { document.addEventListener("pointerdown", outside); window.addEventListener("blur", close); });
onBeforeUnmount(() => { document.removeEventListener("pointerdown", outside); window.removeEventListener("blur", close); });
</script>
