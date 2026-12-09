import { createApp } from "vue";
import RecentMessages from "./RecentMessages.vue";

export function mountRecentMessages(root, getPane, terminalContainer) {
  return createApp(RecentMessages, { getPane, terminalContainer }).mount(root);
}
