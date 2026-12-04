// Settings → Appearance: System (default), Light or Dark, per device.
// The CSS uses light-dark(), which follows the root color-scheme. Script that
// picks colors itself reads isDark() and repaints on "moomux-appearance".
const key = "appearance";
const system = matchMedia("(prefers-color-scheme: dark)");

export function appearanceSetting() {
  const saved = localStorage.getItem(key);
  return saved === "light" || saved === "dark" ? saved : "system";
}

export function isDark() {
  const chosen = appearanceSetting();
  if (chosen !== "system") return chosen === "dark";
  // Android WebView does not track the system, so MainActivity reports it.
  const native = document.documentElement.dataset.androidTheme;
  return native ? native === "dark" : system.matches;
}

export function paintAppearance() {
  const chosen = appearanceSetting();
  const root = document.documentElement;
  root.style.colorScheme = chosen !== "system" ? chosen : root.dataset.androidTheme || "";
  window.dispatchEvent(new Event("moomux-appearance"));
}

// Native chrome follows too: the window theme on Mac, Windows and Ubuntu, the
// window style on iPhone (status bar, keyboard), the system bars on Android.
// Native chrome starts out following the system, so launch tells it only a choice.
export function applyAppearance(changed = false) {
  const mode = appearanceSetting();
  if (changed || mode !== "system") notifyNative(mode);
  paintAppearance();
}

function notifyNative(mode) {
  window.__TAURI__?.core.invoke("set_appearance", { mode }).catch(() => {});
  window.moomuxAndroidAppearance?.postMessage(mode);
}

export function setAppearance(mode) {
  localStorage.setItem(key, mode);
  applyAppearance(true);
}

system.addEventListener("change", () => window.dispatchEvent(new Event("moomux-appearance")));
