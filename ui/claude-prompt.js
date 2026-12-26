import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { store } from "./store.js";

// Claude can put the interrupted message back in its own input box. Read it
// only after Stop or a refused send. Never send keys or retry a submission.
export function usePendingPrompt({ id, action }, getThread, append, setAside) {
  const preview = shallowRef(null);
  const busy = ref(false);
  const notice = ref("");
  const supported = () => getThread() && store.snapshot.views?.[id]?.chat === "interactive";
  let live = true;
  onBeforeUnmount(() => { live = false; });

  async function check(afterStop = false) {
    if (!live || !supported()) return false;
    busy.value = true;
    notice.value = "";
    try {
      // The interrupt reply acknowledges the keystroke before the pane redraws.
      for (const delay of afterStop ? [250, 550, 900] : [0]) {
        if (delay) await new Promise(done => setTimeout(done, delay));
        if (!live || !supported()) return false;
        try {
          const result = await action("PendingPrompt", { id, transcript: getThread() });
          if (!live) return false;
          if (result?.token && result.text) {
            preview.value = result;
            return true;
          }
          if (!afterStop || delay === 900) {
            preview.value = null;
            return true;
          }
        } catch (error) {
          if (!afterStop || !String(error).includes("waiting for an idle Claude prompt")) throw error;
        }
      }
    } catch (error) {
      notice.value = String(error).includes("part of the prompt is hidden")
        ? "Part of this message is hidden. Chat can’t move it safely."
        : "Couldn’t check the unsent message.";
    } finally {
      busy.value = false;
    }
    return false;
  }

  async function recover(add) {
    const input = preview.value;
    if (!input || busy.value || !supported()) return;
    busy.value = true;
    notice.value = "";
    try {
      await action("PendingPrompt", { id, transcript: getThread(), token: input.token });
      preview.value = null;
      if (input.stash_only) return;
      // It has left Claude's box by now, so it is kept even if you have left the chat.
      if (add && live) append(input.text);
      else setAside(input);
    } catch {
      // A changed input needs a new decision. A lost reply is not permission
      // to clear twice. Keep the preview available if the input went away.
      preview.value = null;
      if (await check() && preview.value) {
        notice.value = preview.value.token === input.token
          ? "Couldn’t set this message aside. Try again."
          : "The message changed. Review it again.";
      } else if (!input.stash_only) setAside(input);
    } finally {
      busy.value = false;
    }
  }

  return { preview, busy, notice, supported, check, recover,
    blocked: computed(() => !!preview.value || busy.value) };
}
