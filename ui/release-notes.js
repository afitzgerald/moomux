import { version as previewVersion } from "../src-tauri/tauri.conf.json";
import previewNotes from "./preview-notes.json";
import { store } from "./store.js";

export const valid = value => typeof value === "string" && /^\d{1,9}(\.\d{1,9}){1,3}$/.test(value);
export const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });

export function releaseList(data) {
  const current = data?.version;
  return valid(current) && Array.isArray(data.releases) ? data.releases.slice(0, 32)
    .filter(r => valid(r?.version) && compare(r.version, current) <= 0 && Array.isArray(r.sections))
    .map(r => ({ version: r.version, sections: r.sections.slice(0, 24)
      .filter(s => s && typeof s.title === "string" && Array.isArray(s.items))
      .map(s => ({ title: s.title.slice(0, 200), items: s.items.slice(0, 64)
        .filter(item => typeof item === "string" && item.trim()).map(item => item.slice(0, 2048)) }))
      .filter(s => s.items.length) }))
    .filter(r => r.sections.length) : [];
}

const coreNoteHeadings = { feat: "New", fix: "Fixed" };

function groupCoreNotes(release) {
  const groups = new Map([["New", []], ["Fixed", []]]);
  for (const { title, items } of release.sections) {
    for (const item of items) {
      // Older and unlabelled Core PRs often carry the category in their title.
      const prefix = /^(feat|fix)(?:\([^)]+\))?!?:\s+(?=\S)/i.exec(item);
      const canInfer = !title || title === "Other changes";
      const heading = prefix && canInfer ? coreNoteHeadings[prefix[1].toLowerCase()] : title;
      if (!groups.has(heading)) groups.set(heading, []);
      groups.get(heading).push(prefix ? item.slice(prefix[0].length) : item);
    }
  }
  const sections = [...groups].filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
  return { ...release, sections };
}

export function takeUnseen(current, releases, key, mark = true) {
  if (!releases.length) return [];
  const seen = localStorage.getItem(key);
  // Nothing in the notes is news to a fresh install: record the version without showing it.
  // What's New then opens by itself only after an update.
  if (!valid(seen)) {
    localStorage.setItem(key, current);
    return [];
  }
  if (mark && compare(current, seen) > 0) localStorage.setItem(key, current);
  return releases.filter(r => compare(r.version, seen) > 0);
}

// With `present`, new notes open a sheet by themselves after an update and count
// as read only once that sheet is up.
function notesPanel(slot, key, subject, present) {
  let signature;
  return (current, releases) => {
    const next = JSON.stringify([current, releases]);
    if (next === signature) return;
    signature = next;
    if (!releases.length) {
      store.notes[slot] = null;
      return;
    }
    const unseen = takeUnseen(current, releases, key, !present);
    store.notes[slot] = { subject, releases: unseen.length ? unseen : releases, open: unseen.length > 0 };
    if (present && unseen.length) {
      const show = () => {
        if (!present()) return;
        document.removeEventListener("close", retry, true);
        takeUnseen(current, releases, key);
      };
      const retry = () => queueMicrotask(show);
      document.addEventListener("close", retry, true);
      show();
    }
  };
}

export const appKey = "WhatsNew.lastSeenVersion", coreKey = "WhatsNew.lastSeenCoreVersion";
export const appData = { version: previewVersion, releases: previewNotes };
export { previewVersion };

// MacNotesSheet.vue listens for this; the native menu sends it too.
export const openNotesHistory = () => window.dispatchEvent(new Event("moomux-release-history"));

// Watch advertises the running and latest core as bare X.Y.Z, separately
// from the app's own release-note version format.
export const isCoreVersion = value => typeof value === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(value);

export function installReleaseNotes(macDesktop, present) {
  if (!macDesktop) notesPanel("app", appKey, "Moomux", present)(previewVersion, releaseList(appData));
  const core = macDesktop ? (current, releases) => { store.whatsNew = { version: current, releases }; } : notesPanel("core", coreKey, "Core");
  return snapshot => {
    const notes = snapshot?.whats_new;
    core(notes?.version, releaseList(notes).map(groupCoreNotes));
    const info = snapshot?.update_available;
    store.notes.update = isCoreVersion(info?.current) && isCoreVersion(info?.latest) && compare(info.latest, info.current) > 0
      ? `Core reports an update: ${info.current} → ${info.latest}` : "";
  };
}
