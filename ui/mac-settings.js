import { shallowReactive } from "vue";

export const autofocusNewSession = () => localStorage.getItem("autoFocusNewSession") !== "false";
export const mergeRightLinks = () => localStorage.getItem("mergeRightLinks") === "true";
export const usesExternalDiffShortcut = () => localStorage.getItem("externalDiffShortcut") === "true";

// What app.js supplies to the Settings components (they load before app.js runs).
// CSS-carrying modules come through here so the bundle keeps app.js's CSS order.
// `open` is set by SettingsSheet.
export const settingsHooks = shallowReactive({});

export function installDesktopSettings(hooks) {
  Object.assign(settingsHooks, hooks);
  return () => settingsHooks.open();
}
