<script>
import { shallowRef } from "vue";

// installSessionEdit hands over app.js's callbacks; the mounted sheet fills in `api`.
export const options = shallowRef(null);
export const api = {};
</script>

<script setup>
import { computed, nextTick, ref, shallowRef } from "vue";

const gone = "This session is no longer available on this computer.";
const sheet = ref(null), nameInput = ref(null), ticketInput = ref(null);
const mac = computed(() => !!options.value?.mac);
const tick = ref(0); // update() bumps it: lookup also reads state that is not reactive
const draft = shallowRef(null);
const tags = ref(false), busy = ref(false), loading = ref(false), error = ref("");
const name = ref(""), agent = ref("claude"), dangerous = ref(false), ticket = ref(""), pr = ref("");
const agents = ref([]), title = ref(""), center = ref(null), keyboard = ref(false);

const editingAgent = computed(() => !tags.value);
// Re-checked on every update: a short Watch drop must not strand the sheet.
const unavailable = computed(() => { tick.value; return !!draft.value && !options.value.lookup(draft.value.id); });
const shownError = computed(() => unavailable.value ? gone : error.value);
const saveDisabled = computed(() => unavailable.value || busy.value || loading.value || (!tags.value && !name.value.trim()));
const agentDisabled = computed(() => busy.value || loading.value);

function update() { tick.value++; }

function positionPhoneAlert() {
  const viewport = window.visualViewport;
  if (mac.value || !viewport || !sheet.value.open) return;
  center.value = `${viewport.offsetTop + viewport.height / 2}px`;
  // A software keyboard excludes WebKit's accessory bar from the visible
  // viewport. Pinch zoom also shrinks the viewport, without a keyboard.
  keyboard.value = window.innerHeight - viewport.height * viewport.scale > 100;
}

async function open(id, wantTags = false) {
  const { lookup, call, hideSurface } = options.value;
  const s = lookup(id);
  if (!s || (draft.value && sheet.value.open)) return;
  const withAgent = !wantTags;
  const current = draft.value = { id, tags: wantTags, name: s.name, agent: s.agent || "claude",
    dangerous: !!s.dangerous, ticket: s.ticket || "", pr: s.pr || "" };
  tags.value = wantTags;
  busy.value = false;
  loading.value = withAgent;
  name.value = current.name;
  ticket.value = current.ticket;
  pr.value = current.pr;
  agents.value = [current.agent];
  agent.value = current.agent;
  dangerous.value = current.dangerous;
  title.value = mac.value ? `${wantTags ? "Tags for" : "Edit"} “${s.name}”` : wantTags ? "Tags" : "Edit session";
  error.value = "";
  hideSurface(true);
  sheet.value.showModal();
  await nextTick();
  const first = wantTags ? ticketInput.value : nameInput.value;
  if (mac.value) {
    first.focus();
    first.select();
  } else {
    first.focus();
    first.setSelectionRange(first.value.length, first.value.length);
    window.visualViewport?.addEventListener("resize", positionPhoneAlert);
    window.visualViewport?.addEventListener("scroll", positionPhoneAlert);
    positionPhoneAlert();
  }
  if (withAgent) {
    let names = [];
    try { names = (await call("AgentOptions")).agents.map(a => a.name).filter(Boolean); } catch {}
    if (draft.value !== current) return;
    // Retain a stored agent even if the catalogue is unavailable on an older core.
    agents.value = Array.from(new Set([...(names.length ? names : ["claude"]), current.agent]));
    agent.value = current.agent;
    loading.value = false;
  }
}

function onClose() {
  // A close event that lands after the sheet reopened belongs to the previous edit.
  if (sheet.value.open) return;
  window.visualViewport?.removeEventListener("resize", positionPhoneAlert);
  window.visualViewport?.removeEventListener("scroll", positionPhoneAlert);
  draft.value = null;
  if (!document.querySelector("dialog[open]")) options.value.hideSurface(false);
}

async function submit() {
  update();
  const current = draft.value;
  if (!current || saveDisabled.value) return;
  const { lookup, call } = options.value;
  const send = (method, args) => {
    if (!lookup(current.id)) throw Error(gone);
    return call(method, { id: current.id, ...args });
  };
  busy.value = true;
  error.value = "";
  try {
    if (current.tags) {
      const t = ticket.value.trim(), p = pr.value.trim();
      if (t !== current.ticket || p !== current.pr) await send("SetSessionTags", { ticket: t, pr: p });
    } else {
      const n = name.value.trim();
      if (n !== current.name) {
        await send("RenameSession", { name: n });
        current.name = n; // A refused agent change must not replay a successful rename.
      }
      const a = agent.value, flag = a !== "opencode" && dangerous.value;
      if (a !== current.agent || flag !== current.dangerous) {
        await send("SetSessionAgent", { agent: a, dangerous: flag });
      }
    }
    sheet.value.close();
  } catch (e) { error.value = String(e); }
  finally { busy.value = false; update(); }
}

Object.assign(api, { open, update });
</script>

<template>
<dialog id="edit-session-sheet" ref="sheet" class="mac-compact-dialog" aria-labelledby="edit-session-title"
  :data-tags="tags ? '' : null" :data-keyboard="keyboard ? '' : null"
  :style="center && { '--edit-center': center }"
  @cancel="busy && $event.preventDefault()" @close="onClose">
  <form id="apple-session-fields" @submit.prevent="submit">
    <h2 id="edit-session-title">{{ title }}</h2>
    <div id="edit-identity" :hidden="tags"><label><span>Name</span><input ref="nameInput" name="name" v-model="name" placeholder="Name" autocapitalize="none" :disabled="busy"></label>
      <div id="edit-agent-fields" :hidden="!editingAgent"><div class="edit-agent-row"><label for="session-agent">Agent</label>
        <select id="session-agent" name="agent" v-model="agent" :disabled="agentDisabled" @change="$event.target.value === 'opencode' && (dangerous = false)"><option v-for="a in agents" :key="a" :value="a">{{ a }}</option></select></div>
        <label><input type="checkbox" switch name="dangerous" v-model="dangerous" :disabled="agentDisabled || agent === 'opencode'"> Skip permission prompts</label>
      </div>
    </div>
    <p id="edit-session-help" :hidden="!editingAgent">Renaming also renames the tmux session. A new agent takes effect the next time this session is opened — the one already running keeps what it was launched with.</p>
    <div id="edit-tag-fields" :hidden="!tags"><label><span>{{ mac ? "Ticket" : "Ticket URL" }}</span><input ref="ticketInput" name="ticket" v-model="ticket" :placeholder="mac ? undefined : 'Ticket URL'" autocapitalize="none" :disabled="busy"></label>
      <label><span>{{ mac ? "PR" : "PR URL" }}</span><input name="pr" v-model="pr" :placeholder="mac ? undefined : 'PR URL'" autocapitalize="none" :disabled="busy"></label></div>
    <p class="error" role="alert">{{ shownError }}</p>
    <button type="button" id="cancel-session-edit" :disabled="busy" @click="sheet.close()">Cancel</button><button id="save-session-edit" :disabled="saveDisabled">Save</button>
  </form>
</dialog>
</template>
