import { createApp } from "vue";
import ComputersView from "./ComputersView.vue";

export function mountComputers(root, policy, service) {
  return createApp(ComputersView, { policy, service }).mount(root);
}
