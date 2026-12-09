<script setup>
import { computed, ref } from "vue";
import { renderPatch } from "@afitzgerald/hunkwork-web";

// The "Show N unchanged lines" control for one gap. Hunkwork owns the rows; expanded rows go in
// as hunkwork markup just before the button, inside the host section that DiffFile placed.
const { file, gap, index, host, load, guard, historical } = defineProps({
  file: { type: Object, required: true }, index: { type: Number, required: true }, gap: { type: Object, required: true },
  host: { type: Element, required: true }, load: { type: Function, required: true },
  guard: Function, historical: Boolean,
});
const button = ref(null);
const shown = ref(0);
const total = ref(gap.count);
const busy = ref(false);
const message = ref("");
const label = computed(() => {
  const n = total.value === null ? null : Math.min(100, total.value - shown.value);
  return n === null ? "Show unchanged lines below" : `Show ${n} unchanged ${n === 1 ? "line" : "lines"}`;
});

async function expand() {
  const sameReview = guard?.(file);
  const current = () => host.closest("dialog")?.open && (!sameReview || sameReview());
  busy.value = true;
  try {
    const context = await load();
    if (!current()) return;
    const { expansion, left } = context ?? {};
    if (!expansion) {
      message.value = historical ? "Revision no longer matches this patch." : "Worktree no longer matches this patch.";
      return;
    }
    total.value = expansion.gaps[index].count;
    const count = Math.min(100, total.value - shown.value);
    if (!count) {
      message.value = "No more unchanged lines.";
      return;
    }
    const rows = Array.from({ length: count }, (_, i) => {
      const right = gap.first + shown.value + i;
      const leftLine = right + gap.offset;
      const text = expansion.lines[right - 1];
      if (left && left[leftLine - 1] !== text) throw Error("Context does not match both sides.");
      return [{ id: -right, type: "context", left: leftLine, right, text }];
    });
    button.value.insertAdjacentHTML("beforebegin", renderPatch(file, { rows, context: expansion.lines }));
    shown.value += count;
  } catch {
    if (current()) message.value = "Context unavailable.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Teleport :to="host">
    <template v-if="message">{{ message }}</template>
    <button v-else-if="total === null || shown < total" ref="button" :disabled="busy" @click="expand">{{ label }}</button>
  </Teleport>
</template>
