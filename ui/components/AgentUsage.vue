<template>
  <!-- On the Mac the toolbar teleports the whole summary into a header; the phone's list code moves it itself. -->
  <Teleport :to="usageHeader" :disabled="!desktop" defer>
    <details id="agent-usage" ref="root" :hidden="!agents.length" @toggle="onToggle">
      <summary aria-label="Agent usage" ref="summary" :aria-description="description" :aria-haspopup="mac ? null : 'dialog'"
        @click="onSummary">
        <span id="usage-line">
          <template v-for="a in pills" :key="a.agent">
            <span v-if="mac" class="mac-quota-agent" :title="a.agent" :data-rank="rank(a)">
              <span :class="`agent-brand brand-${a.agent.toLowerCase()}`" aria-hidden="true"></span>
              <span v-if="a.signedOut || !a.inline.length">{{ a.signedOut ? "Signed out" : "Tokens" }}</span>
              <template v-if="!a.signedOut">
                <span v-for="w in a.inline" :key="w.label" class="quota-window"
                  :class="w.awaitingUpdate ? 'quota-awaiting-update' : [`quota-${a.old ? 'old' : w.level}`, { 'quota-maxed': w.maxed }]"
                  :style="w.awaitingUpdate ? null : { '--quota': `${Math.max(0, Math.min(100, w.percent))}%` }">
                  <span class="quota-label">{{ w.short }}</span> <span class="quota-value">{{ w.awaitingUpdate ? awaitingUpdateText : w.maxed ? maxedMark : `${w.percent}%` }}</span>
                </span>
              </template>
              <small v-if="a.old && !a.signedOut">Last known</small>
            </span>
            <span v-else class="quota-agent">
              <span :class="`agent-brand brand-${a.agent.toLowerCase()}`" aria-hidden="true"></span>
              <span v-if="a.signedOut" title="Signed out">⚠</span>
              <template v-else-if="headline(a)">
                <span :class="[`quota-${a.old ? 'old' : headline(a).level}`, { 'quota-maxed': headline(a).maxed }]">{{ headline(a).maxed ? `${headline(a).short} ${maxedMark}` : `${headline(a).kind === "session" ? "5h " : ""}${headline(a).percent}%` }}</span>
                <small v-if="a.old" title="Last known">◷</small>
                <small v-else-if="a.inline.some(w => !w.headline)" class="quota-warn">!</small>
              </template>
              <span v-else-if="!a.resetSummary && !awaitingHeadlines(a)" :title="a.tokens ? 'Tokens' : 'Last known'">{{ a.tokens ? "#" : "!" }}</span>
              <span v-if="!a.signedOut && awaitingHeadlines(a)" class="quota-awaiting-update">{{ headline(a) ? "· " : "" }}{{ awaitingHeadlines(a) }} {{ awaitingUpdateText }}</span>
              <small v-if="a.resetSummary" :class="headline(a) ? 'wide-reset' : ''">{{ a.resetSummary }}</small>
            </span>
          </template>
        </span>
      </summary>
      <div v-if="mac" id="usage-detail" ref="detail" popover="auto" @toggle="onDetailToggle">
        <p v-if="hasPace" class="quota-pace-key">The tick marks even usage through the window.</p>
        <template v-for="a in agents" :key="a.agent">
          <h3>{{ a.agent }}</h3>
          <div v-for="w in a.rows" :key="w.label" class="quota-block">
            <QuotaUsageRow :window="w" />
            <small v-if="w.reset">{{ resetText(w) }}</small>
          </div>
          <p v-for="line in a.resetLines" :key="line">{{ line }}</p>
          <p v-if="a.tokenSummary">{{ a.tokenSummary }}</p>
          <p v-if="a.problem">{{ a.problem }}</p>
        </template>
      </div>
    </details>
  </Teleport>
  <!-- The phone's sheets sit beside the sidebar, as they did before. -->
  <Teleport v-if="!mac" to="main" defer>
    <dialog id="phone-usage-sheet" ref="sheet" aria-label="Usage" @close="expanded.clear()">
      <DrawerGrabber />
      <header class="chrome-scroll-edge"><h2>Usage</h2><form method="dialog"><button data-close>Done</button></form></header>
      <div id="usage-detail">
        <p v-if="hasPace" class="quota-pace-key">The tick marks even usage through the window.</p>
        <section v-for="a in agents" :key="a.agent">
          <h3>
            <button v-if="a.tokens" type="button" :aria-expanded="String(expanded.has(a.agent))" @click="toggleTokens(a.agent)"><span :class="`agent-brand brand-${a.agent.toLowerCase()}`" aria-hidden="true"></span>{{ a.agent }}</button>
            <template v-else><span :class="`agent-brand brand-${a.agent.toLowerCase()}`" aria-hidden="true"></span>{{ a.agent }}</template>
          </h3>
          <div v-for="w in blocks(a)" :key="w.label" class="quota-block">
            <QuotaUsageRow :window="w" />
            <template v-if="w.kind === 'weekly_all'">
              <div v-for="m in a.rows.filter(row => row.kind === 'weekly_scoped')" :key="m.label" class="quota-scoped">
                <QuotaUsageRow :window="m" />
                <small v-if="m.reset !== w.reset && m.reset">{{ resetText(m) }}</small>
              </div>
            </template>
            <small v-if="w.reset">{{ resetText(w) }}</small>
          </div>
          <p v-for="line in a.resetLines" :key="line">{{ line }}</p>
          <p v-if="a.problem">{{ a.problem }}</p>
          <div v-if="a.tokens" :hidden="!expanded.has(a.agent)">
            <p>Local tokens ({{ a.tokens.window_days }} days)</p>
            <div v-for="[key, label] in tokenKinds" :key="key" class="quota-row"><span>{{ label }}</span><span>{{ a.tokens[key].toLocaleString() }}</span></div>
          </div>
        </section>
      </div>
      <label id="phone-quota-pref"><input type="checkbox" switch id="phone-free-quota" :checked="store.freeQuota" @change="setFreeQuota($event.target.checked)"> Show free quota</label>
      <button id="open-usage-settings" type="button" @click="store.usageSettingsOpen = true">Usage Settings</button>
      <button id="usage-agent-settings" type="button" hidden>Manage Agents &amp; Models</button>
    </dialog>
    <dialog id="phone-usage-settings" ref="settings" aria-label="Usage Settings" @close="store.usageSettingsOpen = false">
      <DrawerGrabber />
      <header class="chrome-scroll-edge"><h2>Usage Settings</h2><form method="dialog"><button data-close>Done</button></form></header>
      <h3>Display on This Device</h3>
      <label><input id="settings-free-quota" type="checkbox" switch :checked="store.freeQuota" @change="setFreeQuota($event.target.checked)"> Show Free Quota</label>
      <label>Quota warnings
        <select :value="store.quotaWarning" @change="setQuotaWarning($event.target.value)">
          <option v-for="[value, label] in quotaWarningOptions" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <h3 id="phone-usage-host">Claude Usage on {{ computer }}</h3>
      <p id="phone-usage-advice">{{ online ? usageAdvice.status : `Connect to ${computer} to check usage setup.` }}</p><code id="phone-usage-command">{{ online ? usageAdvice.command : "" }}</code>
    </dialog>
  </Teleport>
