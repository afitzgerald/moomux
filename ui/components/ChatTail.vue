<script setup>
// What follows a call's input: its results, its answers, and the notes that more is in the terminal.
// `at` picks the answers that sit under that question; without it, everything that sits at the end.
defineProps({ tail: Array, at: Number, onTerminal: Function });
const shows = (entry, at) => entry.k === "answer" ? (at === undefined ? entry.at < 0 : entry.at === at) : at === undefined;
</script>

<template>
  <template v-for="(e, i) in (at === undefined ? tail : tail.filter(x => x.k === 'answer' && x.at === at).reverse())" :key="i">
    <template v-if="shows(e, at)">
      <template v-if="e.k === 'result'"><pre v-if="e.text" :class="e.error ? 'chat-result error' : 'chat-result'">{{ e.text }}</pre></template>
      <p v-else-if="e.k === 'approved'" class="chat-ask-a">Approved</p>
      <p v-else-if="e.k === 'answer'" class="chat-ask-a">{{ e.text }}</p>
      <p v-else-if="e.k === 'cut' && !onTerminal" class="chat-cut">Message shortened.</p>
      <p v-else-if="e.k === 'cut'" class="chat-cut">Shortened. Open in terminal for all of it. <button type="button" class="chat-open-terminal" @click="onTerminal()">Open in terminal</button></p>
      <button v-else-if="onTerminal" type="button" class="chat-open-terminal" @click="onTerminal()">Open in terminal</button>
    </template>
  </template>
</template>
