<template>
  <span id="mac-inspector-actions" role="group" aria-label="Session actions" :hidden="!session">
    <button id="attach" title="Attach terminal" :hidden="attachHidden" :disabled="attachDisabled"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1 2.5h14v11H1z M4 5.5l2.5 2L4 9.5m4 0h3"/></svg>Attach</button><ParkedAttach />
    <button id="inspector-tags" title="Set this session’s ticket and pull request" :disabled="!ready"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1 9l8-8h4l2 2v4l-8 8z M11.5 4.5h.1"/></svg>Tags</button>
    <button id="inspector-mergeright" title="Open this session’s pull request in MergeRight" :hidden="!mergeRightShown" :disabled="!ready" @click="run(s => tools().openMergeRight(s))"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3.5 1.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 4v5m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.5 14.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0-4V7a2 2 0 0 0-2-2H8"/></svg>MergeRight</button>
    <button id="inspector-edit" title="Edit this session’s name and agent" :disabled="!ready"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M2 14l1-4L12 1l3 3-9 9z M10 3l3 3"/></svg>Edit</button>
    <button id="inspector-review" :title="reviewTitle" :disabled="reviewDisabled" @click="review"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1 4h5M3.5 1.5v5m9-5-9 13M10 12h5"/></svg>Review</button>
    <button id="inspector-diff-tool" :title="toolTitle" :hidden="!macDesktop && !tools()?.openDiffTool" :disabled="toolDisabled" @click="openDiffTool"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1.5 2.5h13v11h-13z M8 2.5v11"/></svg>Diff Tool</button>
  </span>
  <section id="create-hint" :hidden="!store.detail?.hint"><h2 hidden>Last Action</h2><p id="create-hint-text">{{ store.detail?.hint || "" }}</p></section>
  <dl id="mac-inspector-fields" :hidden="!session" @contextmenu="openMenu($event, false)" @keydown="onKey">
    <template v-for="row in rows" :key="row.label">
      <dt>{{ row.label }}</dt>
      <dd><DomNode v-if="row.node" :node="row.node" /><button v-else-if="row.url" class="inspector-link" :disabled="!ready" :title="`Open ${row.label} in Moomux`"
        aria-keyshortcuts="Shift+F10 ContextMenu" @click="run(() => tools().openTag(row.url))">{{ row.value }}</button><template v-else>{{ row.value }}</template></dd>
    </template>
  </dl>
  <section id="mac-first-prompt" aria-labelledby="mac-first-prompt-title" :hidden="!firstPrompt"><h2 id="mac-first-prompt-title">First Prompt</h2><p>{{ firstPrompt }}</p></section>
</template>

<script setup>
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { store } from "../store.js";
import ParkedAttach from "./ParkedAttach.vue";
import DomNode from "./DomNode.vue";
import { reuseCheckTimings } from "../check-timings.js";
import { copyText } from "../clipboard.js";
import { macDesktop } from "../platform.js";
import { changeSummary, creationDate, lastOpened, prStatus, webTag } from "../mac-inspector.js";

const tools = () => store.inspectorTools;
const session = shallowRef(null);
const view = shallowRef(null);
const available = ref(false);
const busy = ref(false);
const summaryText = ref("");
const executable = ref("");
// app.js bumps `store.inspector` for changes this component cannot see (the renderer, MergeRight availability).
const tick = ref(0);
let selection, summaryKey, summaryRequest = 0;

const ready = computed(() => available.value && !busy.value);
const attachHidden = computed(() => store.detail?.attach.hidden ?? true);
const attachDisabled = computed(() => store.detail?.attach.disabled ?? false);
const reviewTitle = "Open this worktree’s diff in a new tmux window" + (macDesktop ? " (⌘G)" : "");
const reviewDisabled = computed(() => {
  tick.value;
  // Swift's canReview: a live session in a project that cuts worktrees.
  return !ready.value || !session.value || !view.value?.state || view.value.state === "parked" || !!tools()?.plain?.(session.value);
});
const mergeRightShown = computed(() => { tick.value; return !!session.value && !!tools()?.mergeRight?.(session.value); });
const toolDisabled = computed(() => !ready.value || !tools()?.openDiffTool || !session.value?.worktree_path?.startsWith("/") || !executable.value.trim());
const toolTitle = computed(() => tools()?.openDiffTool ? `Open this worktree in the diff tool from Settings${macDesktop ? " (⌘D)" : ""}` :
  "A diff tool can only open a local session");
const firstPrompt = computed(() => session.value ? view.value?.prompt || session.value.prompt || "" : "");

