<script setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from "vue";
import { patchLines } from "@afitzgerald/hunkwork-web";
import { canPrepareChatInput } from "../chat-source.js";
import { store } from "../store.js";
import { patchFiles } from "../desktop-changes-files.js";

// Both Changes readers hand us the same snapshot. Keep the original patch
// beside its quotes so a refresh can never silently retarget a comment.
const props = defineProps({ session: Object, result: Object, current: String, check: Function });
const emit = defineEmits(["finish"]);
const editor = useTemplateRef("editor");
const host = store.host;
const target = props.session.id;
const files = computed(() => patchFiles(props.result).filter(f => f.patch && !f.raw && !f.binary));
const path = ref("");
const file = computed(() => files.value.find(f => f.path === path.value));
const lines = computed(() => file.value ? patchLines(file.value.patch) : []);
const selected = ref(new Set());
const text = ref("");
const notes = shallowRef([]);
const stale = ref(false), error = ref(""), busy = ref(false);
const ready = computed(() => selected.value.size && text.value.trim());
const noteCount = computed(() => notes.value.length + (ready.value ? 1 : 0));
const dirty = computed(() => selected.value.size || text.value.trim());
const revision = computed(() => props.result.revision);
const base = computed(() => props.result.base_commit || props.result.commit || props.result.base);
const label = computed(() => revision.value ? "Revision " + revision.value.slice(0, 12)
  : "Working tree" + (base.value ? " vs " + base.value.slice(0, 12) : ""));
const valid = () => store.host === host && store.online && !store.switching && store.selected === target
  && store.snapshot.sessions.some(s => s.id === target && canPrepareChatInput(s))
  && !!store.snapshot.views?.[target]?.state && store.snapshot.views[target].state !== "parked";

function open() {
  if (!dirty.value) path.value = files.value.find(f => f.path === props.current)?.path || files.value[0].path;
  stale.value = false;
  error.value = "";
  editor.value.showModal();
}
const kind = line => line.type === "removed" ? "Removed" : line.type === "added" ? "Added" : "Context";
const mark = line => line.type === "removed" ? "-" : line.type === "added" ? "+" : " ";
function toggle(line) {
  if (selected.value.has(line.id)) selected.value.delete(line.id);
  else selected.value.add(line.id);
}
function save() {
  const rows = lines.value.filter(l => selected.value.has(l.id));
  const quote = rows.map(l => "> " + (l.type === "removed" ? "old " + l.left : "new " + l.right) + " " + mark(l) + l.text);
  notes.value = [...notes.value, { file: file.value, rows, comment: text.value.trim(), quote: quote.join("\n") }];
  selected.value.clear();
  text.value = "";
}
function remove(index) {
  notes.value = notes.value.filter((_, i) => i !== index);
}
function edit(index) {
  const note = notes.value[index];
  path.value = note.file.path;
  selected.value = new Set(note.rows.map(l => l.id));
  text.value = note.comment;
  remove(index);
}
watch([notes, text, () => selected.value.size], () => { stale.value = false; error.value = ""; }, { flush: "sync" });

