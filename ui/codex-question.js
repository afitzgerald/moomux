import { computed, ref, shallowRef } from "vue";
import { actionToken, lostReply } from "./chat-connection.js";

const text = (value, max) => typeof value === "string" && value.length <= max && !!value.trim();

function readQuestion(value) {
  const { header, question, options } = value || {};
  if (!text(question, 4096) || (header != null && header !== "" && !text(header, 256)) ||
      !Array.isArray(options) || !options.length || options.length > 8) return null;
  const labels = new Set(), tokens = new Set();
  for (const option of options) {
    const { label, description, token } = option || {};
    if (!text(label, 256) || !actionToken(token) || tokens.has(token) ||
        (description != null && description !== "" && !text(description, 1024))) return null;
    const shown = label.trim().replace(/\s+/gu, " ");
    if (labels.has(shown)) return null;
    labels.add(shown);
    tokens.add(token);
  }
  return { header, q: question, options };
}

// The read token belongs to the turn. The core checks the exact question
// again when a choice token comes back. Neither token is durable UI state.
export function codexQuestion(chat, eligible, write, refresh) {
  const offer = shallowRef(null);
  const panel = shallowRef(null);
  const failed = shallowRef(null);
  const note = ref("");
  const closed = ref(false);
  const answering = ref(false);
  let generation = 0, context = 0;

  function dismiss() {
    generation++;
    panel.value = null;
  }

  function verify(thread, token) {
    if (offer.value ? offer.value.thread === thread && offer.value.token === token : !token) return;
    if (token) closed.value = false;
    if (token && failed.value && (failed.value.thread !== thread || failed.value.token !== token)) {
      failed.value = null;
      note.value = "";
    }
    offer.value = token ? { thread, token } : null;
    dismiss();
  }

  function suspend() {
    context++;
    verify();
    if (answering.value) note.value = "Couldn’t confirm the answer.";
  }

  function reset() {
    suspend();
    failed.value = null;
    closed.value = false;
    note.value = "";
  }

  function canUse(check, request) {
    return check === generation && request === offer.value && eligible(request.thread);
  }

  async function open() {
    const request = offer.value;
    if (!request || panel.value || !eligible(request.thread)) return;
    const check = ++generation;
    panel.value = { loading: true };
    failed.value = null;
    note.value = "";
    const { thread, token } = request;
    let networkError = false;
    const value = await chat.action("OpenChatQuestion", { id: chat.id, thread, token }).catch(error => {
      networkError = lostReply(error);
      return null;
    });
    if (!canUse(check, request)) return;
    const question = readQuestion(value);
    if (!question) {
      verify();
      // The passive offer can cover a question that needs free text or
      // several answers. A later question may belong to the same turn.
      failed.value = request;
      note.value = networkError ? "Couldn’t check the question." : "Chat can’t show these choices. Answer in Codex.";
      refresh();
      return;
    }
    panel.value = {
      question: { ...question, options: question.options.map(({ label, description }) => ({ label, description })) },
      options: question.options.map(({ label, token }) => ({ label, run: () => answer(check, request, token) })),
    };
  }

  async function answer(check, request, token) {
    if (!canUse(check, request)) return;
    const { thread } = request;
    verify();
    const activeContext = context;
    answering.value = true;
    failed.value = request;
    note.value = "Checking whether the question closed…";
    try {
      let refused = false;
      const result = await write(thread, token).catch(error => {
        refused = !lostReply(error);
        return null;
      });
      if (context !== activeContext || failed.value !== request) return;
      const resolved = result?.resolved === true && result.unconfirmed == null && result.ok == null && !result.err;
      // Another device can replace this question without changing the
      // turn token. Check again fetches choices and never replays an answer.
      if (resolved) failed.value = null;
      closed.value = resolved && !offer.value;
      note.value = resolved ? "" : refused ? "Choice unavailable." : "Couldn’t confirm the answer.";
    } finally {
      answering.value = false;
    }
  }

  const controls = computed(() => ({
    open: offer.value && !panel.value && !answering.value ? open : null,
    retry: !!failed.value,
    panel: panel.value,
    note: closed.value ? "Question closed." : note.value,
    answering: answering.value,
    dismiss,
  }));
  return { controls, verify, suspend, reset };
}
