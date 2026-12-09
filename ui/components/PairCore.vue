<script setup>
import { computed, ref, watch } from "vue";
import qrcode from "qrcode-generator";
import { parsePairingLink } from "../pairing.js";
import { store } from "../store.js";
import { call } from "../mac-core-settings.js";
import { settingsHooks as hooks } from "../mac-settings.js";
import { desktop, macDesktop } from "../platform.js";

// The Core rows and Pair phone. `open` is the sheet; `connected` the Watch stream.
const props = defineProps({ open: Boolean, connected: Boolean });
const host = store.host;
const local = !!window.moomuxLocalSocket && !host;
const endpoint = host && URL.parse(`moomux://${host}`);
const hostName = local ? macDesktop ? "this Mac" : "this computer" : endpoint?.hostname || host;
const port = endpoint?.port || "45876";
const help = local
  ? "Pairing can turn on this core’s Tailscale listener for devices signed in with your account."
  : "To pair a phone, select the local Unix socket on the Mac running the core.";

const disabled = ref(!local);
const progress = ref("");
const result = ref(null);
const endpointText = ref("");
let generation = 0, pending = false;

function clear() {
  result.value = null;
  progress.value = "";
}
const state = computed(() => props.open ? props.connected ? "connected" : "not connected" : "closed");
if (desktop) {
  watch(state, current => {
    generation++;
    clear();
    disabled.value = !local || pending;
    endpointText.value = `${local ? "Local Unix socket" : `TCP: ${host}`} · ${current}`;
  }, { immediate: true, flush: "sync" });
}

async function pair() {
  if (!local || pending || !props.open) return;
  const request = generation;
  clear();
  pending = disabled.value = true;
  progress.value = "Requesting a pairing link…";
  try {
    const { pairing } = (await call("Pair")) || {};
    if (generation !== request) return;
    if (!pairing || typeof pairing.owner !== "string" || !pairing.owner.trim() ||
        typeof pairing.name !== "string") throw Error("The core returned an incomplete pairing result.");
    parsePairingLink(pairing.link);
    const code = qrcode(0, "M");
    const bytes = new TextEncoder().encode(pairing.link);
    if (bytes.length > 2331) throw Error("The pairing link is too long for a QR code.");
    code.addData(String.fromCharCode(...bytes), "Byte");
    code.make();
    result.value = { qr: code.createDataURL(4), link: pairing.link,
      owner: `Scan with Moomux on your phone. Sign in to Tailscale as ${pairing.owner}.` +
        (pairing.turned_on === true ? " The core’s tailnet listener is now on." : "") };
    progress.value = "";
  } catch (error) {
    if (generation !== request) return;
    const reason = error?.message || String(error);
    progress.value = /^unknown method/i.test(reason)
      ? "This moomux core is too old to pair — upgrade it." : `Could not pair: ${reason}`;
  } finally {
    pending = false;
    disabled.value = !local;
    if (generation !== request) clear();
  }
}
</script>

<template>
<div class="settings-section"><h3>Core</h3>
<fieldset aria-label="Core">
  <div class="settings-row"><span>Host</span><span class="settings-value" id="core-host-name">{{ hostName }}</span></div>
  <div class="settings-row"><span>Port</span><span class="settings-value" id="core-port-number">{{ port }}</span></div>
  <div class="settings-row core-connection-row"><span>Connected to</span><span class="settings-value" id="core-endpoint">{{ endpointText }}</span></div>
  <div class="settings-row settings-row-actions">
  <button id="change-core" type="button" @click="$event.target.form.requestSubmit(); hooks.chooseComputer()">Change core…</button>
  <!-- Pairing asks the local core for a link, which Ubuntu has too. -->
  <button id="pair-phone" type="button" :hidden="!macDesktop && !local" :disabled="disabled" @click="pair">Pair phone…</button>
  </div>
  <p id="pair-progress" role="status" :hidden="!progress">{{ progress }}</p>
  <section id="mac-pair-result" :hidden="!result">
    <img id="mac-pair-qr" alt="Pairing QR code" :src="result?.qr">
    <p id="mac-pair-link">{{ result?.link }}</p>
    <p id="mac-pair-owner">{{ result?.owner }}</p>
  </section>
</fieldset>
<p class="settings-caption" id="pair-help" :hidden="!macDesktop && !local">{{ help }}</p></div>
</template>
