<script setup>
import { computed } from "vue";
import { graphRows, graphRowHeight, refName } from "../commit-graph.js";
import { relativeAge } from "../mac-inspector.js";

// The desktop Changes window's commit list and the selected commit's details.
const props = defineProps({
  commits: { type: Array, default: () => [] },
  graph: Boolean,           // draw the branch graph (History only)
  selected: String,         // the selected commit's hash
  compared: { type: Array, default: () => [] },   // the two hashes being compared
  detail: Object,           // the selected commit, or null
  message: String,
});
const emit = defineEmits(["choose", "keydown"]);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dateOf = commit => new Date(commit.timestamp ? Number(commit.timestamp) * 1000 : NaN);
function age(commit) {
  const date = dateOf(commit);
  if (!Number.isFinite(+date)) return "";
  return Math.abs(+date - Date.now()) < 30 * 86400000 ? relativeAge(+date, "narrow") : shortDate.format(date);
}
const full = commit => Number.isFinite(+dateOf(commit)) ? dateFormat.format(dateOf(commit)) : "";
const drawings = computed(() => props.graph ? graphRows(props.commits) : []);
const chips = commit => (commit.refs ?? []).slice(0, 3);
const metadata = computed(() => {
  const commit = props.detail;
  return commit ? [commit.hash.slice(0, 10), commit.author, commit.email, full(commit),
    commit.parents?.length > 1 ? "Merge commit" : ""].filter(Boolean).join(" · ") : "";
});
</script>

<template>
  <div class="changes-history-columns" aria-hidden="true"><span>Commit</span><span>Author</span><span>Age</span></div>
  <div data-commits class="changes-list" @keydown="emit('keydown', $event)">
    <button v-for="(commit, i) in commits" :key="commit.hash" class="changes-commit" :data-hash="commit.hash"
      :aria-current="String(commit.hash === selected || compared.includes(commit.hash))" :data-compared="compared.includes(commit.hash) ? '' : null"
      @mousedown="$event.shiftKey && $event.preventDefault()" @click="emit('choose', commit, $event)">
      <span class="changes-commit-description">
        <svg v-if="graph && drawings[i]" :width="drawings[i].width" :height="graphRowHeight" :viewBox="`0 0 ${drawings[i].width} ${graphRowHeight}`"
          aria-hidden="true" class="changes-commit-graph">
          <line v-for="(l, n) in drawings[i].lines" :key="n" :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2" :stroke="l.color" stroke-width="1.5" />
          <circle :cx="drawings[i].dot.cx" :cy="drawings[i].dot.cy" r="3" :fill="drawings[i].dot.color" />
        </svg>
        <span v-if="commit.refs?.length" class="changes-commit-refs">
          <span v-for="raw in chips(commit)" :key="raw" class="changes-commit-ref" :title="refName(raw)"
            :class="{ 'commit-head': raw === 'HEAD' || raw.startsWith('HEAD -> '), 'commit-tag': raw.startsWith('tag: ') }">{{ refName(raw) }}</span>
          <span v-if="commit.refs.length > 3" class="changes-commit-ref" :title="commit.refs.slice(3).join(', ')">+{{ commit.refs.length - 3 }}</span>
        </span>
        <span class="changes-commit-title" :title="commit.subject">{{ commit.subject || "(No subject)" }}</span>
      </span>
      <span class="changes-commit-author" :title="commit.author">{{ commit.author }}</span>
      <span class="changes-commit-age" :title="full(commit) || null">{{ age(commit) }}</span>
    </button>
  </div>
  <slot />
  <div data-commit-detail class="changes-commit-detail" :hidden="!detail">
    <strong data-commit-subject>{{ detail ? detail.subject || "(No subject)" : "" }}</strong>
    <p data-commit-message :hidden="!message">{{ message || "" }}</p>
    <p data-commit-metadata>{{ metadata }}</p>
  </div>
</template>
