<script setup>
import { computed, inject, ref, watch } from "vue";
import { agentsSummary, openStep, runningStep, stepRow, stepsSummary } from "../chat-feed.js";
import { chatImageLinks as vImageLinks } from "../chat-images.js";
import ChatMarkdown from "./ChatMarkdown.vue";
import ChatPatch from "./ChatPatch.vue";
import ChatTail from "./ChatTail.vue";
import ChatReplyActions from "./ChatReplyActions.vue";
import DomNode from "./DomNode.vue";
import { narrowScreen } from "../chat-wrap.js";

// One node of the chat feed (see chat-feed.js for the shapes). Everything except assistant Markdown is
// drawn as text, because tool output and notes are untrusted. A steps or change node draws its
// cards with this component again.
// `live` is an assistant message that is not, or not yet, its turn's reply, or the work going on now.
const props = defineProps({ node: Object, chat: Object, live: Boolean });
const { onTerminal } = props.chat;
const summary = computed(() => props.node.t === "steps" ? stepsSummary(props.node) : null);
// Work going on now is open and shows its last steps, unless the reader chose otherwise. A closed one keeps
// the steps it had while it slides shut.
const view = computed(() => props.node.view ?? (props.live ? "last" : false));
const shown = ref("all");
watch(view, view => { if (view) shown.value = view; }, { immediate: true, flush: "sync" });
// Where the last steps start. That moves only as a step arrives, and never past one that still runs or that the
// reader has open: from then on none leaves the list.
const first = ref(Infinity);
let reading = false;
if (props.node.t === "steps") watch([() => props.node.cards.length, narrowScreen], ([count]) => {
  const open = openStep(props.node), busy = props.live ? runningStep(props.node) : -1;
  reading ||= open >= 0;
  first.value = Math.max(0, Math.min(count - (narrowScreen.value ? 3 : 4), ...[open, busy].filter(at => at >= 0), reading ? first.value : Infinity));
}, { immediate: true, flush: "sync" });
const earlier = computed(() => shown.value === "last" ? first.value : 0);
const row = computed(() => props.node.t === "card" && (props.node.group || props.node.box) ? stepRow(props.node, props.live) : null);
const icons = { edit: "M4 16l.8-3.6 8.6-8.6a1.9 1.9 0 0 1 2.8 2.8l-8.6 8.6zM11.8 5.4l2.8 2.8", run: "M5 3.5h10A2.5 2.5 0 0 1 17.5 6v8a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 14V6A2.5 2.5 0 0 1 5 3.5zM6 8l2.3 2L6 12M10.5 12.5H14",
  read: "M11.5 2.5H6A1.5 1.5 0 0 0 4.5 4v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5zv4h4M7.5 10.5h5M7.5 13.5h3.5", search: "M14.5 9a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM13 13l3.5 3.5",
  fetch: "M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0zM2.5 10h15M10 2.5c2.3 2.2 3.3 4.7 3.3 7.5s-1 5.3-3.3 7.5c-2.3-2.2-3.3-4.7-3.3-7.5s1-5.3 3.3-7.5z", other: "M9 10a1 1 0 1 0 2 0 1 1 0 1 0-2 0" };
// A long message of yours folds, so a pasted brief leaves room for the reply. Thinking folds after about four lines.
const long = computed(() => {
  if (props.node.t === "thinking") return props.node.text.split("\n").reduce((n, line) => n + Math.ceil((line.length || 1) / (narrowScreen.value ? 48 : 100)), 0) > 4;
  if (props.node.t !== "user") return false;
  const text = props.node.parts.filter(p => !p.fold).map(p => p.text).join("\n");
  return text.length > 900 || text.split("\n").length > 12;
});
const hold = inject("chatHold");
// Opening keeps the text where it is; closing keeps the button there.
const toggle = ({ currentTarget: b }) => hold(props.node.open ? b : b.parentElement, () => { props.node.open = !props.node.open; });
// So does a card. What you press stays put, and what it opens grows below it.
const press = ({ currentTarget: line }) => hold(line, () => { props.node.open = !line.parentElement.open; });
const choose = inject("chatChoose");
function pressSteps({ currentTarget: line }) {
  const steps = line.parentElement;
  hold(line, () => choose(props.node, steps.open ? false : props.live ? "last" : "all"), steps);
}
// The first of the earlier steps takes the place, and the focus, of the button.
async function showEarlier({ currentTarget: b }) {
  const steps = b.closest(".chat-steps");
  await hold(steps.firstElementChild, () => choose(props.node, "rows"));
  steps.querySelector(".chat-calls summary")?.focus({ preventScroll: true });
}
// A reply that finishes while you watch: its actions fade in, after its words or as the turn ends,
// and stay in view until the pointer has left the reply once.
const finished = ref(props.node.fresh ? "words" : null);
watch(() => props.live, live => { if (!live) finished.value = "turn"; });
// A `!` command's output folds after 12 lines until the reader asks for all of it.
const shellOut = computed(() => {
  const lines = (props.node.out || "").split("\n");
  return props.node.open || lines.length <= 12 ? { text: props.node.out, hidden: 0 } : { text: lines.slice(0, 12).join("\n"), hidden: lines.length - 12 };
});
</script>