const timingsFor = reuseCheckTimings();
const rows = computed(() => {
  tick.value;
  const s = session.value;
  if (!s) { timingsFor(null); return []; }
  const v = view.value;
  const tmux = (s.tmux_session || "") + (!v || v.state === "parked" ? "  (not running)" : "");
  return [
    ["Project", s.project || ""], ["Agent", (s.agent || "claude") + (s.dangerous ? "  ⚠︎ dangerous" : "")],
    ["Branch", s.branch || ""], ["Worktree", s.worktree_path || ""],
    ["tmux", tmux],
    ...[
      ["Changes", summaryText.value], ["PR status", prStatus(v?.pr)], ["Check times", v?.pr?.checks],
      ["Created", creationDate(s.created_at)], ["Last opened", lastOpened(s.last_opened)],
      ["Ticket", s.ticket], ["PR", s.pr], ["Renderer", tools()?.renderer?.(s.id)],
    ].filter(([, value]) => value),
  ].flatMap(([label, value]) => {
    const node = label === "Check times" ? timingsFor(value) : null;
    if (label === "Check times" && !node) return [];
    return [{ label, value, node, url: tools()?.openTag && (label === "Ticket" || label === "PR") && webTag(value) }];
  });
});

const setError = message => { store.paneError = message; };

let activeMenu = false;
const closeLinkMenu = () => { if (activeMenu) tools().linkMenu.close(); };
// Keep an open menu from describing rows that just changed.
watch(() => JSON.stringify(rows.value), () => closeLinkMenu());

function openMenu(event, keyboard) {
  const menu = tools()?.linkMenu;
  const button = event.target.closest(".inspector-link:enabled");
  if (!menu || !button || event.defaultPrevented) return;
  event.preventDefault();
  const value = button.textContent;
  const fields = event.currentTarget;
  menu.open({
    label: "Link actions", keyboard: true, onBounds: tools().onLinkMenuBounds,
    anchor() {
      if (!keyboard) return new DOMRect(event.clientX, event.clientY, 0, 0);
      const rect = button.getBoundingClientRect();
      return new DOMRect(rect.left, rect.bottom, 0, 0);
    },
    items: [[{ label: "Copy Link", async onSelect() {
      if (!fields.contains(button) || button.disabled) return;
      menu.close(true);
      try { await copyText(value); }
      catch { if (button.getClientRects().length) setError("Couldn’t copy the link."); }
    } }]],
    onClose(restore) {
      activeMenu = false;
      if (restore) button.focus({ preventScroll: true });
    },
  });
  activeMenu = true;
}
function onKey(event) {
  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openMenu(event, true);
}

async function run(action) {
  if (!available.value || !session.value || busy.value) return;
  closeLinkMenu();
  const origin = selection;
  const current = () => selection === origin;
  busy.value = true;
  setError("");
  try { await action(session.value, current); }
  catch (error) { if (current()) setError(String(error)); }
  finally { if (current()) busy.value = false; }
}
const review = () => run(async s => {
  const reply = await tools().call("Review", { id: s.id });
  tools().hint?.(s.id, reply?.hint || "Opened a review window.");
});
function openDiffTool() {
  if (toolDisabled.value) return;
  const args = document.getElementById("diff-tool-args");
  run(s => tools().openDiffTool({
    id: s.id, executable: executable.value.trim(), arguments: args.value.split("\n").filter(line => line !== ""),
  }));
}

onMounted(() => {
  // The tool's fields live in the Mac Settings sheet; they persist to localStorage as typed.
  for (const [id, key] of [["diff-tool-path", "diffToolExecutable"], ["diff-tool-args", "diffToolArgs"]]) {
    const field = document.getElementById(id);
    field.value = localStorage.getItem(key) || "";
    field.oninput = () => { localStorage.setItem(key, field.value); executable.value = document.getElementById("diff-tool-path").value; };
  }
  executable.value = document.getElementById("diff-tool-path").value;
});

// Sync: two updates in one turn must both land, or a forced summary refresh would be lost.
watch(() => store.inspector, input => {
  if (!input) return;
  const { session: next, view: nextView, connected, force } = input;
  if (next?.id !== session.value?.id || connected !== available.value) {
    closeLinkMenu();
    selection = Symbol();
    busy.value = false;
  }
  session.value = next;
  view.value = nextView;
  available.value = connected;
  tick.value++;
  const key = next && connected
    ? JSON.stringify([next.id, next.branch, next.worktree_path, nextView?.git_ok, nextView?.dirty, nextView?.unpushed]) : null;
  if (key === summaryKey && !(force && key)) return;
  if (key !== summaryKey) summaryText.value = "";
  summaryKey = key;
  const request = ++summaryRequest;
  if (!key) return;
  const { id } = next;
  // Selection can auto-attach in this same event. Only query if
  // the inspector is still visible once that transition finishes.
  queueMicrotask(async () => {
    if (request !== summaryRequest) return;
    try {
      const status = await tools().call("WorktreeStatus", { id });
      if (request !== summaryRequest) return;
      const counts = await tools().call("ChangeSummary", { id });
      if (request !== summaryRequest) return;
      summaryText.value = changeSummary(status, counts);
    } catch { /* A missing status should not alarm the user or look clean. */ }
  });
}, { flush: "sync" });
</script>
