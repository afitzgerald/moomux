<template>
  <section id="detail">
    <header :data-tauri-drag-region="macDesktop ? '' : null"><button id="back" aria-label="‹ Sessions" title="Back to sessions"><span class="header-label">‹ Sessions</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="m15 4-8 8 8 8"/></svg></button><strong id="title" :data-state-label="desktop && session ? detail.stateLabel : null">{{ title }}</strong>
      <span id="selected-quip" :hidden="!detail.quip || !!store.chat" :title="detail.quip"><span>{{ detail.quip }}</span></span>
      <button id="detail-computer" aria-label="Choose computer" title="Choose computer">
        <svg aria-hidden="true" width="18" height="16" viewBox="0 0 18 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="16" height="10" rx="2"/><path d="M9 11v3m-4 0h8"/></svg>
      </button>
      <Teleport v-if="desktop" :to="layout.wide ? '.mac-toolbar-actions' : '#detail > header'" defer>
        <div class="mac-toolbar-terminal-actions" role="group" :aria-label="store.chat ? 'Chat actions' : 'Terminal actions'"></div>
      </Teleport>
      <Teleport to=".mac-toolbar-terminal-actions" :disabled="!desktop" defer>
        <button id="chat-find-open" type="button" title="Find in chat" aria-label="Find in chat" :hidden="!store.chat?.find.value"
          :aria-keyshortcuts="desktop ? macDesktop ? 'Meta+F' : 'Control+F' : null" @click="store.chat.find.value()">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>
          </svg>
        </button>
      </Teleport>
      <button id="pane-changes" type="button" aria-label="View Changes" title="View Changes" :disabled="phoneClient && (!detail.phoneGit.changes || detail.phoneGit.busy)" hidden><span class="header-label">+/−</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 5v6m-3-3h6m-2 13L18 3m-2 15h6"/></svg></button>
      <button v-if="!desktop" id="manage" aria-label="Actions…" title="Actions…" :hidden="!store.online || !session"><span class="header-label">Actions…</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12h.1m3.9 0h.1m3.9 0h.1"/></svg></button>
      <button v-if="!desktop" id="view-toggle" type="button" aria-label="Chat" title="Chat" hidden><span class="header-label">Chat</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z"/></svg></button>
      <Teleport v-if="desktop" to=".mac-toolbar-terminal-actions" defer>
        <button id="desktop-changes-open" type="button" title="Changes" hidden>Changes</button>
      </Teleport>
      <Teleport to=".mac-toolbar-terminal-actions" :disabled="!desktop" defer>
        <button id="detach" aria-label="Detach from tmux" aria-description="The tmux session keeps running." title="Detach from tmux — keep the session running" hidden><span class="header-label">Detach</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="M11 4H5v16h6m-1-8h11m-5-5 5 5-5 5"/></svg></button>
      </Teleport>
      <Teleport to=".mac-toolbar-terminal-actions" :disabled="!desktop" defer>
        <button id="terminal-info" type="button" title="Session details (⌘I)" aria-controls="placeholder" aria-expanded="false" aria-keyshortcuts="Meta+I" hidden>Info</button>
      </Teleport>
      <!-- Chat comes last: the group is right-aligned, so the switch stays put when chat hides Detach and Info. -->
      <Teleport v-if="desktop" to=".mac-toolbar-terminal-actions" defer>
        <button id="view-toggle" type="button" aria-label="Chat" title="Chat" hidden><span class="header-label">Chat</span><svg class="phone-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z"/></svg></button>
      </Teleport>
    </header>
    <div id="placeholder" :class="{ 'mac-inspector': desktop && !!store.inspector?.session }"><div id="session-context"><h1 id="heading">{{ session?.name || (setup ? setup : desktop ? "No session selected" : "Select a session") }}</h1>
      <SetupPanel v-if="setup" :first="setup === welcome" />
      <section v-if="!desktop" id="create-hint" :hidden="!detail.hint"><h2>Last Action</h2><p id="create-hint-text">{{ detail.hint || "" }}</p></section>
      <p id="description"><template v-if="phoneClient && session">
        <span class="context-row"><span>State</span><b><span :class="`agent-state state-${detail.state}`" aria-hidden="true" :title="detail.stateLabel"><svg viewBox="0 0 16 16"><use :href="`#glyph-${detail.state}`"/></svg></span>{{ detail.stateLabel }}</b></span>
        <span v-if="view?.quip" class="context-row"><span>Doing</span><b>{{ view.quip }}</b></span>
        <span class="context-row"><span>Project</span><b>{{ session.project }}</b></span>
        <span class="context-row"><span>Branch</span><b>{{ session.branch || "" }}</b></span>
        <span class="context-row"><span>Agent</span><b>{{ session.agent || "claude" }}</b></span>
        <span v-if="detail.drawing" class="context-row"><span>Terminal</span><b>{{ detail.drawing }}</b></span>
        <span v-for="[label, text] in detail.fields" :key="label" class="context-row"><span>{{ label }}</span><b>{{ text }}</b></span>
        <strong v-if="session.dangerous" class="permission-warning">⚠ Permissions skipped</strong>
      </template><template v-else><template v-for="(line, i) in lines" :key="i"><br v-if="i">{{ line }}</template></template></p>
      <div id="phone-git-actions" :hidden="!(phoneClient && session)"><button id="phone-changes" :disabled="!detail.phoneGit.changes || detail.phoneGit.busy">View Changes</button><button id="phone-review" :disabled="!detail.phoneGit.review || detail.phoneGit.busy">Review in tmux</button><small id="detail-review-hint" :hidden="!session || detail.canAttach">Review needs a live session.</small></div>
      <div id="detail-change-status" :hidden="!store.detailStatus.shown"><span class="context-row"><span>Changes</span><b>{{ store.detailStatus.text }}</b></span></div>
      <section id="detail-pr" :hidden="!(phoneClient && pr)"><h2>Pull Request</h2><div id="detail-pr-fields"><template v-if="phoneClient"><span v-for="[label, text] in prRows" :key="label" class="context-row"><span>{{ label }}</span><b>{{ text }}</b></span><DomNode v-if="detail.timings" :node="detail.timings" /></template></div></section>
      <section id="phone-first-prompt" aria-labelledby="first-prompt-title" :hidden="!(phoneClient && prompt)">
        <h2 id="first-prompt-title">First Prompt</h2>
        <p id="first-prompt-text">{{ phoneClient ? prompt : "" }}</p>
      </section>
      </div><p id="pane-error" role="alert">{{ store.paneError }}</p><button v-if="!desktop" id="attach" :hidden="detail.attach.hidden" :disabled="detail.attach.disabled" :aria-label="phoneClient ? (detail.attach.parked ? 'Resume session' : 'Attach terminal') : null">{{ !phoneClient ? "Attach terminal" : detail.attach.parked ? "Resume" : "Attach" }}</button><ParkedAttach v-if="phoneClient" phone />
      <div id="detail-links" role="navigation" aria-label="Session links" :hidden="!links.ticket && !links.pr"><a id="detail-ticket-link" :hidden="!links.ticket" :href="links.ticket || null" @click.prevent="open(links.ticket, false)">Ticket</a><a id="detail-pr-link" :hidden="!links.pr" :href="links.pr || null" @click.prevent="open(links.pr, false)">Pull Request</a><a id="detail-merge-link" :hidden="!links.merge" :href="links.merge || null" @click.prevent="open(links.merge, true)">Open in MergeRight</a></div>
      <div id="phone-detail-edits" :hidden="!(phoneClient && session && store.online)">
        <button id="detail-folder">Folder <span>{{ session?.folder || "None" }}</span></button>
        <button id="detail-pin">{{ session?.pinned ? "Unpin" : "Pin to Top" }}</button><button id="detail-protect">{{ session?.protected ? "Unprotect" : "Protect from Deletion" }}</button><button id="detail-archive">{{ session?.archived ? "Unarchive" : "Archive" }}</button>
        <button id="detail-rename">Edit Session…</button><button id="detail-tags">Tags…</button>
        <button id="detail-copy-path" :hidden="!detail.copyPath">Copy Path</button>
      </div>
      <div id="phone-detail-lifecycle" :hidden="!(phoneClient && session && store.online)"><button id="detail-park" :disabled="!session || view?.state === 'parked'">Kill tmux</button><button id="detail-delete" :disabled="!!session?.protected">Delete Session…</button></div>
      <MacInspector v-if="desktop" />
    </div>
    <div id="terminal" hidden></div>
    <ChatView />
    <template id="terminal-keys"></template>
  </section>
