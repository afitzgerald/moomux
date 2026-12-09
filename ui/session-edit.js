import "./iphone-editing.css";
import { api, options } from "./components/SessionEditSheet.vue";

export function installSessionEdit(opts) {
  options.value = opts;
  return api;
}
