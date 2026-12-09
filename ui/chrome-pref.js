// Reduce transparency: the shared glass-controls preference. chrome-boot.js (index.html head) applies it before first paint.
import { chromePreference } from "glass-controls";

// Earlier builds saved "true"; the shared preference saves "1".
try { if (localStorage.getItem("moomux.solidChrome") === "true") localStorage.setItem("moomux.solidChrome", "1"); } catch { /* Storage can be unavailable. */ }

export const solidChrome = chromePreference("moomux.solidChrome");
solidChrome.apply();
