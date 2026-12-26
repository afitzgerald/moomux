import { computed, ref } from "vue";

// Whether the code in replies wraps, for every block at once: what the reader last chose, or else only
// on a narrow touch screen, where scrolling sideways inside a chat gets in the way of a swipe.
const key = "chatWrapCode";
const narrow = matchMedia("(pointer: coarse) and (max-width: 480px)");
export const narrowScreen = ref(narrow.matches);
narrow.addEventListener("change", () => { narrowScreen.value = narrow.matches; });
const chosen = ref(localStorage.getItem(key));

export const wrapCode = computed({
  get: () => chosen.value ? chosen.value === "true" : narrowScreen.value,
  set(on) {
    chosen.value = String(on);
    try { localStorage.setItem(key, chosen.value); } catch { /* Storage can be unavailable. */ }
  },
});
