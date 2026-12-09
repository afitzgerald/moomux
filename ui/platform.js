// Which client this page runs in. App.vue reads it while rendering, before app.js runs.
import { android, desktop, ios, macDesktop, ubuntuDesktop } from "./platform-info.js";

export { android, desktop, ios, macDesktop, ubuntuDesktop };
export const phoneClient = (ios && !desktop) || android;
// The iPhone and Android list has its own toolbar (Sidebar.vue); an iPad keeps the sidebar.
export const phoneListToolbar = android || (ios && !desktop && /iPhone|iPod/.test(navigator.userAgent));

// The platform classes pick the whole layout. Vue renders nothing until this module has run.
const root = document.documentElement;
// The desktop styles keep their original selector; AppKit-only layout is gated separately.
root.classList.toggle("mac-settings", desktop);
root.classList.toggle("mac-desktop", macDesktop);
// The shared phone styles use the original .ios selector.
root.classList.toggle("ios", ios || android);
