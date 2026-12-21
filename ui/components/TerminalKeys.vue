<template>
  <output v-if="ui.attach" role="status" :hidden="!ui.filesNote">{{ ui.filesNote }}</output>
  <output v-if="ui.modifiers" class="keybar-feedback" :hidden="!ui.pasteNote">{{ ui.pasteNote }}</output>
  <div ref="bar" class="terminal-keybar" role="group" aria-label="Terminal keys">
    <template v-if="ui.modifiers">
      <div class="keybar-modifiers">
        <button v-for="key in row" :key="key.name" :data-key="key.name" v-bind="key.attrs">
          <svg v-if="key.path" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"
            stroke-linecap="round" stroke-linejoin="round"><path :d="key.path"/></svg>
          <template v-else>{{ key.text }}</template>
        </button>
      </div>
      <button data-key="Keyboard" title="Tap to hide or show the keyboard. Double-tap or press Shift+Enter to send Return."
        aria-keyshortcuts="Shift+Enter" :aria-label="ui.keyboardHidden ? 'Show Keyboard' : 'Hide Keyboard'">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"
          stroke-linecap="round" stroke-linejoin="round"><path :d="keybarPath('Keyboard', ui.keyboardHidden)"/></svg>
      </button>
    </template>
    <template v-else>
      <button v-for="[key, label, text] in keys" :key="key" :data-key="key" :aria-label="`Send ${label}`">{{ text }}</button>
      <button v-if="ui.snippets" data-key="Snippets" aria-label="Snippets" :aria-expanded="String(ui.menu.open)">ϟ</button>
    </template>
  </div>
  <Teleport v-if="ui.snippets" :to="host">
    <div ref="menu" class="snippet-menu" role="group" aria-label="Snippets" :hidden="!ui.menu.open" :style="{ '--snippet-anchor': ui.menu.anchor }" @mousedown.prevent>
      <button v-for="(item, i) in ui.menu.items" :key="i" type="button" @click="item.run">{{ item.label }}</button>
    </div>
  </Teleport>
  <Teleport v-if="ui.modifiers" :to="host">
    <ArrowPad ref="pad" :host="host" :press="press" :repeat="repeat" :stop="stop" />
  </Teleport>
</template>

<script setup>
import { computed, useTemplateRef } from "vue";
import { keybarPath } from "../keybar-icons.js";
import ArrowPad from "./ArrowPad.vue";

// installKeybar (keybar.js) mounts one bar per terminal and wires the key handling onto it. `ui` is its view state:
// the layout, the modifiers' states, the open Arrow Pad and snippet menu, and the paste and attach notes.
const props = defineProps({ ui: Object, host: Object, press: Function, repeat: Function, stop: Function });
const keys = [["Escape", "Escape", "Esc"], ["Tab", "Tab", "Tab"], ["ArrowLeft", "Arrow Left", "←"], ["ArrowDown", "Arrow Down", "↓"],
  ["ArrowUp", "Arrow Up", "↑"], ["ArrowRight", "Arrow Right", "→"], ["Backspace", "Backspace", "⌫"]];
const labels = { ArrowPad: "Arrow Pad", Snippets: "Snippets", Paste: "Paste", Attach: "Attach" };
const bar = useTemplateRef("bar"), menu = useTemplateRef("menu"), pad = useTemplateRef("pad");

const row = computed(() => ["Ctrl", "Escape", "Tab", "Shift", "ArrowPad", "Snippets", "Paste", "Attach", "Alt"]
  .filter(name => name !== "Snippets" || props.ui.snippets).map(name => {
    if (name === "Ctrl" || name === "Alt" || name === "Shift") {
      const state = props.ui.mods[name];
      return { name, text: name, path: name === "Shift" ? keybarPath(name) : null, attrs: {
        "aria-label": name, "aria-pressed": String(!!state && state !== "inactive"), "data-state": state,
        title: name === "Shift" ? "Shift for arrow keys. Double-tap to lock." : state && `${name}: ${state}`,
      } };
    }
    if (name === "Escape" || name === "Tab") return { name, text: name === "Escape" ? "Esc" : name, attrs: { "aria-label": `Send ${name}` } };
    const open = name === "ArrowPad" ? props.ui.padOpen : name === "Snippets" ? props.ui.menu.open : null;
    return { name, path: keybarPath(name), attrs: { "aria-label": labels[name], "aria-expanded": open === null ? null : String(open) } };
  }));

defineExpose({ bar, menu, pad });
</script>
