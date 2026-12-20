import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { android, desktop, ios } from "./platform-info.js";
import { attachmentPayload } from "./prepare-attachment.js";

// The mic beside a message or prompt box, shared by the chat and New session: the clip goes to the
// core's Transcribe and the words into the box at the cursor, to edit and send. The agent receives
// only text. A phone holds the mic to talk; a computer clicks it to start and again to stop.
// Call it from a component's setup. box() is the textarea; text() and write() read and replace its
// value; live() says whether the words may still land; say() shows an error ("" clears it) and
// setup() says what voice input is missing on the computer running the sessions.
export function useVoiceInput({ action, invoke, box, text, write, live, say, setup }) {
  const holdHint = "Hold the mic to talk, and let go to stop.";
  const recording = ref(false), busy = ref(false), status = ref("");
  const label = computed(() => desktop ? (recording.value ? "Click to stop" : "Click to talk") : "Hold to talk");
  const hint = desktop ? "Esc to cancel" : "‹ Slide to cancel";
  let talk = null;
  const micOff = t => t.stream?.getTracks().forEach(track => track.stop());
  // A tap under the finger as the mic starts and stops listening, as messaging apps do.
  // The Mac has no haptics.
  const buzz = kind => {
    if (android) window.moomuxAndroidHaptic?.postMessage(kind);
    else if (ios) invoke("haptic", { release: kind === "release" }).catch(() => {});
  };
  async function hold() {
    if (talk || busy.value) return;
    const t = talk = { chunks: [] };
    say("");
    try {
      // The microphone opens per hold, so it is off between clips; the first word may clip on a slow device.
      t.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      t.recorder = new MediaRecorder(t.stream);
    } catch (e) {
      micOff(t);
      talk = null;
      return say(e?.name === "NotAllowedError" ? `Microphone access is off. Allow it for Moomux in Settings, then ${desktop ? "click" : "hold"} the mic again.`
        : e?.name === "NotFoundError" ? "No microphone found." : `Can't record here: ${e?.message || e}`);
    }
    // Let go (or clicked again) before the microphone opened: a tap, or a permission prompt in between.
    if (t.released || !live()) {
      micOff(t);
      talk = null;
      if (!desktop && !t.cancelled) say(holdHint);
      return;
    }
    t.recorder.ondataavailable = event => t.chunks.push(event.data);
    t.recorder.onstop = () => { micOff(t); transcribe(t); };
    t.recorder.start();
    t.at = Date.now();
    buzz("press");
    recording.value = true;
    status.value = "Listening…";
    // The core stops a clip at 2 minutes.
    t.limit = setTimeout(letGo, 120000);
  }
  function letGo() {
    const t = talk;
    if (!t || t.released) return;
    t.released = true;
    clearTimeout(t.limit);
    if (t.at) { t.recorder.stop(); buzz("release"); }
  }
  // Slide left or Esc: the clip is dropped, nothing goes to Transcribe.
  function cancel() {
    const t = talk;
    if (!t || t.released) return;
    t.cancelled = true;
    letGo();
  }
  async function transcribe(t) {
    talk = null;
    recording.value = false;
    status.value = "";
    if (!live() || t.cancelled) return;
    if (!desktop && Date.now() - t.at < 300) return say(holdHint);
    busy.value = true;
    status.value = "Transcribing…";
    try {
      const { data } = await attachmentPayload(new File(t.chunks, "Voice clip", { type: t.recorder.mimeType }), false);
      const reply = await action("Transcribe", { data });
      if (reply?.code === "voice_setup") setupNote(String(reply.err || "").replace(/^Transcribe: /, ""));
      // Silence comes back as no text: nothing to insert, nothing to say.
      else insert(reply?.text || "");
    } catch (e) {
      if (live()) say(String(e).includes('unknown method "Transcribe"') ? "Voice input needs a newer moomux on the computer running your sessions."
        : String(e).replace(/^Transcribe: /, "The clip didn't transcribe: "));
    } finally {
      busy.value = false;
      status.value = "";
    }
  }
  // The core says what is missing on its computer and how to set it up there. An
  // older core says only what is missing: the README has the steps for each OS.
  function setupNote(note) {
    if (!live()) return;
    note = note.charAt(0).toUpperCase() + note.slice(1);
    if (/\n|https?:\/\//.test(note)) say(note);
    else setup(note);
  }
  async function insert(words) {
    words = words.trim();
    // Nothing said. An older core passes on whisper's notes for it, like [BLANK_AUDIO].
    if (!live() || /^(\[[^\]]*\]|\([^)]*\)|\s)*$/.test(words)) return;
    const el = box(), value = text();
    const at = el.selectionEnd ?? value.length;
    const before = value.slice(0, at), after = value.slice(at);
    const spaced = (/\S$/.test(before) ? " " : "") + words + (/^\S/.test(after) ? " " : "");
    write(before + spaced + after);
    await nextTick();
    el.selectionStart = el.selectionEnd = at + spaced.length;
  }
  // Esc cancels the recording before any agent interrupt, or a dialog's close, can take the key.
  const onKey = event => {
    if (event.key !== "Escape" || !talk || event.defaultPrevented) return;
    event.preventDefault();
    cancel();
  };
  // A computer: a click starts and a second click stops. Space and Enter on the
  // focused mic click it too. A phone holds. Pointer events cover touch; the capture keeps the release on the
  // mic when a finger slides off. No default, so focus and the keyboard stay put.
  let slideFrom = 0;
  const events = desktop ? { click: () => talk ? letGo() : hold() } : {
    pointerdown(event) {
      if (event.button) return;
      event.preventDefault();
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      slideFrom = event.clientX;
      hold();
    },
    // Sliding the finger left, as messaging apps do, drops the clip.
    pointermove(event) { if (talk && slideFrom - event.clientX > 80) cancel(); },
    pointerup: letGo,
    pointercancel: letGo,
    contextmenu: event => event.preventDefault(),
    keydown(event) {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) hold();
    },
    keyup(event) { if (event.key === " " || event.key === "Enter") letGo(); },
  };
  onMounted(() => document.addEventListener("keydown", onKey, true));
  onBeforeUnmount(() => {
    document.removeEventListener("keydown", onKey, true);
    letGo();
  });
  return { recording, busy, status, label, hint, events, cancel };
}
