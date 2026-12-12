<script setup>
import { onMounted, ref, useTemplateRef } from "vue";

const props = defineProps({ thumb: Object, save: Function });
const emit = defineEmits(["close"]);
const dialog = useTemplateRef("editor");
const canvas = useTemplateRef("canvas");
const image = new Image();
const ready = ref(false), saving = ref(false), error = ref("");
const marks = ref([]);
let drag, cursor;

onMounted(async () => {
  dialog.value.showModal();
  image.src = props.thumb.src;
  try {
    await image.decode();
    if (!canvas.value) return;
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h || w * h > 16_000_000 || Math.max(w, h) > 8192) throw Error();
    canvas.value.width = w;
    canvas.value.height = h;
    draw();
    ready.value = true;
  } catch {
    error.value = "Can’t mark up this image. Try a smaller PNG or JPEG.";
  }
});

// Keep image coordinates so rotation, scaling and the saved PNG agree.
function draw() {
  const c = canvas.value, ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(image, 0, 0);
  const unit = Math.max(2, Math.max(c.width, c.height) / 180);
  const red = "#df243b";
  ctx.lineJoin = "round";
  for (const [i, mark] of (drag ? [...marks.value, drag] : marks.value).entries()) {
    const { x, y, dx, dy } = mark;
    if (Math.abs(dx) > unit * 2 && Math.abs(dy) > unit * 2) {
      for (const [color, width] of [["white", 2], [red, 1]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = unit * width;
        ctx.strokeRect(x, y, dx, dy);
      }
    }
    const radius = unit * 4.6;
    const px = Math.max(radius, Math.min(c.width - radius, x));
    const py = Math.max(radius, Math.min(c.height - radius, y));
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, 2 * Math.PI);
    ctx.fillStyle = red;
    ctx.fill();
    ctx.strokeStyle = "white";
    ctx.lineWidth = unit * 0.65;
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.font = "bold " + unit * 5.4 + "px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), px, py, radius * 1.6);
  }
  if (cursor) {
    ctx.strokeStyle = red;
    ctx.lineWidth = unit;
    ctx.beginPath();
    ctx.arc(cursor.x, cursor.y, unit * 4.5, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function point(e) {
  const c = canvas.value, r = c.getBoundingClientRect();
  const fraction = n => Math.min(1, Math.max(0, n));
  return { x: c.width * fraction((e.clientX - r.left) / r.width), y: c.height * fraction((e.clientY - r.top) / r.height) };
}
function begin(e) {
  if (!ready.value || saving.value || drag || e.button !== 0) return;
  cursor = null;
  canvas.value.setPointerCapture(e.pointerId);
  drag = { ...point(e), pointer: e.pointerId };
  draw();
}
function move(e) {
  if (drag?.pointer !== e.pointerId) return;
  const p = point(e);
  drag.dx = p.x - drag.x;
  drag.dy = p.y - drag.y;
  draw();
}
function end(e) {
  if (drag?.pointer !== e.pointerId) return;
  if (e.type === "pointerup") {
    move(e);
    marks.value.push(drag);
  }
  drag = null;
  draw();
}
function key(e) {
  if (!ready.value || saving.value || drag) return;
  const c = canvas.value;
  const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!offsets[e.key] && ![" ", "Enter"].includes(e.key)) return;
  e.preventDefault();
  cursor ??= { x: c.width / 2, y: c.height / 2 };
  if (offsets[e.key]) {
    const [x, y] = offsets[e.key];
    cursor.x = Math.max(0, Math.min(c.width, cursor.x + c.width * x / 40));
    cursor.y = Math.max(0, Math.min(c.height, cursor.y + c.height * y / 40));
  } else marks.value.push({ ...cursor });
  draw();
}
async function save() {
  if (!marks.value.length || saving.value || drag) return;
  saving.value = true;
  error.value = "";
  try {
    cursor = null;
    draw();
    const png = await new Promise(resolve => canvas.value.toBlob(resolve, "image/png"));
    if (!png) throw Error("Couldn’t make a PNG.");
    const name = props.thumb.alt.replace(/\.[^.]+$/, "") + "-marked.png";
    await props.save(props.thumb, new File([png], name, { type: "image/png" }));
    emit("close");
  } catch (e) {
    error.value = "Couldn’t save the copy. " + String(e);
  } finally { saving.value = false; }
}
</script>

<template>
  <dialog ref="editor" class="chat-markup" aria-labelledby="markup-title" @cancel.prevent="!saving && $emit('close')" @click.stop>
    <h2 id="markup-title">Mark up screenshot</h2>
    <p id="markup-hint">Tap to number a spot. Drag to outline it.</p>
    <canvas ref="canvas" tabindex="0" aria-label="Screenshot. Move with arrow keys and press Enter to add a number."
      aria-describedby="markup-hint" :hidden="!ready" @pointerdown="begin" @pointermove="move" @pointerup="end"
      @pointercancel="end" @lostpointercapture="end" @keydown="key" @contextmenu.prevent></canvas>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else role="status"><strong v-if="marks.length">{{ marks.length === 1 ? "1 mark" : marks.length + " marks" }} · </strong>The original is already uploaded. The marked copy replaces it in your draft.</p>
    <div class="markup-actions">
      <button type="button" :disabled="saving" @click="$emit('close')">Cancel</button>
      <button type="button" :disabled="!marks.length || saving" @click="marks.pop(); draw()">Undo</button>
      <button type="button" :disabled="!marks.length || saving" @click="save">{{ saving ? "Saving…" : "Use in draft" }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.chat-markup { width: min(820px, 100% - 24px); box-sizing: border-box; padding: 16px; border: 1px solid var(--edge);
  border-radius: 18px; color: CanvasText; background: Canvas; max-height: 95dvh; overflow: auto }
.chat-markup::backdrop { background: #10182899 }
h2 { font-size: 18px; margin: 0 }
p { margin: 8px 0 14px; font-size: 14px; color: var(--muted); overflow-wrap: anywhere }
canvas { display: block; margin: auto; max-width: 100%; max-height: 58dvh; width: auto; height: auto;
  cursor: crosshair; touch-action: none; box-shadow: 0 0 0 1px var(--edge); user-select: none }
canvas[hidden] { display: none }
.markup-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 2px }
button { min-height: 44px; padding: 0 7px; cursor: pointer; font: inherit; font-size: 14px; font-weight: 500;
  color: light-dark(#1159b5, #8ab9ff); background: transparent; border-radius: 22px; border: 0 }
button:last-child { margin-left: auto; color: white; background: #145ec0; padding-inline: 12px }
@media (max-width: 340px) { button:last-child { width: 100%; order: -1 } }
button:disabled { opacity: .5; cursor: default }
</style>
