// Reduce transparency: the shared glass-controls preference, with three levels (default, tinted, solid).
// chrome-boot.js (index.html head) applies it before first paint with the same key and fallback.
// Linux starts solid: WebKitGTK's backdrop blur is slow.
import { chromePreference } from "glass-controls";
import { ref } from "vue";

// Earlier builds saved "true"; the shared preference saves "1".
try { if (localStorage.getItem("moomux.solidChrome") === "true") localStorage.setItem("moomux.solidChrome", "1"); } catch { /* Storage can be unavailable. */ }

export const solidChrome = chromePreference("moomux.solidChrome", { fallback: "solid", fallbackPlatforms: ["Linux"] });
solidChrome.apply();

// The system's Reduce Transparency makes the chrome solid whatever the level above. WebKit has no
// media feature for it, so the Mac and iPhone bridge sets <html data-transparency="reduce">
// (src-tauri/src/reduce_transparency.m); Chromium reports it through the media query.
const media = matchMedia("(prefers-reduced-transparency: reduce)");
const systemReduces = () => document.documentElement.dataset.transparency === "reduce" || media.matches;
export const systemSolid = ref(systemReduces());
new MutationObserver(() => { systemSolid.value = systemReduces(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ["data-transparency"] });
media.addEventListener("change", () => { systemSolid.value = systemReduces(); });
