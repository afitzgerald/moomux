<script setup>
import { computed } from "vue";
import { stepsSummary } from "../chat-feed.js";
import ChatMarkdown from "./ChatMarkdown.vue";
import ChatTail from "./ChatTail.vue";
import DomNode from "./DomNode.vue";

// One node of the chat feed (see chat-feed.js for the shapes). Everything but Claude's Markdown is
// drawn as text, because tool output and notes are untrusted. A steps or change node draws its
// cards with this component again.
const props = defineProps({ node: Object, chat: Object });
const onTerminal = () => props.chat.onTerminal();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const summary = computed(() => props.node.t === "steps" ? stepsSummary(props.node) : null);
</script>

<template>
  <div v-if="node.t === 'user'" :class="['chat-msg user', { pending: node.pending, failed: node.failed }]"><template v-for="(p, i) in node.parts" :key="i"><details v-if="p.fold" class="chat-paste"><summary>{{ p.summary }}</summary>{{ p.text }}</details><template v-else>{{ p.text }}</template></template><ChatTail :tail="node.tail" :on-terminal="onTerminal" /></div>
  <ChatMarkdown v-else-if="node.t === 'assistant'" :html="node.html" :cut="node.cut" diagrams enrich :on-terminal="onTerminal" />
  <details v-else-if="node.t === 'card'" :class="`chat-card ${node.cls}`" :open="node.open" :data-tool-id="node.toolId" @toggle="node.open = $event.target.open">
    <summary><template v-if="node.tool"><strong>{{ node.name }}</strong> <span>{{ node.label }}</span></template><template v-else>{{ node.summary }}</template></summary>
    <pre v-if="node.body">{{ node.body }}</pre>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </details>
  <div v-else-if="node.t === 'ask'" :class="node.plan ? 'chat-ask chat-plan' : 'chat-ask'" :data-tool-id="node.toolId">
    <template v-if="node.plan">
      <p class="chat-ask-q">Plan for approval</p>
      <ChatMarkdown :html="node.html" />
    </template>
    <template v-else v-for="(q, i) in node.questions" :key="i">
      <p class="chat-ask-q">{{ q.q }}</p>
      <ol><li v-for="(o, j) in q.options" :key="j"><strong>{{ o.label }}</strong><template v-if="o.description">{{ " " }}<span class="chat-ask-d">{{ o.description }}</span></template><pre v-if="o.preview">{{ o.preview }}</pre></li></ol>
      <ChatTail :tail="node.tail" :at="i" />
    </template>
    <ChatTail :tail="node.tail" :on-terminal="onTerminal" />
  </div>
  <div v-else-if="node.t === 'change'" class="chat-change">
    <ChatItem :node="node.call" :chat="chat" />
    <pre v-if="node.diff" class="chat-diff"><span v-for="(l, i) in node.diff" :key="i" :class="l.cls">{{ l.text }}</span></pre>
    <DomNode v-if="node.chart" :node="node.chart" />
    <div v-for="(patch, i) in node.patches" :key="i" class="chat-patch">
      <template v-for="(file, j) in patch.files" :key="j">
        <p v-if="file.name !== null" class="chat-diff-file">{{ file.name }}</p>
        <pre class="chat-diff"><span v-for="(l, k) in file.lines" :key="k" :class="l.cls">{{ l.text }}</span></pre>
      </template>
      <p v-if="patch.more" class="chat-cut">{{ patch.more }} more files</p>
    </div>
    <ChatTail v-if="node.cut" :tail="[{ k: 'cut' }]" :on-terminal="onTerminal" />
  </div>
  <details v-else-if="node.t === 'steps'" class="chat-steps">
    <summary><strong>Work log</strong><span class="chat-steps-count">{{ summary.tools ? `${plural(summary.steps, "step")} · ${plural(summary.tools, "tool call")}` : "Thinking" }}</span><span v-if="summary.failed" class="chat-failed">{{ summary.failed }} failed</span></summary>
    <div v-for="st in node.steps" :key="st.key" class="chat-step"><ChatItem v-for="m in st.said" :key="m.key" :node="m" :chat="chat" /><div class="chat-calls"><ChatItem v-for="c in st.cards" :key="c.key" :node="c" :chat="chat" /></div></div>
  </details>
  <p v-else-if="node.t === 'link'" class="chat-link">{{ node.prefix }}<a :href="node.url">{{ node.label }}</a></p>
  <p v-else-if="node.t === 'cut'" class="chat-cut">{{ node.text }}<template v-if="node.terminal">{{ " " }}<button type="button" class="chat-open-terminal" @click="onTerminal()">Open in terminal</button></template></p>
</template>
