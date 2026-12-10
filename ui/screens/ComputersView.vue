<script setup>
import DrawerGrabber from "../components/DrawerGrabber.vue";
import { computed, nextTick, ref, shallowRef } from "vue";
import { phoneClient } from "../platform.js";
import { tagline } from "../brand.mjs";
import { demoMode, enterDemo, leaveDemo } from "../demo-core.js";

const { policy, service } = defineProps({
  policy: { type: Object, required: true },
  service: { type: Object, required: true },
});

const chooser = ref(null);
const renameDialog = ref(null);
const pairingDialog = ref(null);
const hostInput = ref(null);
const scanButton = ref(null);
const addButton = ref(null);
const nicknameInput = ref(null);
const pairingDismiss = ref(null);
const list = ref(null);
const computers = shallowRef([]);
const page = ref("combined");
const address = ref("");
const scanError = ref("");
const scanning = ref(false);
const busy = ref(false);
const forgetting = ref(false);
const nickname = ref("");
const rename = shallowRef(null);
const pairing = shallowRef(null);
const pairingName = ref("");
const target = computed(() => service.normalizeAddress(address.value));
const managing = computed(() => page.value === "manage");
const adding = computed(() => page.value === "add");
const canScan = computed(() => policy.scan && !managing.value);
// Nothing to connect to yet: the chooser is the first screen a new user reads.
const welcome = computed(() => page.value === "combined" && !computers.value.length);
let generation = 0;
let origin, finishPairing;

function update(rows) { computers.value = rows; }
function setBusy(value) { busy.value = value; }

function focus(control) { control?.focus({ preventScroll: true }); }
function focusRow(endpoint) {
  const rows = Array.from(list.value.querySelectorAll("button[data-host]"));
  focus(rows.find(row => row.dataset.host === endpoint) ??
    rows[0] ?? (managing.value ? addButton.value : hostInput.value));
}
function locked() {
  return busy.value || forgetting.value || renameDialog.value.open || pairingDialog.value.open;
}

async function open(mode, trigger = document.activeElement) {
  const dialog = chooser.value;
  if (locked()) return;
  if (!dialog.open) {
    origin = trigger;
    service.hidePane();
  }
  const request = ++generation;
  page.value = mode;
  address.value = "";
  hostInput.value.setCustomValidity("");
  scanError.value = "";
  if (mode === "combined" && !dialog.open) dialog.showModal();
  await nextTick();
  if (generation !== request || busy.value) return;
  dialog.scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  window.dispatchEvent(new Event("moomux-chooser-open"));
  if (adding.value) focus(canScan.value && !scanning.value ? scanButton.value : hostInput.value);
}

function close() { chooser.value.close(); }
function dismiss() {
  if (!locked()) close();
}
function onChooserClose() {
  if (chooser.value.open) return;
  generation++;
  if (renameDialog.value.open) renameDialog.value.close();
  if (service.resumePane()) return;
  const trigger = origin;
  if (trigger instanceof HTMLElement && trigger.isConnected && trigger.getClientRects().length) focus(trigger);
}

function isCurrent(endpoint, trigger, request) {
  return chooser.value.open && generation === request && !busy.value &&
    trigger.isConnected && computers.value.some(row => row.endpoint === endpoint);
}
function select(endpoint, event) {
  if (!locked() && isCurrent(endpoint, event.currentTarget, generation)) service.switch(endpoint);
}

async function saveAddress() {
  if (locked() || managing.value || !chooser.value.open) return;
  const endpoint = target.value;
  if (!endpoint) {
    hostInput.value.setCustomValidity("Enter a hostname or IP address, optionally with a port. Use [IPv6]:port for an IPv6 address with a port.");
    hostInput.value.reportValidity();
    return;
  }
  const request = generation;
  try {
    const connect = service.saveAddress(endpoint);
    address.value = "";
    if (connect && await service.switch(endpoint)) return;
    await nextTick();
    if (generation !== request || !chooser.value.open) return;
    if (adding.value) focus(hostInput.value);
    else focusRow(endpoint);
  } catch (error) {
    service.notice(String(error));
  }
}

