// Loaded from <head>, before the page paints: the platform classes pick the whole layout,
// and app.js runs only after Android's WebView has already painted the parsed page.
import { android, desktop, ios, macDesktop } from "./platform-info.js";

const root = document.documentElement;
// The desktop styles keep their original selector; AppKit-only layout is gated separately.
root.classList.toggle("mac-settings", desktop);
root.classList.toggle("mac-desktop", macDesktop);
// The shared phone styles use the original .ios selector.
root.classList.toggle("ios", ios || android);
