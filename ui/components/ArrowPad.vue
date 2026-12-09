<template>
  <div ref="pad" class="arrow-pad" hidden role="group" aria-label="Terminal arrow pad"
    @mousedown.prevent @touchstart.prevent @touchend.prevent>
    <button ref="grip" class="arrow-pad-grip" aria-label="Move Arrow Pad" :title="gripHelp" :aria-description="gripHelp"
      @pointerdown="gripDown" @pointermove="gripMove" @pointerup="gripUp" @lostpointercapture="drag = null"
      @keydown="gripKey" @click="gripClick"></button>
    <button v-for="[key, label, icon] in keys" :key="key" :aria-label="label" :data-key="key"
      @pointerdown="tileDown($event, key)" @pointermove="tileMove" @pointerup="tileUp" @pointercancel="tileUp" @lostpointercapture="tileUp"
      @click="event => { if (event.detail === 0) press(key); }">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"
        stroke-linecap="round" stroke-linejoin="round" v-html="icon"></svg>
    </button>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";

// The terminal pane owns the pad's position and visibility; installArrowPad (arrow-pad.js) drives it through the exposed methods.
const props = defineProps({ host: Object, press: Function, repeat: Function, stop: Function });
const positionKey = "arrowPadOffset";
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const clamp = (value, max) => Math.min(Math.max(0, value), Math.max(0, max));
const keys = [
  ["Backspace", "Backspace", '<path d="M9 5h12v14H9l-7-7z M11 9l6 6m0-6-6 6"/>'],
  ["ArrowUp", "Up Arrow", '<path fill="currentColor" d="m12 5 8 13H4z"/>'],
  ["ClearLine", "Clear Line", '<path d="m4 13 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-7 7H9z M8 9l8 7m-6 5h7m3 0h2"/>'],
  ["ArrowLeft", "Left Arrow", '<path fill="currentColor" d="m5 12 13-8v16z"/>'],
  ["Enter", "Return", '<path d="M21 5v8H4m6-6-6 6 6 6"/>'],
  ["ArrowRight", "Right Arrow", '<path fill="currentColor" d="m19 12-13 8V4z"/>'],
  ["ArrowDown", "Down Arrow", '<path fill="currentColor" d="m12 19-8-13h16z"/>'],
];
const gripHelp = "Drag or use arrow keys to move. Tap or press Enter to reset position.";
const pad = ref(), grip = ref();
const { host } = props;
let offset = [0, 0], drag, keyPointer, observer;
const landscape = matchMedia("(orientation: landscape) and (max-height: 480px)");
const bottomGap = () => host.clientHeight < 220 ? 4 : 12;
function base() {
  return [(host.clientWidth - pad.value.offsetWidth) / 2, host.clientHeight - pad.value.offsetHeight - bottomGap()];
}
function layout() {
  const el = pad.value;
  if (el.hidden) return;
  const height = Math.max(0, host.clientHeight - bottomGap());
  const compact = landscape.matches && document.documentElement.classList.contains("docked-keyboard") && height < 172;
  el.classList.toggle("compact", compact);
  el.style.setProperty("--pad-available-height", `${height}px`);
  el.style.setProperty("--pad-scale", Math.min(1, host.clientWidth / 196, height / 220));
  const [x, y] = base();
  el.style.left = clamp(x + offset[0], host.clientWidth - el.offsetWidth) + "px";
  el.style.top = clamp(y + offset[1], host.clientHeight - el.offsetHeight) + "px";
}
function move(left, top) {
  const [x, y] = base();
  offset = [clamp(left, host.clientWidth - pad.value.offsetWidth) - x, clamp(top, host.clientHeight - pad.value.offsetHeight) - y];
  layout();
}
function save() {
  try { localStorage.setItem(positionKey, JSON.stringify(offset)); } catch { /* storage may be disabled */ }
}
function gripDown(event) {
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  grip.value.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: pad.value.offsetLeft, top: pad.value.offsetTop, moved: false };
}
function gripMove(event) {
  if (event.pointerId !== drag?.id) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (Math.hypot(dx, dy) > 3) drag.moved = true;
  if (drag.moved) move(drag.left + dx, drag.top + dy);
}
function gripUp(event) {
  if (event.pointerId !== drag?.id) return;
  if (!drag.moved) { offset = [0, 0]; layout(); }
  drag = null;
  save();
}
function gripKey(event) {
  const delta = directions[event.key];
  if (!delta) return;
  event.preventDefault();
  move(pad.value.offsetLeft + 16 * delta[0], pad.value.offsetTop + 16 * delta[1]);
  save();
}
function gripClick(event) {
  if (event.detail === 0) { offset = [0, 0]; layout(); save(); }
}
function tileDown(event, key) {
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  keyPointer = event.pointerId;
  props.repeat(key);
}
function tileMove(event) {
  if (event.pointerId !== keyPointer) return;
  const rect = event.currentTarget.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) {
    keyPointer = null;
    props.stop();
  }
}
function tileUp(event) {
  if (event.pointerId === keyPointer) { keyPointer = null; props.stop(); }
}
onMounted(() => {
  observer = new ResizeObserver(layout);
  observer.observe(host);
});
onBeforeUnmount(() => observer.disconnect());

function close() {
  keyPointer = null;
  drag = null;
  props.stop();
  pad.value.hidden = true;
}
function open() {
  try {
    const value = JSON.parse(localStorage.getItem(positionKey));
    if (Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)) offset = value;
  } catch { /* use current position */ }
  pad.value.hidden = false;
  layout();
}
defineExpose({ close, open, isOpen: () => !pad.value.hidden });
</script>
