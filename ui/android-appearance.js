import { paintAppearance } from "./appearance.js";

export function installAndroidAppearance() {
  const root = document.documentElement;
  const appearance = window.moomuxAndroidAppearance;
  if (!appearance) return; // Older WebViews fall back to prefers-color-scheme.
  appearance.onmessage = ({ data }) => {
    if ((data !== "light" && data !== "dark") || root.dataset.androidTheme === data) return;
    root.dataset.androidTheme = data;
    paintAppearance();
  };
  appearance.postMessage("subscribe");
}
