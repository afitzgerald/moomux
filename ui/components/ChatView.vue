<script setup>
import { useTemplateRef } from "vue";
import { store } from "../store.js";
import ClaudeChat from "./ClaudeChat.vue";
import CodexReader from "./CodexReader.vue";
import ChatWaiting from "./ChatWaiting.vue";

// A conversation replaces Terminal. The read-only reader keeps it attached.
// Both use the same transcript and link handler. The header expects #chat to stay mounted.
const session = useTemplateRef("session");
store.forms.appendReview = text => session.value.appendDraft(text);

// The Mac's right-click menu offers Open Link, which would load the page in the app.
const contextmenu = event => { if (event.target.closest?.("a[href]")) event.preventDefault(); };
// A click in the chat puts the cursor in the message box, so typing needs
// no aim. Links, controls and the menu keep their click, and a drag that
// selected text keeps it. On a touch screen focus raises the keyboard over
// the chat, so only a tap on empty space does.
// Every link in the chat (Markdown in messages and plans, and the links calls
// made) opens in the system browser, never in the app's webview.
function click(event) {
  const t = event.target;
  const a = t.closest("a[href]");
  if (a) {
    event.preventDefault();
    Promise.resolve(store.openChatLink(a.href)).catch(() => {});
    return;
  }
  if (t.closest("a, button, input, textarea, select, summary, img, [tabindex], .chat-menu") || !getSelection().isCollapsed) return;
  if (matchMedia("(pointer: coarse)").matches && !t.matches("#chat, .chat-scroll, .chat-list, .chat-sent, .chat-foot, .chat-compose")) return;
  session.value?.focus();
}
</script>

<template>
  <div id="chat" :hidden="!store.chat && !store.codexReader" :class="{ alongside: store.codexReader && !store.chat }" @click="click" @contextmenu="contextmenu">
    <ChatWaiting v-if="store.chat" :key="`waiting|${store.chat.host}|${store.chat.id}`" :chat="store.chat" />
    <ClaudeChat v-if="store.chat" :key="`${store.chat.host}|${store.chat.id}`" ref="session" :chat="store.chat" />
    <CodexReader v-else-if="store.codexReader" @close="store.codexReader = false" />
  </div>
</template>