</template>

<script setup>
import DrawerGrabber from "./DrawerGrabber.vue";
import QuotaUsageRow from "./QuotaUsageRow.vue";
import { computed, nextTick, onMounted, onUnmounted, reactive, useTemplateRef, watch, watchEffect } from "vue";
import { desktop } from "../platform.js";
import { store } from "../store.js";
import { agents, awaitingUpdateText, maxedMark, now, quotaWarningOptions, setFreeQuota, setQuotaWarning, usageAdvice } from "../usage.js";
import { anchorPopover, layout } from "../mac-toolbar.js";

const mac = desktop;
// An agent with token counts and no limit to show gets no pill; the detail still lists its counts.
// When that is all there is, its pill stays as the way in.
const pills = computed(() => {
  const limited = agents.value.filter(a => a.signedOut || a.inline.length || !a.tokens || !mac && a.resetSummary);
  return limited.length ? limited : agents.value;
});
// The toolbar hides the pill with the least used quota first (rank 0 is the most used).
const used = a => Math.max(0, ...a.rows.filter(w => !w.awaitingUpdate).map(w => store.freeQuota ? 100 - w.percent : w.percent));
const rank = a => agents.value.filter(b => used(b) > used(a) || used(b) === used(a) && agents.value.indexOf(b) < agents.value.indexOf(a)).length;
const root = useTemplateRef("root");
const summary = useTemplateRef("summary");
const detail = useTemplateRef("detail");
const sheet = useTemplateRef("sheet");
const settings = useTemplateRef("settings");
const expanded = reactive(new Set());
const tokenKinds = [["input", "Input"], ["output", "Output"], ["cache_read", "Cache read"], ["cache_write", "Cache write"]];
// The Mac shows usage in whichever toolbar is over the workspace; the phone's own list code places it.
// Hide pills only while the toolbar is short of room: least used first, then the whole summary.
// Short of room means the header overflows, or the session pill or its quip is cut off.
function fit() {
  const el = root.value, header = el?.parentElement;
  if (!mac || !header) return;
  const pills = [...el.querySelectorAll(".mac-quota-agent")].sort((a, b) => b.dataset.rank - a.dataset.rank);
  const cut = node => node && node.getClientRects().length && node.scrollWidth > node.clientWidth + 1;
  // The session pill's own width cap also ellipsises a long name; that is not a shortage of room.
  const capped = () => { const pill = header.querySelector(".mac-session-pill"); return pill && pill.getBoundingClientRect().width >= parseFloat(getComputedStyle(pill).maxWidth) - 1; };
  const tight = () => header.scrollWidth > header.clientWidth + 1 || [...header.querySelectorAll("#selected-quip, #agent-usage summary")].some(cut) ||
    cut(header.querySelector(".mac-session-pill-name")) && !capped();
  for (const pill of pills) pill.removeAttribute("data-fit-hidden");
  el.removeAttribute("data-fit-hidden");
  for (const pill of pills) {
    if (!tight()) return;
    pill.setAttribute("data-fit-hidden", "");
  }
  if (tight()) el.setAttribute("data-fit-hidden", "");
}
let resize;
onMounted(() => { if (mac) { resize = new ResizeObserver(() => fit()); watchEffect(() => { usageHeader.value; nextTick(() => { resize.disconnect(); const h = root.value?.parentElement; if (h) resize.observe(h); }); }); } });
onUnmounted(() => resize?.disconnect());
watch([agents, () => store.selectedRow, () => store.freeQuota], () => nextTick(fit), { flush: "post" });
const usageHeader = computed(() => layout.wide || layout.selected ? "#detail > header" : "main > aside > header");
const computer = computed(() => store.computerName?.(store.activeComputer) || "the connected computer");
const online = computed(() => store.online && !store.switching);
const hasPace = computed(() => agents.value.some(a => a.rows.some(w => w.pace)));
const description = computed(() => agents.value.map(a =>
  `${a.agent} (${store.freeQuota ? "free" : "used"}): ${[a.description, mac && a.tokenSummary].filter(Boolean).join("; ")}`).join(". "));