</template>

<script setup>
import { computed } from "vue";
import { store } from "../store.js";
import { desktop, macDesktop, phoneClient } from "../platform.js";
import { layout } from "../mac-toolbar.js";
import { checkWords } from "../mac-inspector.js";
import MacInspector from "./MacInspector.vue";
import SetupPanel from "./SetupPanel.vue";
import ParkedAttach from "./ParkedAttach.vue";
import DomNode from "./DomNode.vue";
import ChatView from "./ChatView.vue";

// app.js's details() fills store.detail; it owns the state this pane cannot see (create hints, renderers, in-flight launches).
const detail = computed(() => store.detail || { stateLabel: "", state: "unknown", quip: "", hint: "", drawing: "", canAttach: false,
  attach: { hidden: true, disabled: false, parked: false }, fields: [], copyPath: false, timings: null, phoneGit: { changes: false, review: false, busy: false } });
const session = computed(() => detail.value.session);
const view = computed(() => detail.value.view);
const pr = computed(() => session.value && view.value?.pr);
const title = computed(() => session.value?.name || (desktop ? "Moomux" : "Workspace"));
// This device's own core is not running: the empty pane says how to start it, and greets an install that has never reached one.
const welcome = "Welcome to Moomux";
const setup = computed(() => desktop && !session.value && store.coreMissing
  ? localStorage.getItem("coreSeen") ? "The Moomux core isn't running" : welcome : "");
const prompt = computed(() => session.value && (view.value?.prompt || session.value.prompt) || "");
const links = computed(() => store.detailLinks);
const open = (url, merge) => { if (url) links.value.open?.(url, merge); };

// The same words as the Mac inspector's PR status, in Title Case.
const word = (value, names = {}) => names[value] || (value ? value[0] + value.slice(1).toLowerCase() : "Unknown");
const prRows = computed(() => !pr.value ? [] : [
  ["State", word(pr.value.state)],
  ["Checks", checkWords[pr.value.ci] ? checkWords[pr.value.ci][0].toUpperCase() + checkWords[pr.value.ci].slice(1) : word(pr.value.ci)],
  ["Mergeable", word(pr.value.mergeable, { MERGEABLE: "Yes", CONFLICTING: "Conflicts" })],
  ...(pr.value.unresolved > 0 ? [["Unresolved", pr.value.unresolved]] : []),
]);
// Everywhere but the phone, the description is plain text lines.
const lines = computed(() => {
  const s = session.value;
  const out = [s ? `${s.project} · ${view.value?.label || view.value?.state || "Unknown status"}`
    : desktop ? "" : "Choose a session to see its status and terminal."];
  if (s?.branch) out.push(`Branch: ${s.branch}`);
  if (pr.value && !phoneClient) out.push("Pull Request", ...prRows.value.map(([label, text]) => `${label}: ${text}`));
  return out;
});
</script>
