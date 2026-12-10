// Which client this page runs in. App.vue reads it while rendering, before app.js runs.
import { android, desktop, ios, macDesktop, ubuntuDesktop } from "./platform-info.js";

export { android, desktop, ios, macDesktop, ubuntuDesktop };
export const phoneClient = (ios && !desktop) || android;
// The iPhone and Android list has its own toolbar (Sidebar.vue); an iPad keeps the sidebar.
export const phoneListToolbar = android || (ios && !desktop && /iPhone|iPod/.test(navigator.userAgent));
// Where this device's own core runs, for messages about it. Windows keeps its core in WSL.
export const localCorePlace = macDesktop ? "on this Mac" : window.moomuxWslCore && !window.moomuxLocalSocket ? "in WSL" : "on this computer";

// The platform classes pick the whole layout. Vue renders nothing until this module has run.
const root = document.documentElement;
// The desktop styles keep their original selector; AppKit-only layout is gated separately.
root.classList.toggle("mac-settings", desktop);
root.classList.toggle("mac-desktop", macDesktop);
// Desktop selects open the glass popover (glass-controls select.css); phones use the app's sheet.
root.classList.toggle("glass-selects", desktop);
// The shared phone styles use the original .ios selector; .android marks what WebView there lacks (the native switch).
root.classList.toggle("ios", ios || android);
root.classList.toggle("android", android);
// iOS chrome follows the system text size (glass-controls Dynamic Type). The Mac's body style is 13px, so it stays off there.
if (ios && !desktop) root.dataset.chromeType = "dynamic";