function editName(row, event) {
  const trigger = event.currentTarget;
  if (locked() || !isCurrent(row.endpoint, trigger, generation)) return;
  rename.value = { endpoint: row.endpoint, placeholder: row.advertisedName, trigger, request: generation };
  nickname.value = row.nickname;
  // Keep keyboard focus in the original WebKit tap.
  renameDialog.value.showModal();
  focus(nicknameInput.value);
}
function saveName() {
  const edit = rename.value;
  if (!edit || !renameDialog.value.open || pairingDialog.value.open) return;
  try {
    if (isCurrent(edit.endpoint, edit.trigger, edit.request)) {
      service.rename(edit.endpoint, nickname.value.trim());
    }
  } catch (error) {
    service.notice(String(error));
  }
  renameDialog.value.close();
}
function onRenameClose() {
  if (renameDialog.value.open || !rename.value) return;
  const { trigger, endpoint, request } = rename.value;
  rename.value = null;
  if (!chooser.value.open || generation !== request || busy.value || pairingDialog.value.open) return;
  if (trigger.isConnected) focus(trigger);
  else focusRow(endpoint);
}

async function askForget(row, event) {
  const { endpoint, label } = row;
  const trigger = event.currentTarget;
  const request = generation;
  if (locked() || !isCurrent(endpoint, trigger, request)) return;
  forgetting.value = true;
  focus(trigger);
  try {
    const confirmed = await service.confirm(chooser.value, {
      title: `Forget ${label}?`,
      description: policy.scan ? "Scan its code again to add it back." : "Enter its address again to add it back.",
      confirmLabel: "Forget", destructive: true, trigger, presentation: "mobile",
    });
    if (confirmed && !pairingDialog.value.open && isCurrent(endpoint, trigger, request)) {
      await service.forget(endpoint);
    }
  } catch (error) {
    service.notice(String(error));
  } finally {
    forgetting.value = false;
    await nextTick();
    if (chooser.value.open && generation === request && !locked()) {
      if (trigger.isConnected) focus(trigger);
      else focusRow(endpoint);
    }
  }
}

async function scan(run = service.scan) {
  if (!canScan.value || scanning.value || locked() || !chooser.value.open) return;
  const request = generation;
  const current = () => chooser.value.open && generation === request && !locked();
  scanning.value = true;
  scanError.value = "";
  try {
    return await run(current, error => { if (current()) scanError.value = String(error); });
  } finally {
    scanning.value = false;
  }
}

async function offerPairing(offer, dismissed) {
  pairing.value = offer;
  pairingName.value = "";
  await nextTick();
  return new Promise(resolve => {
    finishPairing = answer => {
      finishPairing = undefined;
      dismissed(Boolean(answer));
      resolve(answer);
    };
    pairingDialog.value.showModal();
    focus(pairingDismiss.value);
  });
}
function dismissPairing(connect) {
  const answer = connect && pairing.value?.valid && !busy.value
    ? { name: pairingName.value.trim() || pairing.value.name } : null;
  pairingDialog.value.close();
  // Restoring the terminal's keyboard needs to happen inside the WebKit tap.
  finishPairing?.(answer);
}

defineExpose({ update, setBusy, open, close, scan, offerPairing, isOpen: () => chooser.value.open, hasAddress: () => Boolean(address.value) });
</script>

