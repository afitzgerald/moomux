<template>
  <section class="setup-panel" aria-label="Set up the core">
    <p v-if="first" class="setup-tagline">{{ tagline }}</p>
    <p>Moomux shows the sessions that its core runs, and the core isn't running {{ localCorePlace }}.</p>
    <template v-if="commands">
      <p>Install and start it in a terminal:</p>
      <pre id="setup-commands">{{ commands }}</pre>
      <p>Moomux connects by itself when the core starts.</p>
    </template>
    <div class="setup-actions">
      <button v-if="commands" id="setup-copy" type="button" @click="copy">{{ copied ? "Copied" : "Copy commands" }}</button>
      <a id="setup-guide" :href="guide" @click.prevent="store.openWeb(guide)">Setup guide</a>
      <button id="setup-demo" type="button" @click="enterDemo">Try the demo</button>
    </div>
    <p id="setup-detail">{{ store.coreMissing }}</p>
  </section>
</template>

<script setup>
import { ref } from "vue";
import { helpUrl, tagline } from "../brand.mjs";
import { copyText } from "../clipboard.js";
import { enterDemo } from "../demo-core.js";
import { localCorePlace } from "../platform.js";
import { store } from "../store.js";

defineProps({ first: Boolean });

// Homebrew installs the core the same way on a Mac and on Ubuntu. Windows has more steps
// (WSL and a bridge), so it gets the guide alone.
const commands = window.moomuxLocalSocket ? [
  "brew install afitzgerald/agent-usage/agent-usage erickgnclvs/moomux/moomux",
  "brew services start moomux",
  "brew services start agent-usage",
].join("\n") : "";
const guide = commands ? helpUrl : `${helpUrl}#windows`;
const copied = ref(false);
function copy() {
  copyText(commands).then(() => { copied.value = true; }, () => {});
}
</script>
