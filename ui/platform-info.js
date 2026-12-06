// Which app the page runs in. platform.js sets the layout classes from it; the modules branch on it.
export const desktop = !!window.moomuxDesktop;
export const macDesktop = desktop && /\bMacintosh\b/.test(navigator.userAgent);
export const ubuntuDesktop = desktop && /\bLinux\b/.test(navigator.userAgent);
// iPadOS reports a Mac user agent; its touch points give it away.
export const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const android = !desktop && /\bAndroid\b/i.test(navigator.userAgent);
