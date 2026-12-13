import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { store } from "./store.js";
import { lostReply } from "./chat-connection.js";

// Adapt Codex snapshots to the same transcript frames as a live chat. Only
// this open view remembers a manual choice. The core checks it on every read.
export function useCodexMessages(chat, feed, transcript) {
  const notice = shallowRef({ text: "Opening chat…" });
  const status = ref("");
  const connecting = ref(false);
  const choices = shallowRef([]);
  const selected = shallowRef(null);
  let live = true, thread, timer, previous;
  const current = () => live && store.chat === chat && store.host === chat.host && !store.switching &&
    store.selected === chat.id && store.snapshot.sessions?.find(s => s.id === chat.id)?.agent === "codex";

  function clearMessages() {
    previous = undefined;
    feed.list.splice(0);
  }

  function select(choice) {
    if (connecting.value) return;
    clearMessages();
    thread = undefined;
    selected.value = choice;
    choices.value = [];
    notice.value = { text: "Opening chat…" };
    return update();
  }

  // A different thread needs a deliberate action, even after a visibility
  // change. A refresh or a restored connection cannot accept it for the user.
  function connect() {
    if (notice.value?.action) return select(null);
    return update();
  }

  async function update() {
    if (connecting.value || !current() || document.hidden) return;
    clearTimeout(timer);
    connecting.value = true;
    const requested = selected.value?.thread;
    try {
      const args = { id: chat.id, allow_choices: true };
      if (requested) args.choice = requested;
      const page = await chat.action("CodexMessages", args);
      if (!current()) return;
      if (requested && page?.thread !== requested) throw Error("choice unavailable");
      if (!page?.thread && Array.isArray(page?.choices) && page.choices.length) {
        clearMessages();
        choices.value = page.choices;
        const single = page.choices.length === 1;
        notice.value = {
          title: single ? "Is this your conversation?" : "Choose a conversation",
          text: single ? "Select this chat to read it here." : "These conversations are active in this folder.",
          retry: true, secondary: true, action: "Refresh list",
        };
        return;
      }
      if (!page?.thread || !Array.isArray(page.items)) throw Error();
      if (thread && thread !== page.thread) {
        clearMessages();
        notice.value = { title: "The conversation changed", text: "Open the new conversation for this session?",
          retry: true, action: "Open conversation" };
        return;
      }
      thread = page.thread;
      // Ignore tool and action fields in a read-only snapshot.
      const items = page.items.filter(m => ["user", "assistant"].includes(m.role) && typeof m.text === "string")
        .map(({ id, role, text, cut }) => ({ id, kind: "text", role, text, cut: !!cut }));
      status.value = page.more ? "Read only · Recent messages" : "Read only";
      notice.value = items.length ? null : { title: "No messages yet", text: "Messages will appear here as Codex saves them.", retry: true };
      if (!items.length) clearMessages();
      const more = !!page.more;
      if (items.length && (!previous || more !== previous.more || items.length !== previous.items.length ||
          items.some((item, i) => {
            const old = previous.items[i];
            return item.id !== old.id || item.role !== old.role || item.text !== old.text || item.cut !== old.cut;
          }))) {
        await nextTick();
        if (!current()) return;
        await transcript.value.apply({ reset: true, transcript: "codex:" + thread, items, more });
      }
      previous = { items, more };
      if (current()) timer = setTimeout(update, 8000);
    } catch (e) {
      if (!current()) return;
      const error = String(e);
      // A dropped read tells us nothing about identity. Keep the last verified
      // page and its scroll position. Verification failures still clear it below.
      const unverified = /unavailable|no longer available|cannot verify|no saved Codex|no live Codex/i.test(error);
      if (!unverified && previous?.items.length && (lostReply(error) || /connection refused|network is unreachable/i.test(error))) {
        status.value = "Read only · Reconnecting…";
        timer = setTimeout(update, 3000);
        return;
      }
      clearMessages();
      choices.value = [];
      if (error.includes("unknown method")) {
        notice.value = { title: "Update required", text: "Update Moomux on the computer running Codex to read this chat." };
      } else if (requested && unverified) {
        notice.value = { title: "Conversation no longer available", text: "Check which conversations are still active in this folder.",
          retry: true, action: "Check conversations" };
      } else if (error.includes("show /status in Codex")) {
        notice.value = { title: "Can’t confirm this chat", text: "Update Moomux on the computer running Codex to choose a conversation here.", retry: true };
      } else if (error.includes("no live Codex")) {
        notice.value = { title: "Waiting for Codex", text: "Chat will open when Codex starts.", retry: true };
        timer = setTimeout(update, 3000);
      } else {
        notice.value = {
          title: "Can’t open this chat",
          text: error.includes("no saved Codex thread") || error.includes("cannot verify")
            ? "Moomux can’t tell which conversation belongs to this session."
            : "Couldn’t load messages from this computer. Check the connection and try again.",
          retry: true,
        };
      }
    } finally { connecting.value = false; }
  }

  function visibility() {
    clearTimeout(timer);
    if (!document.hidden && !notice.value?.action) update();
  }
  onMounted(() => {
    document.addEventListener("visibilitychange", visibility);
    update();
  });
  onBeforeUnmount(() => {
    live = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", visibility);
  });
  return { notice, status, connecting, connect, choices, selected, select };
}
