import { version as previewVersion } from "../src-tauri/tauri.conf.json";
import previewNotes from "./preview-notes.json";
import "./mac-notes.css";

const valid = value => typeof value === "string" && /^\d{1,9}(\.\d{1,9}){1,3}$/.test(value);
const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });

function releaseList(data) {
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

function takeUnseen(current, releases, key, mark = true) {
  if (!releases.length) return [];
  const seen = localStorage.getItem(key);
  if (mark && (!valid(seen) || compare(current, seen) > 0)) localStorage.setItem(key, current);
  return releases.filter(r => valid(seen) ? compare(r.version, seen) > 0 : r.version === current);
}

// With `present`, new notes open a sheet by themselves (as the Swift app does at
// launch) and count as read only once that sheet is up.
function notesPanel(panel, key, subject, present) {
  const summary = panel.querySelector("summary");
  const body = panel.querySelector("div");
  let signature;
  return (current, releases) => {
    const next = JSON.stringify([current, releases]);
    if (next === signature) return;
    signature = next;
    panel.hidden = !releases.length;
    if (panel.hidden) {
      panel.open = false;
      body.replaceChildren();
      return;
    }
    const unseen = takeUnseen(current, releases, key, !present);
    panel.open = unseen.length > 0;
    summary.textContent = subject;
    body.replaceChildren(releaseContent(unseen.length ? unseen : releases));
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

function releaseContent(releases, versionHeading = "h3") {
  const content = document.createDocumentFragment();
  for (const release of releases) {
    const heading = document.createElement(versionHeading);
    heading.textContent = release.version;
    content.append(heading);
    for (const { title, items } of release.sections) {
      if (title) {
        const label = document.createElement("strong");
        label.textContent = title;
        content.append(label);
      }
      const list = document.createElement("ul");
      for (const text of items) {
        const item = document.createElement("li");
        item.textContent = text;
        list.append(item);
      }
      content.append(list);
    }
  }
  return content;
}

const appKey = "WhatsNew.lastSeenVersion", coreKey = "WhatsNew.lastSeenCoreVersion";
const appData = { version: previewVersion, releases: previewNotes };

function macNotes(hidePane) {
  const sheet = document.getElementById("mac-notes-sheet");
  const history = document.getElementById("mac-notes-history");
  const body = sheet.querySelector(".mac-notes-body");
  const bundled = releaseList(appData);
  let core = [], version, ready = false, historyMode = false;
  let macShown = [], coreShown = [];
  function render(mac, core) {
    body.replaceChildren();
    for (const [name, releases] of [[/Macintosh/.test(navigator.userAgent) ? "Mac" : "Moomux", mac], ["Core", core]]) {
      if (!releases.length) continue;
      const heading = document.createElement("h3");
      heading.textContent = name;
      const group = document.createElement("section");
      group.append(heading, releaseContent(releases, "h4"));
      body.append(group);
    }
    if (!sheet.open) {
      hidePane(true);
      sheet.showModal();
      body.scrollTop = 0;
    }
  }
  function present() {
    if (!ready || document.querySelector("dialog[open]:not(#mac-notes-sheet)")) return;
    if (sheet.open && historyMode) return;
    const mac = takeUnseen(previewVersion, bundled, appKey);
    const fresh = takeUnseen(version, core, coreKey);
    if (!mac.length && !fresh.length) return;
    if (!sheet.open) {
      macShown = mac;
      coreShown = [];
    }
    const versions = new Set(fresh.map(r => r.version));
    coreShown = fresh.concat(coreShown.filter(r => !versions.has(r.version)));
    historyMode = false;
    render(macShown, coreShown);
  }
  history.hidden = false;
  history.onclick = () => {
    if (document.querySelector("dialog[open]")) return;
    historyMode = true;
    // Opening history before Watch answers counts as viewing the bundled notes.
    takeUnseen(previewVersion, bundled, appKey);
    takeUnseen(version, core, coreKey);
    render(bundled, core);
  };
  window.addEventListener("moomux-release-history", () => history.click());
  sheet.onclose = () => {
    if (!document.querySelector("dialog[open]")) hidePane(false);
  };
  document.addEventListener("close", () => queueMicrotask(present), true);
  const timeout = setTimeout(() => { ready = true; present(); }, 2000);
  let signature;
  return (current, releases) => {
    clearTimeout(timeout);
    ready = true;
    const next = JSON.stringify([current, releases]);
    if (next !== signature) {
      signature = next;
      version = current;
      core = releases;
      if (historyMode && sheet.open) {
        takeUnseen(version, core, coreKey);
        render(bundled, core);
      }
    }
    present();
  };
}

// Watch advertises the running and latest core as bare X.Y.Z, separately
// from the app's own release-note version format.
const coreVersion = value => typeof value === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(value);

export function installReleaseNotes(macDesktop, hidePane, present) {
  const panel = id => document.getElementById(id);
  if (!macDesktop) notesPanel(panel("app-notes"), appKey, "Moomux", present)(previewVersion, releaseList(appData));
  const core = macDesktop ? macNotes(hidePane) : notesPanel(panel("core-notes"), coreKey, "Core");
  const update = panel(macDesktop ? "mac-core-update" : "core-update");
  const label = macDesktop ? update.querySelector("summary") : update;
  return snapshot => {
    const notes = snapshot?.whats_new;
    core(notes?.version, releaseList(notes).map(groupCoreNotes));
    const info = snapshot?.update_available;
    const text = coreVersion(info?.current) && coreVersion(info?.latest) && compare(info.latest, info.current) > 0
      ? `Core reports an update: ${info.current} → ${info.latest}` : "";
    if (text !== label.textContent) {
      if (macDesktop) update.open = false;
      label.textContent = text;
    }
    update.hidden = !text;
  };
}
