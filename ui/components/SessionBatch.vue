<template>
<section :class="phoneListToolbar ? 'phone-selection-bar' : 'mac-batch'" aria-label="Selected session actions" :hidden="!view.active">
  <strong role="status" :class="phoneListToolbar ? 'selection-count' : null">{{ view.count }}</strong>
  <button type="button" :disabled="view.finishedDisabled" :title="view.finishedTitle" @click="view.on.finished">{{ phoneListToolbar ? "Merged or Closed" : "Select merged or closed" }}</button>
  <!-- The Mac app's menu bar hides the toolbar menu that holds the toggle, so the bar has its own way out. -->
  <button v-if="!phoneListToolbar" type="button" :disabled="view.busy" @click="view.on.toggle">Done</button>
  <div :class="phoneListToolbar ? null : 'mac-batch-actions'">
    <!-- A phone keeps Delete on the bar and lists the other actions in the Actions menu. -->
    <button v-if="phoneListToolbar" type="button" aria-haspopup="true" popovertarget="phone-batch-actions" :disabled="view.menuDisabled">Actions</button>
    <button v-for="button in barButtons" :key="button.kind" :data-action="button.kind" :title="button.title" :disabled="button.disabled" @click="run(button.kind, $event.currentTarget)">{{ button.label }}</button>
  </div>
  <div v-if="phoneListToolbar" id="phone-batch-actions" ref="menu" popover="auto" role="group" aria-label="Actions for selected sessions"
    @beforetoggle="place">
    <button v-for="button in menuButtons" :key="button.kind" :data-action="button.kind" :title="button.title" :disabled="button.disabled" @click="run(button.kind)">{{ button.label }}</button>
  </div>
</section>
<Teleport to="body">
  <dialog class="batch-delete-shell"></dialog>
</Teleport>
</template>

<script setup>
import { computed, useTemplateRef } from "vue";
import { phoneListToolbar } from "../platform.js";
import { store } from "../store.js";

// The Select toggle and Done button sit in the Mac menu and the phone's toolbar (Sidebar.vue); session-batch.js owns the state.
const view = store.batch;
const menu = useTemplateRef("menu");
const barButtons = computed(() => view.buttons.filter(button => !phoneListToolbar || button.kind === "Delete"));
const menuButtons = computed(() => view.buttons.filter(button => button.kind !== "Delete"));
function run(kind, button) {
  if (phoneListToolbar) menu.value.hidePopover();
  // WebKit does not focus a clicked button. Focus it so closing the review returns focus here.
  if (button && document.activeElement === document.body) button.focus({ preventScroll: true });
  return kind === "Copy" ? view.on.copy() : view.on.begin(kind);
}
const place = event => {
  if (event.newState !== "open") return;
  const trigger = document.querySelector('[popovertarget="phone-batch-actions"]');
  menu.value.style.setProperty("--phone-batch-menu-bottom", `${innerHeight - trigger.getBoundingClientRect().top + 8}px`);
};
</script>