<template>
  <dialog id="chooser" ref="chooser" class="mac-compact-dialog" aria-labelledby="computers-title"
    :data-phone-page="page" :aria-busy="busy || undefined"
    @cancel="event => { if (locked()) event.preventDefault(); }" @close="onChooserClose">
    <DrawerGrabber />
    <div class="computers-content">
      <h2 id="computers-title">{{ welcome ? "Welcome to Moomux" : adding ? "Add computer" : "Computers" }}</h2>
      <p v-if="welcome" id="chooser-welcome">{{ tagline }}<br>To begin, connect to the computer that runs your agents.</p>
      <h3 class="phone-section-title saved-heading" :hidden="adding || !computers.length">Saved computers</h3>
      <div id="computers" ref="list" role="group" aria-label="Saved computers" :hidden="adding || !computers.length">
        <template v-for="row in computers" :key="row.endpoint">
          <div v-if="policy.edit && row.endpoint" class="saved-computer">
            <button type="button" :data-host="row.endpoint" :aria-label="row.label" :aria-current="row.active" :disabled="busy"
              @click="select(row.endpoint, $event)">{{ row.label }}</button>
            <button type="button" class="computer-action" :aria-label="`Rename ${row.label}`" :disabled="busy"
              @click="editName(row, $event)">Rename</button>
            <button type="button" class="computer-action" :aria-label="`Forget ${row.label}`" :disabled="busy"
              @click="askForget(row, $event)">Forget</button>
          </div>
          <button v-else type="button" :data-host="row.endpoint" :aria-label="row.label" :aria-current="row.active" :disabled="busy"
            @click="select(row.endpoint, $event)">{{ row.label }}</button>
        </template>
      </div>
      <div id="phone-computer-manage" :hidden="!managing">
        <button id="add-computer" ref="addButton" type="button" :disabled="busy" @click="open('add')">Add computer</button>
        <button id="close-computers" type="button" data-close :disabled="busy" @click="dismiss">Close</button>
      </div>
      <h3 id="add-computer-heading" class="phone-section-title" :hidden="page !== 'combined'">Add a computer</h3>
      <p id="pairing-help" :hidden="!canScan">On that computer, open Moomux and choose <b>Settings &gt; General &gt; Pair phone…</b>,
        or run <code>moomux pair</code> in a terminal. Then scan the code it shows.</p>
      <div id="qr-scan" :hidden="!canScan">
        <button id="scan-qr" ref="scanButton" type="button" aria-describedby="pairing-help" :disabled="busy || scanning" @click="scan()">Scan QR code</button>
        <p id="scan-error" class="error" role="alert">{{ scanError }}</p>
      </div>
      <form id="connection" :hidden="managing" @submit.prevent="saveAddress">
        <label>Tailnet hostname<input id="host" ref="hostInput" v-model="address" placeholder="e.g. studio.tailnet.ts.net"
          aria-describedby="host-help" required autocapitalize="none" autocomplete="off" spellcheck="false"
          :disabled="busy" @input="hostInput.setCustomValidity('')"></label>
        <small id="host-help">Optionally include a port, e.g. studio:45877 or [::1]:45877.</small>
        <div class="buttons">
          <button id="cancel" type="button" data-close :disabled="busy" @click="dismiss">{{ adding ? "Cancel" : "Close" }}</button>
          <button id="save-computer" :disabled="busy || (phoneClient && !target)">Save computer</button>
        </div>
      </form>
      <a id="tailscale-link" href="https://tailscale.com/download" :hidden="!policy.link"
        @click.prevent="service.openTailscale">New to Tailscale?</a>
      <button :id="demoMode ? 'leave-demo' : 'try-demo'" type="button" :hidden="adding" :disabled="busy"
        @click="demoMode ? leaveDemo() : enterDemo()">{{ demoMode ? "Leave the demo" : "Try the demo" }}</button>
    </div>
  </dialog>

  <dialog id="computer-action" ref="renameDialog" class="mac-compact-dialog" aria-labelledby="computer-action-title" @close="onRenameClose">
    <form @submit.prevent="saveName">
      <h2 id="computer-action-title">Rename</h2>
      <label>Nickname<input id="computer-nickname" ref="nicknameInput" v-model="nickname"
        :placeholder="rename?.placeholder" autocomplete="off"></label>
      <div class="buttons">
        <button id="computer-action-cancel" type="button" @click="renameDialog.close()">Cancel</button>
        <button id="computer-action-save" :disabled="busy">Save</button>
      </div>
    </form>
  </dialog>

  <dialog id="pairing" ref="pairingDialog" class="mac-compact-dialog" aria-labelledby="pairing-title"
    aria-describedby="pairing-address" @cancel.prevent="dismissPairing(false)" @close="event => {
      if (!event.target.open) finishPairing?.(null);
    }">
    <h2 id="pairing-title">{{ pairing?.title }}</h2>
    <p id="pairing-address">{{ pairing?.address }}</p>
    <label v-if="policy.edit && pairing?.valid" id="pairing-name-label">Name
      <input id="pairing-name" v-model="pairingName" :placeholder="pairing.name" autocomplete="off" maxlength="64">
    </label>
    <div class="buttons">
      <button id="pairing-dismiss" ref="pairingDismiss" autofocus @click="dismissPairing(false)">{{ pairing?.valid ? "Cancel" : "OK" }}</button>
      <button id="pairing-connect" :hidden="!pairing?.valid" :disabled="busy" @click="dismissPairing(true)">Connect</button>
    </div>
  </dialog>
</template>