<template>
  <div v-if="node.t === 'user'" :data-chat-id="node.itemId" :data-recorded="node.fresh || null" :class="['chat-msg user', { pending: node.pending, failed: node.failed }]"><div :class="{ 'chat-fold': long && !node.open }"><template v-for="(p, i) in node.parts" :key="i"><details v-if="p.fold" class="chat-paste"><summary>{{ p.summary }}</summary>{{ p.text }}</details><span v-else v-image-links="chat" v-text="p.text"></span></template></div><button v-if="long" type="button" class="chat-more" :aria-expanded="!!node.open" @click="toggle">{{ node.open ? "Show less" : "Show all" }}</button><ChatTail :tail="node.tail" :on-terminal="onTerminal" /></div>
  <template v-else-if="node.t === 'assistant'">
    <ChatMarkdown :chat="chat" :draft="node.draft" :wash="node.draft && node.fresh" :data-fresh="node.draft ? null : node.fresh" :data-narration="node.narration || null" :html="node.html" :cut="node.cut" :data-chat-id="node.itemId" diagrams enrich :on-terminal="onTerminal" @pointerleave="finished = null" />
    <ChatReplyActions v-if="!live" :data-finished="finished" :text="node.text" :meta="node.meta" @pointerleave="finished = null" />
  </template>
  <div v-else-if="node.t === 'agents'" class="chat-agents">
    <p v-if="node.agents.length > 1" class="chat-agents-head">{{ agentsSummary(node) }}</p>
    <ChatItem v-for="a in node.agents" :key="a.key" :node="a" :chat="chat" />
  </div>
  <details v-else-if="node.t === 'agent'" :class="['chat-card chat-tool chat-agent', { running: node.running, failed: node.failed }]" :open="node.open"
    :data-tool-id="node.toolId" @toggle="node.open = $event.target.open">
    <summary @click.prevent="press"><span class="chat-agent-type">{{ node.kind }}</span><strong>{{ node.title }}</strong><span class="chat-agent-status">{{ node.status }}</span></summary>
    <template v-if="node.prompt"><p class="chat-agent-label">Asked to</p><pre class="chat-agent-prompt">{{ node.prompt }}</pre></template>
    <template v-if="node.html"><p class="chat-agent-label">{{ node.failed ? "Error" : "Report" }}</p><ChatMarkdown :chat="chat" class="chat-agent-report" :html="node.html" /></template>
    <p v-else-if="!node.running && node.status !== 'Stopped'" class="chat-cut">No report</p>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </details>
  <details v-else-if="node.t === 'card'" :data-chat-id="node.itemId" :class="`chat-card ${node.cls}`" :open="node.open" :data-tool-id="node.toolId" @toggle="node.open = $event.target.open">
    <summary v-if="row" :class="['chat-row', { failed: row.failed }]" :title="row.target" @click.prevent="press">
      <span v-if="row.running" class="chat-row-ring" aria-hidden="true"></span><svg v-else viewBox="0 0 20 20" aria-hidden="true"><path :d="icons[row.kind]" /></svg>
      <span v-if="row.verb" :class="{ 'chat-row-tool': row.named }">{{ row.verb }}</span><span v-else-if="row.running" class="chat-row-said">Running: </span> <span
        v-if="row.folder" class="chat-row-target chat-row-path code"><span>{{ row.folder }}</span><span>{{ row.file }}</span></span><span v-else-if="row.target" :class="['chat-row-target', { code: row.code }]">{{ row.target }}</span> <span
        v-if="row.added || row.removed" class="chat-row-lines"><span v-if="row.added">+{{ row.added }}</span> <span v-if="row.removed">−{{ row.removed }}</span></span> <span
        v-if="row.failed" class="chat-row-failed">failed</span>
    </summary>
    <summary v-else @click.prevent="press">{{ node.summary }}</summary>
    <pre v-if="node.body">{{ node.body }}</pre>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </details>
  <div v-else-if="node.t === 'thinking'" class="chat-thinking">
    <div :class="{ 'chat-fold': long && !node.open }"><ChatMarkdown :chat="chat" :html="node.html" /></div>
    <button v-if="long" type="button" class="chat-more" :aria-expanded="node.open" @click="toggle">{{ node.open ? "Show less" : "Show all" }}</button>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </div>
  <div v-else-if="node.t === 'ask'" :data-chat-id="node.itemId" :class="node.plan ? 'chat-ask chat-plan' : 'chat-ask'" :data-tool-id="node.toolId">
    <template v-if="node.plan">
      <p class="chat-ask-q">Plan for approval</p>
      <ChatMarkdown :chat="chat" :html="node.html" />
    </template>
    <template v-else v-for="(q, i) in node.questions" :key="i">
      <span v-if="q.header" class="chat-ask-h">{{ q.header }}</span>
      <p class="chat-ask-q">{{ q.q }}</p>
      <ol><li v-for="(o, j) in q.options" :key="j"><strong>{{ o.label }}</strong><span v-if="o.description" class="chat-ask-d">{{ o.description }}</span><pre v-if="o.preview">{{ o.preview }}</pre></li></ol>
      <ChatTail :tail="node.tail" :at="i" />
    </template>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </div>
  <div v-else-if="node.t === 'change'" :data-chat-id="node.itemId" class="chat-change">
    <ChatItem :node="node.call" :chat="chat" :live="live" />
    <pre v-if="node.diff" class="chat-diff"><span v-for="(l, i) in node.diff" :key="i" :class="l.cls">{{ l.text }}</span></pre>
    <DomNode v-if="node.chart" :node="node.chart" />
    <div v-for="(patch, i) in node.patches" :key="i" class="chat-patch">
      <ChatPatch v-for="(file, j) in patch.files" :key="j" :file="file" :chat="chat" />
      <p v-if="patch.more" class="chat-cut">{{ patch.more }} more files</p>
    </div>
    <ChatTail v-if="node.cut" :tail="[{ k: 'cut' }]" :on-terminal="onTerminal" />
  </div>
  <details v-else-if="node.t === 'steps'" :data-chat-id="node.itemId" :data-fresh="node.fresh" class="chat-steps" :open="!!view" :data-live="live || null" :data-view="shown">
    <summary @click.prevent="pressSteps"><span class="chat-steps-did">{{ summary.did }}</span><span v-if="summary.failed" class="chat-failed">{{ summary.failed }} failed</span><span v-if="summary.took && !live" class="chat-took">{{ summary.took }}</span></summary>
    <div class="chat-calls">
      <button v-if="earlier" type="button" class="chat-earlier" @click="showEarlier">{{ earlier }} earlier step{{ earlier === 1 ? "" : "s" }}</button>
      <ChatItem v-for="c in node.cards.slice(earlier)" :key="c.key" :node="c" :chat="chat" :live="live" :data-fresh="c.fresh || null" />
    </div>
  </details>
  <div v-else-if="node.t === 'shell'" :data-chat-id="node.itemId" :class="['chat-shell', { pending: node.pending || node.running, failed: node.failed }]">
    <pre><span v-if="node.cmd !== null" class="chat-shell-cmd">{{ node.cmd }}</span><span v-if="node.out" class="chat-shell-out">{{ shellOut.text }}</span><span v-if="node.err" class="chat-shell-err">{{ node.err }}</span><span v-if="node.running" class="chat-shell-wait">Running…</span></pre>
    <button v-if="shellOut.hidden" type="button" class="chat-shell-more" @click="node.open = true">Show all · {{ shellOut.hidden }} more lines</button>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </div>
  <p v-else-if="node.t === 'link'" class="chat-link">{{ node.prefix }}<a :href="node.url">{{ node.label }}</a></p>
  <p v-else-if="node.t === 'cut'" class="chat-cut">{{ node.text }}</p>
</template>
