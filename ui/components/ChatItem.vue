<script setup>
import { computed, ref } from "vue";
import { agentsSummary, stepsSummary } from "../chat-feed.js";
import { chatImageLinks as vImageLinks } from "../chat-images.js";
import ChatMarkdown from "./ChatMarkdown.vue";
import ChatPatch from "./ChatPatch.vue";
import ChatTail from "./ChatTail.vue";
import ChatReplyActions from "./ChatReplyActions.vue";
import DomNode from "./DomNode.vue";

// One node of the chat feed (see chat-feed.js for the shapes). Everything except assistant Markdown is
// drawn as text, because tool output and notes are untrusted. A steps or change node draws its
// cards with this component again.
const props = defineProps({ node: Object, chat: Object });
const { onTerminal } = props.chat;
const summary = computed(() => props.node.t === "steps" ? stepsSummary(props.node) : null);
// A long message of yours folds, so a pasted brief leaves room for the reply.
const long = computed(() => {
  if (props.node.t !== "user") return false;
  const text = props.node.parts.filter(p => !p.fold).map(p => p.text).join("\n");
  return text.length > 900 || text.split("\n").length > 12;
});
const whole = ref(false);
// A `!` command's output folds after 12 lines until the reader asks for all of it.
const shellOut = computed(() => {
  const lines = (props.node.out || "").split("\n");
  return props.node.all || lines.length <= 12 ? { text: props.node.out, hidden: 0 } : { text: lines.slice(0, 12).join("\n"), hidden: lines.length - 12 };
});
</script>

<template>
  <div v-if="node.t === 'user'" :data-chat-id="node.itemId" :class="['chat-msg user', { pending: node.pending, failed: node.failed }]"><div :class="{ 'chat-fold': long && !whole }"><template v-for="(p, i) in node.parts" :key="i"><details v-if="p.fold" class="chat-paste"><summary>{{ p.summary }}</summary>{{ p.text }}</details><span v-else v-image-links="chat" v-text="p.text"></span></template></div><button v-if="long" type="button" class="chat-more" :aria-expanded="whole" @click="whole = !whole">{{ whole ? "Show less" : "Show all" }}</button><ChatTail :tail="node.tail" :on-terminal="onTerminal" /></div>
  <template v-else-if="node.t === 'assistant'">
    <ChatMarkdown :chat="chat" :data-fresh="node.fresh" :data-narration="node.narration || null" :html="node.html" :cut="node.cut" :data-chat-id="node.itemId" diagrams enrich :on-terminal="onTerminal" />
    <ChatReplyActions v-if="!node.narration" :text="node.text" :meta="node.meta" />
  </template>
  <div v-else-if="node.t === 'agents'" class="chat-agents">
    <p v-if="node.agents.length > 1" class="chat-agents-head">{{ agentsSummary(node) }}</p>
    <ChatItem v-for="a in node.agents" :key="a.key" :node="a" :chat="chat" />
  </div>
  <details v-else-if="node.t === 'agent'" :class="['chat-card chat-tool chat-agent', { running: node.running, failed: node.failed }]" :open="node.open"
    :data-tool-id="node.toolId" @toggle="node.open = $event.target.open">
    <summary><span class="chat-agent-type">{{ node.kind }}</span><strong>{{ node.title }}</strong><span class="chat-agent-status">{{ node.status }}</span></summary>
    <template v-if="node.prompt"><p class="chat-agent-label">Asked to</p><pre class="chat-agent-prompt">{{ node.prompt }}</pre></template>
    <template v-if="node.html"><p class="chat-agent-label">{{ node.failed ? "Error" : "Report" }}</p><ChatMarkdown :chat="chat" class="chat-agent-report" :html="node.html" /></template>
    <p v-else-if="!node.running && node.status !== 'Stopped'" class="chat-cut">No report</p>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </details>
  <details v-else-if="node.t === 'card'" :data-chat-id="node.itemId" :class="`chat-card ${node.cls}`" :open="node.open" :data-tool-id="node.toolId" @toggle="node.open = $event.target.open">
    <summary><template v-if="node.tool"><strong>{{ node.name }}</strong> <span>{{ node.label }}</span></template><template v-else>{{ node.summary }}</template></summary>
    <pre v-if="node.body">{{ node.body }}</pre>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </details>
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
    <ChatItem :node="node.call" :chat="chat" />
    <pre v-if="node.diff" class="chat-diff"><span v-for="(l, i) in node.diff" :key="i" :class="l.cls">{{ l.text }}</span></pre>
    <DomNode v-if="node.chart" :node="node.chart" />
    <div v-for="(patch, i) in node.patches" :key="i" class="chat-patch">
      <ChatPatch v-for="(file, j) in patch.files" :key="j" :file="file" :chat="chat" />
      <p v-if="patch.more" class="chat-cut">{{ patch.more }} more files</p>
    </div>
    <ChatTail v-if="node.cut" :tail="[{ k: 'cut' }]" :on-terminal="onTerminal" />
  </div>
  <details v-else-if="node.t === 'steps'" :data-chat-id="node.itemId" :data-fresh="node.fresh" class="chat-steps">
    <summary><span class="chat-steps-did">{{ summary.did }}</span><span v-if="summary.failed" class="chat-failed">{{ summary.failed }} failed</span></summary>
    <div class="chat-calls"><ChatItem v-for="c in node.cards" :key="c.key" :node="c" :chat="chat" /></div>
  </details>
  <div v-else-if="node.t === 'shell'" :data-chat-id="node.itemId" :class="['chat-shell', { pending: node.pending || node.running, failed: node.failed }]">
    <pre><span v-if="node.cmd !== null" class="chat-shell-cmd">{{ node.cmd }}</span><span v-if="node.out" class="chat-shell-out">{{ shellOut.text }}</span><span v-if="node.err" class="chat-shell-err">{{ node.err }}</span><span v-if="node.running" class="chat-shell-wait">Running…</span></pre>
    <button v-if="shellOut.hidden" type="button" class="chat-shell-more" @click="node.all = true">Show all · {{ shellOut.hidden }} more lines</button>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </div>
  <p v-else-if="node.t === 'link'" class="chat-link">{{ node.prefix }}<a :href="node.url">{{ node.label }}</a></p>
  <p v-else-if="node.t === 'cut'" class="chat-cut">{{ node.text }}</p>
</template>
