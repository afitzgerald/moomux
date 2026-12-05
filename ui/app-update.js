import { version } from "../src-tauri/tauri.conf.json";

const releases = "https://api.github.com/repos/afitzgerald/moomux-tauri/releases";

// Desktops and Android. `open` shows a page in the browser. Any failure (offline, 404, odd JSON) shows nothing.
export async function checkAppUpdate(open, mac, android = false, notice = document.getElementById("mac-app-update")) {
  try {
    // Only the Mac release is marked latest, so Android reads the list for its newest android-v release.
    const reply = await fetch(android ? `${releases}?per_page=30` : `${releases}/latest`, { headers: { Accept: "application/vnd.github+json" } });
    const body = reply.ok && (await reply.json());
    const tag = android ? body?.find?.(release => /^android-v/.test(release?.tag_name))?.tag_name : body?.tag_name;
    // tools/release.sh tags the Mac release mac-vX.Y.Z and marks only it latest.
    const latest = typeof tag === "string" && /^(mac-|android-)?v?\d{1,9}(\.\d{1,9}){1,3}$/.test(tag) ? tag.replace(/^(mac-|android-)?v?/, "") : "";
    if (!latest || latest.localeCompare(version, "en", { numeric: true }) <= 0) return;
    notice.querySelector("summary").textContent = `Moomux update available: ${version} → ${latest}`;
    // The app cannot tell a Homebrew install from a DMG one, so it offers both.
    // Windows and Ubuntu installers ship on the matching desktop-v release.
    const release = mac || android ? tag : tag.replace(/^(mac-)?v?/, "desktop-v");
    const page = `https://github.com/afitzgerald/moomux-tauri/releases/tag/${encodeURIComponent(release)}`;
    const link = Object.assign(document.createElement("a"), { href: page, textContent: "release page" });
    // A plain link would navigate the app's own webview; open it in the browser instead.
    link.onclick = event => {
      event.preventDefault();
      Promise.resolve(open(page)).catch(() => {});
    };
    notice.querySelector("p").replaceChildren(mac ? "Run brew upgrade, or download it from the " : android ? "Download the new APK from the " : "Download it from the ", link, ".");
    notice.hidden = false;
  } catch { /* No notice beats a wrong one. */ }
}
