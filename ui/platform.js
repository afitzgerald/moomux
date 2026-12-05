// Loaded from <head>, before the page paints: the platform classes pick the whole layout,
// and app.js runs only after Android's WebView has already painted the parsed page.
const root = document.documentElement;
const desktop = !!window.moomuxDesktop;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = !desktop && /\bAndroid\b/i.test(navigator.userAgent);
// The desktop styles keep their original selector; AppKit-only layout is gated separately.
root.classList.toggle("mac-settings", desktop);
root.classList.toggle("mac-desktop", desktop && /\bMacintosh\b/.test(navigator.userAgent));
// The shared phone styles use the original .ios selector.
root.classList.toggle("ios", ios || android);