async function finish() {
  if (busy.value || !valid()) return;
  if (ready.value) save();
  if (!notes.value.length || dirty.value) return;
  const sheet = editor.value;
  busy.value = true;
  try {
    if (!revision.value && !stale.value) {
      const next = await props.check().catch(() => null);
      if (!sheet.open || !valid()) return;
      const current = next?.ok !== false && next ? patchFiles(next) : [];
      if (notes.value.some(n => !current.some(f => f.path === n.file.path && f.patch === n.file.patch))) {
        stale.value = true;
        return;
      }
    }
    const title = stale.value ? "Earlier changes (check against the current files)" : "Review";
    const draft = [title + " · " + label.value, ...notes.value.map(n => n.file.path + "\n" + n.quote + "\n" + n.comment)].join("\n\n");
    if (!await store.forms.reviewInChat(host, target, draft)) {
      error.value = "Return to this session to add your notes.";
      return;
    }
    sheet.close();
    notes.value = [];
    emit("finish");
  } catch {
    error.value = "Couldn’t open the draft. Your notes are still here.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <button v-if="valid() && files.length" class="review-entry" type="button" @click="open">Review in chat{{ notes.length ? ' (' + notes.length + ')' : '' }}</button>
  <Teleport to="body">
    <dialog ref="editor" aria-label="Review in chat" class="review-notes" @keydown.stop @cancel="busy && $event.preventDefault()">
      <h2>Review in chat</h2>
      <p>{{ label }} · Review your draft in chat before sending.</p>
      <section v-if="notes.length" aria-label="Saved notes">
        <p role="status">{{ notes.length === 1 ? "1 note" : notes.length + " notes" }} saved in this review</p>
        <div v-for="(n, i) in notes" :key="i" class="saved">
          <button type="button" :disabled="!!dirty || busy" @click="edit(i)">{{ n.file.path }} · {{ n.comment }}</button>
          <button type="button" :disabled="busy" :aria-label="'Remove note ' + (i+1)" @click="remove(i)">Remove</button>
        </div>
      </section>
      <div class="file-select"><select aria-label="Changed file" v-model="path" :disabled="!!selected.size || busy">
        <option v-for="f in files" :key="f.path" :value="f.path">{{ f.path }}</option>
      </select></div>
      <div v-if="selected.size" class="selection">
        <p>{{ selected.size === 1 ? "1 line selected" : selected.size + " lines selected" }}</p>
        <button type="button" :disabled="busy" @click="selected.clear()">Clear selection</button>
      </div>
      <p v-else>Select one or more lines, then write a note.</p>
      <div class="patch" :key="path">
        <template v-for="l in lines" :key="l.id">
          <code v-if="l.type === 'range'">{{ l.text }}</code>
          <button v-else-if="l.right || l.left" type="button" :class="l.type" :disabled="busy"
            :aria-label="kind(l) + ' line ' + (l.right || l.left) + ' ' + l.text"
            :aria-pressed="selected.has(l.id)" @click="toggle(l)">
            <span>{{ l.right || l.left }}</span><code>{{ mark(l) }}{{ l.text }}</code><b v-if="selected.has(l.id)" aria-hidden="true">✓</b>
          </button>
        </template>
      </div>
      <textarea v-model="text" rows="2" :disabled="busy" aria-label="Review note" placeholder="What should change?"></textarea>
      <p v-if="!valid()" role="alert">Return to this session before adding notes.</p>
      <p v-else-if="stale" role="alert">The patch changed or couldn’t be checked. Use the lines you selected earlier?</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="editor.close()">Back</button>
        <button type="button" :disabled="!ready || busy" @click="save">Save &amp; add another</button>
        <button type="button" :disabled="busy || !valid() || (dirty ? !ready : !notes.length)" @click="finish">
          {{ busy ? "Checking…" : stale ? "Use saved lines" : noteCount > 1 ? `Add ${noteCount} notes to draft` : "Add to draft" }}
        </button>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.review-entry { display: block; flex-shrink: 0; color: light-dark(#1159b5,#8ab9ff); font: inherit; font-weight: 600;
  border: 0; background: transparent; min-height: 44px; padding-inline: 8px; cursor: pointer; margin-inline: auto }
.review-notes { width: min(700px, 100% - 20px); padding: 16px; box-sizing: border-box; color: CanvasText;
  background: Canvas; border: 1px solid var(--edge); border-radius: 18px; max-height: 92dvh; overflow: auto }
.review-notes::backdrop { background: #10182880 }
.review-notes[open] { display: flex; flex-direction: column; gap: 10px }
h2 { font-size: 18px; margin: 0 }
p { font-size: 14px; color: var(--muted); margin: 0; line-height: 1.4 }
p[role=alert] { color: light-dark(#974304, #ffc080) }
select, textarea { width: 100%; padding: 10px; font: inherit; font-size: 16px; border-radius: 10px; background: Canvas;
  border: 1px solid var(--edge); box-sizing: border-box; color: inherit; min-height: 44px }
select { appearance: none; padding-right: 30px; font-weight: 500; min-height: 44px; cursor: pointer }
.file-select { display: grid; position: relative; flex: none }
.file-select::after { content: "⌄"; position: absolute; right: 12px; top: 8px; font-size: 17px; pointer-events: none }
textarea { resize: vertical; flex: none }
section { max-height: 18dvh; overflow: auto; min-height: 44px }
button { font: inherit; min-height: 44px; background: transparent; color: light-dark(#1159b5,#8ab9ff);
  border: 0; padding: 0 8px; cursor: pointer; font-size: 14px }
button:disabled { opacity: .48; cursor: default }
.patch { min-height: 110px; max-height: 40dvh; overflow: auto; border: 1px solid var(--edge); border-radius: 10px }
.patch > code { display: block; padding: 6px 10px; font-size: 12px; color: var(--muted) }
.patch button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border-top: 1px solid var(--edge);
  border-radius: 0; color: CanvasText; font-size: 13px; padding: 6px }
.patch button span { min-width: 28px; text-align: center; color: var(--muted) }
code { white-space: pre-wrap; overflow-wrap: anywhere }
.patch .removed { background: color-mix(in srgb, #e35148 13%, Canvas) }
.patch .added { background: color-mix(in srgb, #41b379 15%, Canvas) }
.patch button[aria-pressed=true] { box-shadow: inset 0 0 0 2px AccentColor; background: color-mix(in srgb, AccentColor 13%, Canvas) }
.patch b { margin-left: auto; padding: 0 6px; color: light-dark(#1159b5,#8ab9ff) }
.patch button[aria-pressed=true] span { font-weight: 700; color: light-dark(#1159b5,#8ab9ff) }
.selection { justify-content: space-between }
.actions, .saved, .selection { flex: none; display: flex; align-items: center; gap: 4px; flex-wrap: wrap }
@media (max-width: 440px) {
  .actions { justify-content: space-between }
  .actions button:last-child { width: 100% }
}
.actions button:last-child { margin-left: auto; background: #145ec0; color: white; border-radius: 22px; padding: 0 13px }
.saved button:first-child { text-align: left; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
</style>
