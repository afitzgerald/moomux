import { createApp } from "vue";
import RecentMessages from "./RecentMessages.vue";

export function mountRecentMessages(root, getPane) {
  return createApp(RecentMessages, { getPane }).mount(root);
}