function headline(a) {
  const current = a.inline.filter(w => w.headline && !w.awaitingUpdate);
  const session = current.find(w => w.kind === "session");
  return session && session.level !== "ok" ? session :
    current.find(w => w.kind === "weekly_all") ?? session ?? current[0];
}
const awaitingHeadlines = a => a.inline.filter(w => w.headline && w.awaitingUpdate).map(w => w.short || "Quota").join(", ");
// Scoped weekly rows nest under the weekly row.
const blocks = a => a.rows.filter(w => !(w.kind === "weekly_scoped" && a.rows.some(row => row.kind === "weekly_all")));
const resetText = w => w.reset.replace(/^r/, "R");
function toggleTokens(agent) {
  if (expanded.has(agent)) expanded.delete(agent); else expanded.add(agent);
}

// Update at minute boundaries and at resets that fall between them.
watchEffect(onCleanup => {
  if (!agents.value.length) return;
  const at = Date.now();
  const resets = agents.value.flatMap(a => a.rows.filter(w => w.reset).map(w => w.resetAt - at));
  const delay = Math.min(60000 - at % 60000, ...resets);
  const timer = setTimeout(() => { now.value = Date.now(); }, Math.max(0, delay));
  onCleanup(() => clearTimeout(timer));
});
watch(() => agents.value.length, count => {
  if (count) return;
  root.value.open = false;
  if (sheet.value?.open) sheet.value.close();
});
watch(usageHeader, () => { if (mac) root.value.open = false; });

// The Mac's detail is a popover tied to the summary's open state.
function onToggle() {
  const popover = detail.value;
  if (!popover) return;
  if (root.value.open && !root.value.hidden) popover.showPopover();
  else if (popover.matches(":popover-open")) popover.hidePopover();
}
function onDetailToggle() {
  if (!detail.value.matches(":popover-open")) root.value.open = false;
}
function onSummary(event) {
  if (mac) return;
  event.preventDefault();
  sheet.value.showModal();
}
let stopAnchor;
watch(detail, popover => {
  stopAnchor?.();
  stopAnchor = popover && anchorPopover(popover, summary.value, 6);
}, { flush: "post" });
onUnmounted(() => stopAnchor?.());

watch(() => store.usageSettingsOpen, open => {
  const dialog = settings.value;
  if (!dialog) return;
  if (open && !dialog.open) dialog.showModal();
  else if (!open && dialog.open) dialog.close();
}, { flush: "sync" });
</script>
