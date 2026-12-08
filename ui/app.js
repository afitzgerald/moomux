import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ImageAddon } from "@xterm/addon-image";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import "@xterm/xterm/css/xterm.css";
import "./terminal-fonts.css";
import "./style.css";
import { draftKey, mountChat } from "./chat-view.js";
import "./iphone-terminal-type.css";
import "./iphone-sheets.css";
import "./mac-dialogs.css";
import { installNotices } from "./notices.js";
import { installForms } from "./forms.js";
import { installDesktopChanges } from "./desktop-changes.js";
import { autofocusNewSession, installDesktopSettings, mergeRightLinks } from "./mac-settings.js";
import { installCoreSettings } from "./mac-core-settings.js";
import { installPhoneSettings, phoneUsesGhostty } from "./phone-settings.js";
import { installMacPairing } from "./mac-pair.js";
import { installKeybar } from "./keybar.js";
import { insertSnippet, terminalSnippets } from "./snippets.js";
import { savedPhoneTerminalSize, phoneTerminalFont, installPhoneTerminalSize } from "./phone-terminal-size.js";
import { terminalThemes } from "./phone-terminal-theme.js";
import { installAndroidInput } from "./android-input.js";
import { installAndroidAppearance } from "./android-appearance.js";
import { applyAppearance } from "./appearance.js";
import { installRowActions } from "./iphone-row-gestures.js";
import { notALink, phoneConnectionHint, parsePairingLink } from "./pairing.js";
import { sessionListState } from "./list-state.js";
import { sessionGroups } from "./list-lenses.js";
import { listFolds } from "./list-folds.js";
import { folderControls } from "./folder-controls.js";
import { installUsage } from "./usage.js";
import { installReleaseNotes } from "./release-notes.js";
import { applyPalette, knownState, stateIcon, stateLabel } from "./session-state.js";
import { drawBadge, sessionBadges } from "./session-badges.js";
import { installOrganization } from "./file-reorder.js";
import { installProjectDrag, projectGroupsInOrder } from "./mac-project-drag.js";
import { checkWords, creationDate, installMacInspector, lastOpened, webTag } from "./mac-inspector.js";
import { checkTimings } from "./check-timings.js";
import { copyFromTerminal, copyText } from "./clipboard.js";
import { installInspectorCommands, installMacSessionCommands, sessionShortcutAllowed } from "./mac-session-commands.js";
import { installMacRowMenu } from "./mac-row-menu.js";
import { installBaseBranchBlame, installRefusalAlert } from "./refusals.js";
import { installSessionEdit } from "./session-edit.js";
import { activateMacTerminalLink, installMacTerminalLinks, macTerminalFileReader } from "./mac-terminal-links.js";
import { installLocalPathDrop, installMacTerminalDrop, pickAndUploadFiles, uploadDroppedFile } from "./mac-terminal-drop.js";
import { activatePhoneTerminalLink, installPhoneTerminalLinks, iphoneTerminalText, isDevServer } from "./phone-terminal-links.js";
import { mergeRightURL } from "./mergeright-link.js";
import { installAndroidTerminalPreview } from "./android-terminal-preview.js";
import { openPhoneGhostty } from "./phone-ghostty.js";
import { installPhoneWindowSwipe } from "./phone-window-swipe.js";
import { installPhoneTerminalScroll } from "./phone-terminal-scroll.js";
import { installPhoneDrawers } from "./phone-drawer.js";
import { installAndroidSelectSheets } from "./android-select-sheet.js";
import { installAndroidBack } from "./android-back.js";
import { installAndroidScanner } from "./android-scanner.js";
import { installAndroidPairingLinks } from "./android-links.js";
import { installPhoneSelection } from "./phone-selection.js";
import { installPhoneTerminalCursor } from "./phone-terminal-cursor.js";
import { installMacXtermSwipe } from "./mac-xterm-swipe.js";
import { installDesktopToolbar } from "./mac-toolbar.js";
import { installParkedAttach } from "./parked-attach.js";
import { installSessionBatch } from "./session-batch.js";
import { installPullRefresh } from "./phone-pull-refresh.js";
import { normalizeHost } from "./host.js";
import { checkAppUpdate } from "./app-update.js";
import { importSwiftSettings } from "./swift-import.js";
import { android, desktop, ios, macDesktop, ubuntuDesktop } from "./platform-info.js";

const { invoke, Channel } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
const notices = installNotices($("notice"), $("notice-history"), () => pane, () => {
  const terminal = $("terminal");
  if (phoneClient && pane?.renderer === "web" && !terminal.hidden) return terminal;
});
const showAlert = installRefusalAlert(hidden => pane?.hide?.(hidden));
const updateListState = sessionListState($("list-state"), () => sessionAction("Config"), draw,
  macDesktop ? () => openDesktopSettings() : undefined);
const host = (localStorage.getItem("host") || "").trim();
const activeComputer = normalizeHost(host) || host;
const desktopToolbar = desktop && installDesktopToolbar($, refreshWorkspace, macDesktop);
let themeCatalogue;
function readThemes() {
  return themeCatalogue ??= sessionAction("Themes").then(reply =>
    Array.isArray(reply?.themes) ? reply.themes.filter(t => t?.name) : []).catch(() => []);
}
const updateCoreSettings = desktop ? installCoreSettings(sessionAction, readThemes,
  desktop && !host && window.moomuxLocalSocket ? () => invoke("choose_project_folder") : null) : null;
const openTag = url => invoke("open_inspector_tag", {url, mergeRight:mergeRightLinks()});
// Every outside web link opens in the system browser through this one path: Android's preview
// bridge, or open_external_url (open_url.rs) on the Mac, iPhone, Windows and Linux. The Mac's
// terminal ⌘-click and the iPhone's tag links keep their own routes: those can open MergeRight.
function openWeb(url) {
  return androidPreview ? androidPreview({ web: { url } }) : invoke("open_external_url", { url });
}
// Windows and Ubuntu: MergeRight is installed when its mergeright: handler is registered
// (mergeright_installed). The page builds the link, as Android does; open_external_url opens it.
let mergeRightHandler = false;
if (desktop && !macDesktop) {
  invoke("mergeright_installed").then(ok => { mergeRightHandler = ok === true; updateInspector(); }, () => {});
}
function openWebMerge(url) {
  const merge = mergeRightLinks() && mergeRightHandler && mergeRightURL(url);
  return merge ? openWeb(merge).catch(() => openWeb(url)) : openWeb(url);
}
// Row badges and the row menu: the Mac's tag sheet, or the browser elsewhere.
const openLink = macDesktop ? openTag : openWebMerge;
const openRowTag = desktop && (url => openLink(url).catch(error => showAlert(String(error))));
const desktopInspector = desktop && installMacInspector($, sessionAction, openLink,
  desktop && !host && window.moomuxLocalSocket ? options => invoke("open_local_diff_tool", options) : null,
  macDesktop, {
    mergeRight: mergeRightAvailable, openMergeRight: session => openMergeRight(session),
    ...(macDesktop && {
      plain: session => folds.config.projects?.[session.project]?.kind === "plain",
      hint: showHint, renderer: id => panes.get(id)?.rendererLabel,
    }),
  });
// Swift's installedMergeRightLink: the PR link, else the ticket's, when an installed app opens it.
// The native side owns the check; keep its answer per tag pair so menus can stay synchronous.
const mergeRightKnown = new Map();
function mergeRightAvailable(session) {
  if (!desktop || !session) return false;
  const { pr, ticket } = session;
  if (!macDesktop) return mergeRightHandler && !!mergeRightTag(session);
  const key = JSON.stringify([pr || "", ticket || ""]);
  if (!mergeRightKnown.has(key)) {
    mergeRightKnown.set(key, false);
    if (/^https:\/\/(github\.com\/[^/]+\/[^/]+\/pull\/|app\.asana\.com\/)/i.test(pr || ticket || "")) {
      invoke("mergeright_link", { pr: pr || null, ticket: ticket || null, open: false })
        .then(ok => { if (ok === true) { mergeRightKnown.set(key, true); updateInspector(); } }, () => {});
    }
  }
  return mergeRightKnown.get(key);
}
const mergeRightTag = session => [session.pr, session.ticket].find(tag => tag && mergeRightURL(tag));
const openMergeRight = macDesktop
  ? session => invoke("mergeright_link", { pr: session.pr || null, ticket: session.ticket || null, open: true })
    .then(opened => { if (!opened) throw Error("Couldn’t open MergeRight."); })
  : session => openWeb(mergeRightURL(mergeRightTag(session))).catch(() => { throw Error("Couldn’t open MergeRight."); });
function showHint(id, text) {
  createHints.set(id, text);
  if (selected === id) details();
}
async function reviewSession(id) {
  const reply = await sessionAction("Review", { id });
  showHint(id, reply?.hint || "Opened a review window.");
}
const localSocket = !!window.moomuxLocalSocket;
let parkedLaunch = null;
const updateDesktopConnection = desktop ? installMacPairing({
  local: localSocket && !host, host, call: sessionAction, choose: chooseComputer,
  macDesktop,
}) : null;
let switching = false;
let watchRetry = 0;
let phoneNotices;
let snapshot = { sessions: [], views: {} };
let online = false;
let updatePhoneSettings;
let watchDisconnects = 0;
let selected = null;
let pane = null;
let showingPaneDetails = false;
// The selected session's chat, shown in place of its terminal.
let chat = null;
// Sessions the user switched to chat, as a JSON list of "host|id".
const chatSessions = new Set(JSON.parse(localStorage.getItem("chatSessions") || "[]"));
let infoInstance = null;
const panes = new Map();
// An ended local tmux client must not take the session back on a Watch
// refresh or a sidebar visit. Only the explicit Attach button clears this.
const manualAttach = new Set();
const manualDetach = new Set(); // The Detach command only: leaving the session forgets it.
// Delete stops tmux before it replies, so the pane's reconnect fails with "not live".
// That failure is expected and must not raise an alert that blocks leaving the screen.
let deletingSession = null;
let listSignature;
let projectEmoji = Object.create(null);

function addProjectEmoji(heading, project) {
  const glyph = projectEmoji[project];
  if (!glyph) return;
  const icon = document.createElement("span");
  icon.className = "project-emoji";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = glyph;
  heading.prepend(icon);
}

const iosClient = ios && !desktop;
// First launch after replacing the Swift app: adopt its saved settings, then restart the page once.
// Only the iOS and macOS apps register `swift_defaults`.
// start() waits for it: a reload mid-startup would drop an attach, a dialog, or a pairing
// link already taken from the native queue.
const swiftImport = macDesktop || iosClient
  ? importSwiftSettings(invoke).then(changed => { if (changed) location.reload(); return changed; }, () => false)
  : Promise.resolve(false);
const phoneClient = iosClient || android;
const updateParkedPicker = (desktop || phoneClient) &&
  installParkedAttach($("attach"), sessionAction, launchParked, phoneClient);
const nativePhone = iosClient && !!window.moomuxPhoneRefresh;
const phoneGhosttyBridge = nativePhone && window.webkit?.messageHandlers?.moomuxPhoneGhostty;
const phoneListToolbar = android || (iosClient && /iPhone|iPod/.test(navigator.userAgent));
const terminalReader = $("terminal-screen-reader");
if (desktop || phoneClient) {
  // xterm changes its IME/input handling in screen reader mode. Keep ordinary
  // typing unchanged unless the user asks for accessible rows and announcements.
  terminalReader.parentElement.hidden = false;
  terminalReader.checked = localStorage.getItem("terminalScreenReader") === "true";
  terminalReader.onchange = () => {
    localStorage.setItem("terminalScreenReader", String(terminalReader.checked));
    for (const openPane of panes.values()) openPane.setScreenReader?.(terminalReader.checked);
  };
  const about = $("about-sheet");
  $("about").hidden = false;
  $("about").onclick = () => {
    if (document.querySelector("dialog[open]")) return;
    pane?.hide(true);
    const template = about.querySelector("template");
    template.after(template.content.cloneNode(true));
    about.showModal();
  };
  about.onclose = () => {
    about.querySelector("iframe")?.remove();
    if (!document.querySelector("dialog[open]")) pane?.hide(false);
  };
}
const updateReleaseNotes = desktop || phoneClient ? installReleaseNotes(desktop, hidden => pane?.hide(hidden), phoneClient ? () => {
  if (document.querySelector("dialog[open]")) return false;
  $("phone-notes").showModal();
  return true;
} : undefined) : null;
// The App Store build updates through the App Store, not Homebrew.
if (desktop && !window.moomuxSandboxed) checkAppUpdate(openWeb, macDesktop);
// Android sideloads its APK from GitHub, so it has no store to tell it about a new version.
else if (android) checkAppUpdate(openWeb, false, true);
// Every xterm.js terminal (and the iPhone's Ghostty) takes its colors from the core's Ghostty config.
// The Mac's own Ghostty panes read the local config instead.
const terminalColors = terminalThemes(() => sessionAction("GhosttyConfig"));
let phoneProjects, phoneNavigation = 0, phoneRequest;
let refreshManageActions;
function phoneGitActions(session) {
  const changes = Boolean(session && online && !switching && phoneProjects?.[session.project]?.kind !== "plain");
  return { changes, review: changes && canAttach(snapshot.views[session.id]) };
}

async function runPhoneGit(id, method, fromPane) {
  const session = snapshot.sessions?.find(s => s.id === id);
  function allowed() {
    const available = phoneGitActions(snapshot.sessions?.find(s => s.id === id));
    return method === "Review" ? available.review : available.changes;
  }
  if (!allowed() || phoneRequest?.navigation === phoneNavigation) return;
  if (method === "Diff") {
    phoneChanges.open(session, snapshot.views[id], fromPane?.restoreChangesFocus);
    return;
  }
  const request = { navigation: phoneNavigation };
  phoneRequest = request;
  const current = () => phoneRequest === request && phoneNavigation === request.navigation &&
    (!fromPane || pane === fromPane) && allowed() && !document.querySelector("dialog[open]");
  details();
  try {
    const reply = await sessionAction("Review", { id });
    createHints.set(id, reply?.hint || "Opened a review window.");
    if (current()) {
      if (showingPaneDetails) $("back").click();
      else selectSession(id);
    }
  } catch (error) { if (current()) showAlert(String(error)); }
  finally {
    if (phoneRequest === request) phoneRequest = null;
    details();
  }
}
$("phone-changes").onclick = () => runPhoneGit(selected, "Diff");
$("pane-changes").onclick = () => runPhoneGit(selected, "Diff", pane);
$("phone-review").onclick = () => runPhoneGit(selected, "Review");
const lens = $("folder-first");
const supportsLenses = desktop || phoneClient;
const updateUsage = supportsLenses ? installUsage($, desktop, () => ({
  online: online && !switching, name: computerName(activeComputer) || "the connected computer",
})) : null;
let refreshListConfig;
const folds = listFolds(sessionAction, draw, showAlert, () => refreshListConfig(true));
let phoneBatch;
installBaseBranchBlame($("create-sheet"));
const macBatch = desktop ? installSessionBatch({
  list: $("sessions"), state: () => ({online: online && !switching && !snapshot.err, snapshot, folders: folds.config.folders, selected}),
  call: sessionAction, notice: showNotice, alert: showAlert, hidePane: hidden => pane?.hide?.(hidden),
  modeChanged: () => updateSessionCommands?.(),
}) : null;
const folderHeader = supportsLenses ? folderControls({
  $, mac: desktop, state: () => ({ online: online && !switching, sessions: snapshot.sessions }),
  call: sessionAction, refresh: () => refreshListConfig(true), hideSurface: hidden => pane?.hide?.(hidden),
}) : heading => heading;
function matchesFilter(session, query, archived) {
  return query ? session.name.toLowerCase().includes(query) : Boolean(session.archived) === archived;
}
const organization = supportsLenses && installOrganization({
  $, mac: desktop, phone: phoneClient, call: sessionAction, notice: showAlert,
  canDragOnPhone: () => phoneBatch?.canReorder,
  refreshConfig: () => refreshListConfig(true),
  hideSurface: hidden => pane?.hide?.(hidden),
  state() {
    const query = $("search").value.trim().toLowerCase();
    const archived = $("archived").checked;
    return { online: online && !switching && !snapshot.err, host, snapshot, folderFirst: lens.checked, config: folds.config,
      matches: s => matchesFilter(s, query, archived) };
  },
});
const sessionEdit = supportsLenses && installSessionEdit({ $, mac: desktop, call: sessionAction,
  lookup: id => online && !switching && !phoneBatch?.active && snapshot.sessions?.find(s => s.id === id),
  hideSurface: hidden => pane?.hide?.(hidden) });
if (desktop) installProjectDrag({
  list: $("sessions"), enabled: () => online && !switching && !snapshot.err && !macBatch.active,
  config: () => folds.config, call: sessionAction, refresh: () => refreshListConfig(true), notice: showAlert,
});
function snippetsItem(target, agent) {
  const { choices } = terminalSnippets();
  return { label: "Snippets", group: "terminal", identity: [target.instance, agent, choices.map(c => c.title(agent))],
    children: [...choices.map(choice => ({ label: choice.title(agent),
      run: () => target.insertSnippet(choice, agent) })),
    { label: "Edit Snippets…", group: "edit", run: () => target.editSnippets() }] };
}
const refreshMacMenu = desktop && installMacRowMenu($("sessions"),
  id => online && !switching && snapshot.sessions?.find(s => s.id === id),
  session => {
    const { id } = session;
    const links = [["Ticket", session.ticket], ["Pull Request", session.pr]].flatMap(([label, tag]) => {
      const url = webTag(tag);
      return url ? [{ label, identity: url, group: "links", run: () => openLink(url) }] : [];
    });
    if (mergeRightAvailable(session)) {
      links.push({ label: "Open in MergeRight", identity: [session.pr, session.ticket], group: "links",
        run: () => openMergeRight(session) });
    }
    const actions = sessionActions(session);
    const attached = panes.get(id);
    const command = (label, key, group) => ({
      label, group, disabled: !actions[key], identity: actions[key],
      run: () => runSessionCommand(key, id, actions[key], true),
    });
    const folder = name => ({
      label: name || "None", group: name ? "folders" : "none", identity: name,
      disabled: (session.folder || "") === name, run: () => organization.file(id, name),
    });
    // Inside a multi-selection the menu acts on all of it, as Swift's does, and
    // drops what only makes sense for one session.
    const batch = macBatch.targetsFor(id);
    if (batch.length > 1) {
      const all = flag => batch.every(s => s[flag]);
      const toggle = (flag, kind, on, off) => ({ label: all(flag) ? off : on, identity: all(flag),
        run: () => macBatch.act(kind) });
      const paths = batch.map(s => s.worktree_path).filter(Boolean);
      const alive = batch.some(s => ["working", "background", "done", "needs-input"].includes(snapshot.views[s.id]?.state));
      const filing = name => ({ label: name || "None", group: name ? "folders" : "none",
        identity: [name, batch.map(s => s.id)], disabled: batch.every(s => (s.folder || "") === name),
        run: async () => {
          for (const s of batch) if ((s.folder || "") !== name) await sessionAction("SetSessionFolder", { id: s.id, name });
          refreshListConfig(true);
        } });
      return [
        { label: "Folder", children: [filing(""), ...organization.folderNames().map(filing)] },
        toggle("pinned", "Pin", "Pin to Top", "Unpin"),
        toggle("protected", "Protect", "Protect from Deletion", "Unprotect"),
        toggle("archived", "Archive", "Archive", "Unarchive"),
        { label: "Copy Paths", group: "tools", identity: paths, disabled: !paths.length,
          run: () => copyText(paths.join("\n")) },
        { label: "Kill tmux", group: "end", identity: alive, disabled: !alive, run: () => macBatch.act("Park") },
        { label: `Delete ${batch.length} Sessions…`, group: "end", identity: batch.map(s => s.protected),
          disabled: batch.every(s => s.protected), run: () => macBatch.act("Delete") },
      ];
    }
    return [
      ...links,
      { label: "Folder", children: [folder(""), ...organization.folderNames().map(folder),
        { label: "New Folder…", group: "create", run: () => organization.openNewFolder(id) }] },
      command(session.pinned ? "Unpin" : "Pin to Top", "pin"),
      { label: session.protected ? "Unprotect" : "Protect from Deletion",
        run: () => sessionAction("SetSessionProtected", { id, on: !session.protected }) },
      command(session.archived ? "Unarchive" : "Archive", "archive"),
      command("Edit Session…", "edit"), command("Tags…", "tags"),
      command("Open in Diff Tool", "diff", "tools"), command("Review in tmux", "review", "tools"),
      { label: "Copy Path", group: "tools", identity: session.worktree_path,
        disabled: !session.worktree_path, run: () => copyText(session.worktree_path) },
      command("Move Up", "up", "tools"), command("Move Down", "down", "tools"),
      // The key bar's snippet list and insertion. Only the xterm.js pane has them.
      ...(attached?.insertSnippet ? [snippetsItem(attached, session.agent || "claude")] : []),
      ...(attached ? [{ label: "Detach from tmux", group: "terminal", identity: attached.instance,
        run: () => detachPane(id) }] : []),
      // The iPhone's More > Browser: dev servers on the remote computer.
      ...(attached && host && desktop ? [{ label: "Open Browser", group: "terminal", identity: attached.instance,
        run: () => invoke("mac_browser", { instance: attached.instance }).catch(error => showAlert(String(error))) }] : []),
      ...(attached?.pickFiles ? [{ label: "Attach Files…", group: "terminal", identity: attached.instance,
        run: () => attached.pickFiles() }] : []),
      command("Kill tmux", "kill", "end"), command("Delete Session…", "delete", "end"),
    ];
  }, showAlert, rects => pane?.setOcclusions?.(rects));
let sidebarSteps = {};
let folderFirst = localStorage.getItem("folderFirst") === "true";
function updateSidebarSteps(groups) {
  const all = [], visible = new Set();
  for (const group of groups) {
    for (const { id, subgroup } of group.sessions) {
      all.push(id);
      if (!group.folded && !group.subgroups[subgroup]?.folded) visible.add(id);
    }
  }
  sidebarSteps = {};
  if (!visible.size) return;
  const index = all.indexOf(selected);
  const first = visible.values().next().value;
  if (index < 0) sidebarSteps = { next: first, previous: first };
  else {
    const others = [...all.slice(index + 1), ...all.slice(0, index)];
    sidebarSteps = { next: others.find(id => visible.has(id)) ?? first,
      previous: others.reverse().find(id => visible.has(id)) ?? first };
  }
}
function sessionActions(session) {
  const { id } = session;
  const actions = { edit: true, tags: true, pin: session.pinned ? "off" : "on",
    archive: session.archived ? "off" : "on" };
  if (!session.protected) actions.delete = true;
  if (["working", "background", "done", "needs-input"].includes(snapshot.views[id]?.state)) {
    actions.kill = true;
    if (folds.config.projects && folds.config.projects[session.project]?.kind !== "plain") actions.review = true;
  }
  if (!host && localSocket && session.worktree_path?.startsWith("/") && $("diff-tool-path").value.trim()) {
    actions.diff = { id, executable: $("diff-tool-path").value.trim(),
      arguments: $("diff-tool-args").value.split("\n").filter(Boolean), worktree: session.worktree_path };
  }
  if (folds.config.projects) {
    const up = organization.moveOrder(id, -1), down = organization.moveOrder(id, 1);
    if (up) actions.up = up;
    if (down) actions.down = down;
  }
  return actions;
}
function sessionMenuState() {
  if (!online || switching) return null;
  // Select mode: these act on the marked sessions, like Swift's multi-selection.
  if (macBatch?.active) return { actions: { ...macBatch.shortcutActions(), ...macBatch.toggleActions(),
    ...(macBatch.hasFinished ? { "select-finished": true } : {}) } };
  const session = snapshot.sessions?.find(s => s.id === selected);
  const actions = { find: true, ...sidebarSteps, ...(session && sessionActions(session)) };
  if (session) {
    actions.protect = session.protected ? "off" : "on";
    if (folds.config.projects) actions.collapse = true;
  }
  if (macBatch?.hasFinished) actions["select-finished"] = true;
  if (session && mergeRightAvailable(session)) actions.merge = [session.pr, session.ticket].filter(Boolean);
  if (session && actions.kill && !pane) actions.attach = true;
  return { id: session?.id ?? null, actions };
}
// Changes needs a Git worktree; plain folders have none.
function hasChanges(session) {
  return Boolean(session?.worktree_path) && folds.config.projects?.[session.project]?.kind !== "plain";
}
function runSessionCommand(command, id, value, fromRowMenu = false) {
  if (!fromRowMenu && macBatch?.active) {
    if (["archive", "kill", "delete"].includes(command)) return macBatch.runShortcut(command);
    if (command === "pin" || command === "protect") return macBatch.act(command === "pin" ? "Pin" : "Protect");
  }
  switch (command) {
    case "select-finished": return macBatch.selectFinished();
    case "protect": return sessionAction("SetSessionProtected", { id, on: value === "on" });
    case "collapse": {
      const session = snapshot.sessions.find(s => s.id === id);
      if (!session) return;
      return sessionAction("SetProjectCollapsed", { project: session.project,
        on: !folds.config.projects?.[session.project]?.collapsed }).then(() => refreshListConfig(true));
    }
    case "settings": return openDesktopSettings();
    case "new": return $("new").click();
    case "refresh": return refreshWorkspace();
    case "sidebar": return desktopToolbar.toggleSidebar();
    case "group": return lens.click();
    case "show-archived": return $("archived").click();
    case "attach": return openPane();
    case "detach": return detachPane();
    case "info": return $("terminal-info").click();
    case "terminal-actions": return $("manage").click();
    case "recent-messages": return notices.open();
    case "zoom-in": case "zoom-out": case "zoom-reset":
      return pane?.zoom?.(command);
    case "computer": return chooseComputer();
    case "about": return $("about").click();
    case "select-sessions": return macBatch.toggle();
    case "next": case "previous": return selectSession(value);
    case "find": return focusSearch();
    case "edit": case "tags": return sessionEdit.open(id, command === "tags");
    case "up": case "down": return organization.move(id, command === "up" ? -1 : 1);
    case "pin": case "archive":
      return sessionAction(command === "pin" ? "SetSessionPinned" : "SetSessionArchived", { id, on: value === "on" });
    case "review": return reviewSession(id);
    case "kill": return askKill(snapshot.sessions.find(s => s.id === id));
    case "diff": return invoke("open_local_diff_tool", { id, executable: value.executable, arguments: value.arguments });
    case "delete": return askDelete(snapshot.sessions.find(s => s.id === id));
  }
}
const workspaceActions = () => ({
    about: true, "recent-messages": true, "show-archived": $("archived").checked ? "on" : "off",
    ...(innerWidth >= 651 ? { sidebar: true } : {}),
    ...(snapshot.folder_rows?.length ? { group: folderFirst ? "project" : "folder" } : {}),
    ...(switching ? {} : { computer: true, refresh: true }),
    ...(online && !switching ? { new: true } : {}),
    ...(chat || pane && panes.get(selected) === pane && !$("terminal").hidden ? {
      detach: true, ...(online && !switching ? { info: true, "terminal-actions": true } : {}),
    } : {}),
    ...(macBatch.canToggle ? { "select-sessions": macBatch.active ? "finish" : "start" } : {}),
  });
const updateSessionCommands = macDesktop ? installMacSessionCommands(sessionMenuState,
  () => pane === panes.get(selected) && !switching ? pane : null, runSessionCommand, showAlert, workspaceActions) : null;
// Windows and Ubuntu have no session menu, but the inspector's Tags and Edit buttons still act.
if (desktop && !macDesktop) installInspectorCommands(sessionMenuState, runSessionCommand, showAlert);
if (macDesktop) document.addEventListener("keydown", event => {
  if (macBatch?.active || window.webkit?.messageHandlers?.moomuxSessionMenu ||
      !(event.metaKey && event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented ||
      !["ArrowUp", "ArrowDown"].includes(event.key) || !sessionShortcutAllowed() || !selected) return;
  event.preventDefault();
  if (!event.repeat) organization.move(selected, event.key === "ArrowUp" ? -1 : 1);
});
const folderProjects = $("folder-projects");
folderProjects.checked = localStorage.getItem("showFolderProjects") === "true";
folderProjects.onchange = () => {
  localStorage.setItem("showFolderProjects", String(folderProjects.checked));
  draw();
};
$("lens-control").hidden = !supportsLenses;
lens.onchange = () => {
  folderFirst = lens.checked;
  localStorage.setItem("folderFirst", String(folderFirst));
  draw();
};
if (macDesktop) {
  lens.setAttribute("aria-keyshortcuts", "Meta+Shift+F");
  document.addEventListener("keydown", event => {
    if (window.webkit?.messageHandlers?.moomuxSessionMenu ||
        event.key.toLowerCase() !== "f" || !event.metaKey || !event.shiftKey || event.altKey || event.ctrlKey ||
        event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]") || lens.disabled) return;
    event.preventDefault();
    lens.click();
  });
}
if (phoneClient) installRowActions($("sessions"), {
  lookup: id => online && !switching && snapshot.sessions?.find(s => s.id === id),
  details: id => selectSession(id, { detailsOnly: true }), call: sessionAction, notice: showAlert,
  gitActions: phoneGitActions, runGit: runPhoneGit,
});
// Null on a WebView without the native bridge; the chooser then only takes typing.
const androidScan = android ? installAndroidScanner() : null;
const androidLinks = android ? installAndroidPairingLinks() : null;
const androidPreview = android ? installAndroidTerminalPreview() : null;
// Android's WebView loads a tapped page link in place of the app. Send every outside link the page
// did not already handle (Markdown in chat and file previews) to the system browser instead.
if (androidPreview) document.addEventListener("click", event => {
  const link = event.target.closest?.("a[href]");
  if (event.defaultPrevented || !link || link.origin === location.origin || !/^https?:$/.test(link.protocol)) return;
  event.preventDefault();
  openWeb(link.href).catch(error => showAlert(String(error)));
});
const canScanQR = iosClient || !!androidScan;
if (android) installAndroidAppearance();
applyAppearance();
if (android) { installAndroidSelectSheets(); installAndroidBack(); }
// A touch should not leave a focus ring behind (Android draws one on a tapped
// picker or button); Tab on a hardware keyboard brings the rings back.
if (ios || android) {
  const root = document.documentElement;
  root.classList.add("touch-input"); // Touch-first: no ring on a sheet that opens at launch.
  addEventListener("pointerdown", e => root.classList.toggle("touch-input", e.pointerType !== "mouse"), true);
  // Tab, not any key: on-screen keyboards send keydown while typing too.
  addEventListener("keydown", e => { if (e.key === "Tab") root.classList.remove("touch-input"); }, true);
  installPhoneDrawers();
}
if ((ios || android) && window.visualViewport) {
  const viewport = window.visualViewport;
  const root = document.documentElement;
  const fitKeyboard = () => {
    const { height, offsetTop, scale } = viewport;
    // A webview starting in the background can initially have no viewport.
    if (!(height > 0)) {
      root.style.removeProperty("--viewport-height");
      root.style.removeProperty("--viewport-top");
      root.classList.remove("docked-keyboard");
      return;
    }
    root.style.setProperty("--viewport-height", `${height}px`);
    if (phoneClient) {
      root.style.setProperty("--viewport-top", `${offsetTop}px`);
      // The layout viewport keeps its home-indicator inset even when the
      // docked software keyboard covers it. Ignore small browser chrome changes.
      root.classList.toggle("docked-keyboard", scale === 1 && root.clientHeight - height > 80);
    }
  };
  viewport.addEventListener("resize", fitKeyboard);
  if (phoneClient) {
    viewport.addEventListener("scroll", fitKeyboard);
    window.addEventListener("resize", fitKeyboard);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) fitKeyboard(); });
  }
  fitKeyboard();
}

let phoneListScroll = 0;
function selectSession(id, { detailsOnly = false, autoAttach = true, explicit = false } = {}) {
  if (showingPaneDetails && selected === id && !detailsOnly) {
    $("back").click();
    return;
  }
  phoneNavigation++;
  if (selected !== id) {
    closeChat();
    // Swift re-attaches on the next selection after a manual Detach.
    if (macDesktop && manualDetach.delete(selected)) manualAttach.delete(selected);
    if (window.moomuxDesktop) pane?.hide(true, { switchingSession: true });
    else closePane();
    pane = panes.get(id) || null;
    $("terminal").hidden = !pane;
    $("placeholder").hidden = !!pane;
    $("detach").hidden = !pane;
    if (pane) pane.hide(false);
    $("pane-error").textContent = "";
  }
  if (detailsOnly) { closePane(); closeChat(); }
  selected = id;
  if (desktop) invoke("set_waiting_selection", {host, id}).catch(console.error);
  if (phoneClient && history.state?.phoneSession !== id) {
    const route = {phoneSession:id, host};
    if (document.body.classList.contains("selected")) history.replaceState(route, "");
    else history.pushState(route, "");
  }
  if (phoneClient && !document.body.classList.contains("selected")) phoneListScroll = $("sessions").scrollTop;
  document.body.classList.add("selected");
  draw();
  if (!detailsOnly && canAttach(snapshot.views[id]) && chatSessions.has(chatKey(id)) && (explicit || !manualAttach.has(id))) openChat();
  else if (autoAttach && (explicit || !manualAttach.has(id)) && !detailsOnly && !pane && canAttach(snapshot.views[id]) &&
      (phoneClient || matchMedia("(min-width:651px)").matches)) openPane();
}

if (desktop) window.addEventListener("moomux-select-waiting", ({detail}) => {
  if (!online || switching || detail?.host !== host) return;
  const session = snapshot.sessions?.find(s => s.id === detail.id);
  if (!session || session.archived || snapshot.views[session.id]?.state !== "needs-input") return;
  // Raise the existing pane or show details. Menu selection never creates an attach.
  selectSession(session.id, { autoAttach: false });
});

function updateWaitingMenuEmoji() {
  const emoji = localStorage.getItem("showMenuBarEmoji") === "false" ? {} : projectEmoji;
  if (online && !switching) invoke("set_waiting_menu_emoji", {host, emoji}).catch(console.error);
}

function canAttach(view) {
  if (!online || !view || (phoneClient && !view.state)) return false;
  return view.state !== "parked";
}

const createHints = new Map();
// A parked restart's hint opens the info panel once. A create hint shows as a toast instead.
const revealHints = new Set();
function updateInspector(forceSummary = false) {
  updateViewToggle();
  notices.syncPane();
  phoneNotices?.visible();
  updateSessionCommands?.();
  if (phoneClient) {
    const terminalVisible = pane && !showingPaneDetails;
    // Over the chat, More offers the terminal's actions that need no terminal.
    const sessionVisible = terminalVisible || !!chat;
    for (const id of ["pane-details", "pane-detach"]) $(id).hidden = !terminalVisible;
    for (const id of ["pane-new", "pane-computer"]) $(id).hidden = !sessionVisible;
    $("pane-browser").hidden = !terminalVisible || !(iosClient || androidPreview);
    $("pane-attach-files").hidden = !terminalVisible || !pane.pickFiles;
    const label = sessionVisible ? "More" : "Actions…";
    $("manage").setAttribute("aria-label", label);
    $("manage").title = label;
  }
  if (!desktopInspector) return;
  const session = snapshot.sessions?.find(s => s.id === selected);
  $("desktop-changes-open").hidden = !hasChanges(session);
  $("desktop-changes-open").disabled = !online || switching;
  // Info shows the details beside the terminal or the chat.
  const shown = chat || (pane && panes.get(selected) === pane && session && !$("terminal").hidden && pane.instance);
  const info = $("terminal-info");
  info.hidden = !shown;
  info.disabled = !online || switching;
  if (!shown || info.disabled || infoInstance !== shown) infoInstance = null;
  info.setAttribute("aria-expanded", String(!!infoInstance));
  $("detail").classList.toggle("attached-info", !!infoInstance);
  $("placeholder").hidden = (!$("terminal").hidden || !!chat) && !infoInstance;
  desktopInspector(!$("placeholder").hidden && session, snapshot.views[selected], online && !switching, forceSummary);
}

async function refreshWorkspace(button) {
  const original = pane;
  try {
    await Promise.all([invoke("refresh_watch", {host}), refreshListConfig?.(true)]);
    updateInspector(true);
  } catch (error) { showAlert(String(error)); }
  if (original && pane === original && document.activeElement === button) pane.hide(false);
}

if (desktop) {
  const actions = $("manage");
  if (macDesktop) {
    actions.title = "Session actions (⌥⇧⌘A; Escape to return)";
    actions.setAttribute("aria-keyshortcuts", "Meta+Alt+Shift+A");
    actions.setAttribute("aria-description", actions.title);
  }
  const info = $("terminal-info");
  if (!macDesktop) {
    info.title = "Session details";
    info.removeAttribute("aria-keyshortcuts");
  }
  info.onclick = () => {
    if (!(chat || pane) || info.hidden || info.disabled || document.querySelector("dialog[open], .mac-row-menu:not([hidden])")) return;
    infoInstance = infoInstance ? null : chat || pane.instance;
    updateInspector();
    pane?.hide(false); // Keep the attached renderer as the keyboard target.
  };
  if (macDesktop) document.addEventListener("keydown", event => {
    if ((window.moomuxNativeMacMenus && window.webkit?.messageHandlers?.moomuxSessionMenu) ||
        event.key.toLowerCase() !== "i" || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        event.defaultPrevented || event.isComposing || info.hidden || info.disabled ||
        document.querySelector("dialog[open], .mac-row-menu:not([hidden])")) return;
    const focus = document.activeElement;
    if (!focus.closest("#terminal .xterm-helper-textarea, #chat textarea") &&
        (focus.closest("input, textarea, select, iframe") || focus.isContentEditable)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) info.click();
  }, { capture: true });
}

// Ticket and PR links. Android opens them in the browser, or in MergeRight when that is chosen
// in Settings and its Android app is installed; ui/mergeright-link.js builds the link.
const phoneTag = (iosClient || androidPreview) && {
  url: value => webTag(value?.trim()),
  mergeTarget: (pr, ticket) => iosClient ? mergeRightLinks() && invoke("phone_merge_target", { pr, ticket })
    : androidMergeTarget(pr, ticket),
  open: (url, mergeRight = false) => androidPreview ? openWeb((mergeRight && mergeRightURL(url)) || url)
    : invoke("phone_terminal_link", { destination: { web: { url } }, mergeRight }),
};
// Drops session-browser data for sessions that are gone (browser_stores.m, BrowserActivity.kt).
const sweepBrowsers = (host, sessions) => androidPreview ? androidPreview.sweep(host, sessions)
  : invoke("sweep_phone_browsers", { host, sessions });
// The tag MergeRight would open, like the iPhone's phone_merge_target: the PR's, else the ticket's.
async function androidMergeTarget(pr, ticket) {
  const url = [pr, ticket].find(tag => tag && mergeRightURL(tag));
  return mergeRightLinks() && url && await androidPreview.mergeRightInstalled() ? url : null;
}
let detailLinkKey;
function updateDetailLinks(session) {
  const pr = phoneTag.url(session?.pr);
  const ticket = phoneTag.url(session?.ticket);
  const key = JSON.stringify([session?.id, ticket, pr, mergeRightLinks()]);
  if (detailLinkKey === key) return;
  detailLinkKey = key;
  const link = (id, url, merge = false) => {
    const anchor = $(id);
    anchor.hidden = !url;
    anchor.removeAttribute("href");
    if (url) anchor.href = url;
    anchor.onclick = event => {
      event.preventDefault();
      if (url && key === detailLinkKey) phoneTag.open(url, merge).catch(showAlert);
    };
  };
  link("detail-ticket-link", ticket);
  link("detail-pr-link", pr);
  link("detail-merge-link", null);
  $("detail-links").hidden = !ticket && !pr;
  if (ticket || pr) Promise.resolve(phoneTag.mergeTarget(pr, ticket)).then(url => {
    if (key === detailLinkKey && url && (url === ticket || url === pr)) link("detail-merge-link", url, true);
  }).catch(() => {});
}

let detailStatusKey;
function updateDetailStatus(session, view) {
  const key = session && online && !switching && !$("placeholder").hidden &&
    document.body.classList.contains("selected") ?
    JSON.stringify([host, session.id, view?.git_ok, view?.dirty, view?.unpushed]) : null;
  if (key === detailStatusKey) return;
  detailStatusKey = key;
  const row = $("detail-change-status");
  row.hidden = true;
  if (!key) return;
  // Row taps can open a terminal in this same turn; only inspect a visible destination.
  queueMicrotask(async () => {
    if (key !== detailStatusKey || $("placeholder").hidden) return;
    try {
      const args = {id:session.id};
      const status = await sessionAction("WorktreeStatus", args);
      if (key !== detailStatusKey || !status) return;
      const summary = await sessionAction("ChangeSummary", args);
      if (key !== detailStatusKey) return;
      const files = summary?.ok && summary.files;
      const commits = summary?.ok && summary.commits;
      const text = [
        files ? `${files} file${files === 1 ? "" : "s"} changed` : status.dirty && "uncommitted changes",
        commits ? `${commits} commit${commits === 1 ? "" : "s"} unpushed` : status.unpushed && "unpushed commits",
      ].filter(Boolean).join(", ");
      row.querySelector("b").textContent = text || "clean";
      row.hidden = !text && !status.ok;
    } catch { /* Older cores may not provide worktree metadata. */ }
  });
}

function details() {
  refreshManageActions?.();
  const session = (snapshot.sessions || []).find(s => s.id === selected);
  const view = snapshot.views[selected];
  updateInspector();
  $("title").textContent = session?.name || (desktop ? "moomux" : "Workspace");
  if (desktop && session) $("title").dataset.stateLabel = stateLabel(view);
  else delete $("title").dataset.stateLabel;
  const saying = session && supportsLenses && (view?.quip || (phoneClient ? stateLabel(view) : ""));
  $("selected-quip").hidden = !saying;
  $("selected-quip").firstElementChild.textContent = saying || "";
  $("selected-quip").title = saying || "";
  $("heading").textContent = session?.name || (desktop ? "No session selected" : "Select a session");
  if (!session) $("pane-error").textContent = "";
  const line = (label, text, parent = $("description")) => {
    if (!phoneClient) return parent.append(document.createElement("br"), `${label}: ${text}`);
    const row = document.createElement("span");
    row.className = "context-row";
    const name = document.createElement("span");
    name.textContent = label;
    const value = document.createElement("b");
    value.textContent = text;
    row.append(name, value);
    parent.append(row);
    return value;
  };
  if (phoneClient && session) {
    $("description").replaceChildren();
    const label = stateLabel(view);
    line("State", label).prepend(stateIcon(knownState(view?.state), label));
    if (view?.quip) line("Doing", view.quip);
    line("Project", session.project);
    line("Branch", session.branch || "");
    line("Agent", session.agent || "claude");
    // Which renderer draws this session's open terminal: Ghostty, or xterm.js with WebGL or DOM.
    const drawing = panes.get(session.id)?.rendererLabel;
    if (drawing) line("Terminal", drawing);
    // The same fields as the Mac inspector.
    for (const [label, value] of [["Worktree", session.worktree_path],
      ["tmux", session.tmux_session && session.tmux_session + (view?.state === "parked" ? "  (not running)" : "")],
      ["Created", creationDate(session.created_at)], ["Last opened", lastOpened(session.last_opened)]]) {
      if (value) line(label, value);
    }
    $("detail-copy-path").hidden = !session.worktree_path;
    if (session.dangerous) {
      const warning = document.createElement("strong");
      warning.className = "permission-warning";
      warning.textContent = "⚠ Permissions skipped";
      $("description").append(warning);
    }
  } else {
    $("description").textContent = session
      ? `${session.project} · ${view?.label || view?.state || "Unknown status"}`
      : desktop ? "" : "Choose a session to see its status and terminal.";
    if (session?.branch) line("Branch", session.branch);
  }
  if (phoneClient) {
    const prompt = session && (view?.prompt || session.prompt) || "";
    const text = $("first-prompt-text");
    // Replacing the text node on every Watch would interrupt selection to copy.
    if (text.textContent !== prompt) text.textContent = prompt;
    $("phone-first-prompt").hidden = !prompt;
  }
  const pr = session && view?.pr;
  const prFields = phoneClient ? $("detail-pr-fields") : $("description");
  if (phoneClient) {
    $("detail-pr").hidden = !pr;
    prFields.replaceChildren();
  }
  if (pr) {
    if (!phoneClient) prFields.append(document.createElement("br"), "Pull Request");
    // The same words as the Mac inspector's PR status, in Title Case.
    const word = (value, names = {}) => names[value] || (value ? value[0] + value.slice(1).toLowerCase() : "Unknown");
    line("State", word(pr.state), prFields);
    line("Checks", checkWords[pr.ci] ? checkWords[pr.ci][0].toUpperCase() + checkWords[pr.ci].slice(1) : word(pr.ci), prFields);
    line("Mergeable", word(pr.mergeable, { MERGEABLE: "Yes", CONFLICTING: "Conflicts" }), prFields);
    if (pr.unresolved > 0) line("Unresolved", pr.unresolved, prFields);
    if (phoneClient) {
      const timings = checkTimings(pr.checks);
      if (timings) prFields.append(timings);
    }
  }
  const parked = updateParkedPicker && session && online && !pane && view?.state === "parked";
  $("attach").hidden = !session || (!canAttach(view) && !parked);
  $("attach").disabled = !!parkedLaunch || switching;
  if (phoneClient) {
    const attach = $("attach");
    const label = parked ? "Resume" : "Attach";
    if (attach.textContent !== label) {
      attach.textContent = label;
      attach.setAttribute("aria-label", parked ? "Resume session" : "Attach terminal");
    }
  }
  if (updateParkedPicker) updateParkedPicker(parked && !switching && !parkedLaunch ? session.id : null);
  $("manage").hidden = !online || !session;
  if (phoneClient) {
    const { changes, review } = phoneGitActions(session);
    const busy = phoneRequest?.navigation === phoneNavigation;
    $("phone-git-actions").hidden = !session;
    $("detail-review-hint").hidden = !session || canAttach(view);
    if (phoneTag) updateDetailLinks(online && !switching ? session : null);
    $("phone-detail-edits").hidden = !session || !online;
    $("phone-detail-lifecycle").hidden = !session || !online;
    $("detail-folder").lastElementChild.textContent = session?.folder || "None";
    $("detail-pin").textContent = session?.pinned ? "Unpin" : "Pin to Top";
    $("detail-protect").textContent = session?.protected ? "Unprotect" : "Protect from Deletion";
    $("detail-delete").disabled = !!session?.protected;
    updateDetailStatus(session, view);
    $("detail-archive").textContent = session?.archived ? "Unarchive" : "Archive";
    $("detail-park").disabled = !session || view?.state === "parked";
    $("phone-changes").disabled = !changes || busy;
    $("pane-changes").disabled = !changes || busy;
    $("phone-review").disabled = !review || busy;
  }
  const hint = session && createHints.get(session.id);
  $("create-hint").hidden = !hint;
  $("create-hint-text").textContent = hint || "";
  // Projects are added on the computer; the phone's + stays off until one exists.
  $("new").disabled = !online || noPhoneProjects();
}
function noPhoneProjects() {
  return phoneClient && !!phoneProjects && Object.keys(phoneProjects).length === 0;
}

function draw() {
  const connection = $("phone-connection");
  if (connection) {
    const state = online && !snapshot.err ? "Connected" : watchDisconnects || online ? "Connection issue" : "Connecting";
    const healthy = state === "Connected";
    const aside = connection.closest("aside");
    if (connection.getAttribute("aria-label") !== state) {
      // Connecting shows a spinner; its name stays in aria-label.
      connection.textContent = state === "Connecting" ? "" : "⚠ Connection issue";
      connection.classList.toggle("connecting", state === "Connecting");
      // Connecting is said once, by the pill; a connection issue opens the status for its details.
      aside.classList.toggle("show-status", state === "Connection issue");
    }
    if (healthy && document.activeElement === connection) $("computer").focus();
    connection.hidden = healthy;
    connection.setAttribute("aria-label", state);
    connection.setAttribute("aria-expanded", String(aside.classList.contains("show-status")));
  }
  updateCoreSettings?.(online && !switching);
  updatePhoneSettings?.();
  updateDesktopConnection?.(online && !switching);
  details();
  const query = $("search").value.trim().toLowerCase();
  const projects = new Map();
  for (const s of snapshot.sessions || []) {
    if (!matchesFilter(s, query, $("archived").checked)) continue;
    if (!projects.has(s.project)) projects.set(s.project, []);
    const view = snapshot.views[s.id];
    const badges = sessionBadges(s, view, supportsLenses, phoneClient);
    if (supportsLenses && s.archived && query) badges.push({text:"▤", title:"Archived"});
    projects.get(s.project).push({
      id: s.id, name: s.name, state: supportsLenses ? knownState(view?.state) : view?.state || "unknown",
      stateHelp: stateLabel(view), showDetails: phoneClient && canAttach(view),
      pinned: Boolean(s.pinned), archived: Boolean(s.archived), subgroup: s.folder || "",
      badges,
      plain: phoneClient && phoneProjects?.[s.project]?.kind === "plain",
    });
  }
  lens.disabled = !supportsLenses || !snapshot.folder_rows?.length;
  lens.checked = !lens.disabled && folderFirst;
  folderProjects.disabled = phoneClient && !lens.checked;
  organization?.update?.();
  if (sessionEdit) sessionEdit.update();
  const emptyFolders = lens.checked && !query ? folds.emptyFolders(snapshot.sessions || []) : [];
  const orderedProjects = supportsLenses && !lens.checked ? projectGroupsInOrder(projects, folds.config) : projects;
  const layout = sessionGroups(orderedProjects, supportsLenses && snapshot.rows, lens.checked && snapshot.folder_rows, emptyFolders, folderProjects.checked);
  const groups = folds.prepare(layout, lens.checked, supportsLenses && !query);
  updateListState({ online, failed: watchDisconnects > 0, sessionCount: snapshot.sessions?.length || 0,
    hasRows: projects.size > 0, query, archived: $("archived").checked });
  const signature = JSON.stringify([selected, groups, lens.checked, projectEmoji, online, folds.pending, !!query]);
  if (signature === listSignature) {
    macBatch?.refresh();
    phoneBatch?.refresh();
    updateSessionCommands?.();
    if (desktop) refreshMacMenu();
    return;
  }
  listSignature = signature;
  if (desktop) updateSidebarSteps(groups);
  const phoneGroups = phoneListToolbar && groups.length ? document.createElement("div") : null;
  if (phoneGroups) {
    phoneGroups.className = "phone-list-groups";
    phoneGroups.classList.toggle("folder-first", lens.checked);
  }
  const items = phoneGroups || document.createDocumentFragment();
  for (const { name: groupName, sessions, kind, folded, subkind, subgroups } of groups) {
    const heading = document.createElement("h2");
    heading.textContent = groupName;
    if (supportsLenses && kind === "project") {
      heading.draggable = desktop && online;
      heading.dataset.dragProject = groupName;
    }
    if (kind === "project") addProjectEmoji(heading, groupName);
    if (supportsLenses) folds.disclosure(heading, kind, groupName, "", folded, sessions.length, !online || !!query);
    const header = folderHeader(heading, kind, groupName, "");
    if (phoneClient && online && kind === "project") header.append(organization.reorderHandle(groupName));
    items.append(header);
    if (folded) continue;
    let previousSubgroup = "";
    let container = items;
    for (const { id, name, state, stateHelp, showDetails, pinned, subgroup, badges } of sessions) {
      // Keep separate runs separate: gathering all members would move rows.
      if (subgroup !== previousSubgroup) {
        previousSubgroup = subgroup;
        container = items;
        if (subgroup) {
          container = document.createElement("div");
          container.className = "session-folder";
          if (kind === "folder") container.classList.add("in-folder");
          container.setAttribute("role", "group");
          container.setAttribute("aria-label", subgroup);
          const title = document.createElement("h3");
          title.textContent = subgroup;
          if (lens.checked) addProjectEmoji(title, subgroup);
          if (supportsLenses) folds.disclosure(title, subkind, subgroup, groupName, subgroups[subgroup].folded,
            subgroups[subgroup].count, !online || !!query);
          container.append(folderHeader(title, subkind, subgroup, groupName));
          items.append(container);
        }
      }
      if (subgroups[subgroup]?.folded) continue;
      // A linked Mac row has separate, keyboard-operable controls for its
      // name and links. Its background still selects and drags as before.
      const linked = macDesktop && badges.some(badge => badge.url);
      const row = document.createElement(linked ? "div" : "button");
      if (linked) row.tabIndex = -1;
      row.className = "row";
      // Rows under a folder indent one column, so their icons sit under the folder's name.
      if (kind === "folder" || (subgroup && subkind === "folder")) row.classList.add("in-folder");
      if (supportsLenses && online) {
        row.draggable = true;
        row.dataset.sessionId = id;
      }
      row.setAttribute("aria-current", String(id === selected));
      row.setAttribute("aria-label", `${name}: ${state}${pinned ? ", pinned" : ""}`);
      const dot = supportsLenses ? stateIcon(state, stateHelp) : document.createElement("span");
      if (!supportsLenses) dot.className = `dot ${state}`;
      const label = document.createElement(linked ? "button" : "span");
      label.className = "name";
      label.textContent = name;
      row.append(dot, label);
      if (pinned) {
        const pin = document.createElement("span");
        pin.className = "row-pin";
        pin.title = "Pinned";
        row.append(pin);
      }
      if (desktop && online) {
        row.setAttribute("aria-haspopup", "menu");
        row.setAttribute("aria-keyshortcuts", "Shift+F10 ContextMenu");
      }
      row.onclick = event => {
        // ⌘-click on the Mac, Ctrl-click elsewhere, adds a row to the selection.
        const add = macDesktop ? event.metaKey : event.ctrlKey;
        if (desktop && (add || event.shiftKey) && online) return macBatch.pick(id, event.shiftKey);
        // A phone row is a direct request for its terminal when the session is live.
        if (!(macDesktop && event.ctrlKey)) selectSession(id, { explicit: phoneClient });
      };
      // Swift's DoubleClickCatcher: attach a live session, or start a parked one.
      if (desktop) row.ondblclick = event => {
        if (event.metaKey || event.shiftKey || event.ctrlKey || macBatch.active || !online) return;
        selectSession(id);
        if (selected === id && !pane && !parkedLaunch) $("attach").click();
      };
      if (badges.length) row.setAttribute("aria-description", badges.map(badge => badge.label || badge.title).join(", "));
      if (linked) {
        for (const attr of ["aria-label", "aria-current", "aria-description", "aria-haspopup", "aria-keyshortcuts"]) {
          if (row.hasAttribute(attr)) label.setAttribute(attr, row.getAttribute(attr));
        }
        row.onkeydown = event => {
          if (event.target === row && ["Enter", " "].includes(event.key)) {
            event.preventDefault();
            row.click();
          }
        };
      }
      for (const badge of badges) row.append(drawBadge(badge, openRowTag));
      if (phoneClient && online) {
        const group = document.createElement("div");
        group.className = "session-with-details";
        group.append(row);
        if (showDetails) {
          const detailsButton = document.createElement("button");
          detailsButton.className = "row-details";
          detailsButton.textContent = "Details";
          detailsButton.setAttribute("aria-label", `Details for ${name}`);
          detailsButton.onclick = () => selectSession(id, { detailsOnly: true });
          group.append(detailsButton);
        }
        group.append(organization.reorderHandle(name));
        container.append(group);
      } else {
        container.append(row);
      }
    }
  }
  const focusedHeader = document.activeElement?.dataset.foldKey;
  // WebKit drops the scroll offset when the list's children are replaced.
  // Keep the first visible row where it was on screen.
  const list = $("sessions"), scroll = list.scrollTop;
  const keyed = () => [...list.querySelectorAll("[data-session-id], [data-fold-key]")];
  const key = el => el.dataset.sessionId ?? el.dataset.foldKey;
  const offset = el => el.getBoundingClientRect().top - list.getBoundingClientRect().top;
  const anchor = list.clientHeight ? keyed().find(el => el.getBoundingClientRect().bottom > list.getBoundingClientRect().top) : null;
  const anchorKey = anchor && key(anchor), anchorOffset = anchor && offset(anchor);
  list.replaceChildren(items);
  if (list.clientHeight) {
    list.scrollTop = scroll;
    const same = anchor && keyed().find(el => key(el) === anchorKey);
    if (same) list.scrollTop += offset(same) - anchorOffset;
  }
  macBatch?.refresh();
  phoneBatch?.refresh();
  updateSessionCommands?.();
  if (desktop) refreshMacMenu();
  if (focusedHeader) {
    const match = [...$("sessions").querySelectorAll(".list-disclosure")].find(el => el.dataset.foldKey === focusedHeader);
    match?.focus({ preventScroll: true });
  }
}

async function watch() {
  const snapshots = new Channel();
  let answered = false;
  let nextConfigRefresh = 0;
  let readingConfig;
  let watching = true;
  refreshListConfig = async function refreshProjectConfig(force = false) {
    if (!supportsLenses || (!force && (!snapshot.sessions?.length || Date.now() < nextConfigRefresh))) return;
    if (readingConfig) {
      if (!force) return;
      await readingConfig.catch(() => {});
    }
    if (!watching) return;
    readingConfig = sessionAction("Config");
    try {
      const config = await readingConfig;
      if (!watching || !config?.cfg) return;
      folds.setConfig(config.cfg);
      readThemes().then(themes => { if (watching) applyPalette(themes, config.cfg.theme); });
      const emoji = Object.assign(Object.create(null), config.project_emoji);
      for (const [project, options] of Object.entries(config.cfg.projects || {})) {
        if (options?.emoji) emoji[project] = options.emoji;
      }
      projectEmoji = emoji;
      if (phoneClient) phoneProjects = config.cfg.projects;
      else updateWaitingMenuEmoji();
      draw();
    } catch { /* Older or unavailable cores can still show the plain headings. */ }
    finally {
      readingConfig = undefined;
      nextConfigRefresh = Date.now() + 30000;
    }
  };
  let browserSessions;
  snapshots.onmessage = next => {
    answered = true;
    if (next.err && !next.sessions?.length) {
      updateReleaseNotes?.(null);
      if (terminalColors) terminalColors.disconnect();
      phoneNavigation++;
      online = false;
      updateUsage?.(null);
      watchDisconnects++;
      phoneChanges?.connectionChanged();
      $("status").textContent = `${computerLabel(activeComputer)} · Could not load sessions: ${next.err}`;
      draw();
      return;
    }
    if (!online && terminalColors) terminalColors.reconnect();
    online = true;
    phoneChanges?.connectionChanged();
    snapshot = next;
    if ((phoneClient || desktop) && host && !next.err) {
      const sessions = (next.sessions || []).map(s => s.id);
      const signature = JSON.stringify(sessions);
      if (signature !== browserSessions) {
        browserSessions = signature;
        sweepBrowsers(host, sessions).catch(() => { browserSessions = undefined; });
      }
    }
    updateReleaseNotes?.(next);
    updateUsage?.(next);
    if (supportsLenses) folds.watch(next);
    if (macDesktop) next.sessions?.forEach(mergeRightAvailable);
    refreshListConfig();
    for (const id of manualAttach) {
      if (!next.views[id] || next.views[id].state === "parked") manualAttach.delete(id);
    }
    for (const [id, retained] of panes) {
      if (retained.awaitingLive && next.views[id]?.state === "parked") continue;
      retained.awaitingLive = false;
      if (!next.views[id] || next.views[id].state === "parked") release(id, retained);
    }
    if (chat && !canAttach(next.views[chat.id])) {
      closeChat();
      if (phoneClient) details(); else updateInspector();
    }
    chat?.state(next.views[chat.id]?.state);
    showSessionCount();
    focusCreatedSession();
    draw();
    phoneNotices?.resolve();
  };
  try {
    await invoke("watch", { host, snapshots });
  } catch (error) {
    watching = false;
    updateReleaseNotes?.(null);
    if (terminalColors) terminalColors.disconnect();
    themeCatalogue = undefined;
    phoneNavigation++;
    online = false;
    updateUsage?.(null);
    watchDisconnects++;
    phoneChanges?.connectionChanged();
    const hint = (phoneClient || (desktop && activeComputer)) &&
      phoneConnectionHint(error, computerName(activeComputer), answered, desktop ? (macDesktop ? "Mac" : "computer") : "phone");
    $("status").textContent = hint || `${computerLabel(activeComputer)} disconnected · ${error}`;
    draw();
    watchRetry = setTimeout(() => { watchRetry = 0; watch(); }, 2000);
  }
}

// Coming back to the foreground, the Watch socket may be dead without knowing
// it yet. refresh_watch ends a dead one, so the retry above reconnects.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || switching) return;
  invoke("refresh_watch", {host}).catch(error => {
    if (watchRetry && String(error).includes("No active session list")) {
      clearTimeout(watchRetry);
      watchRetry = 0;
      watch();
    }
  });
});

function showSessionCount() {
  const computer = document.createElement("span");
  computer.textContent = `${computerLabel(activeComputer)} · `;
  if (!snapshot.err) computer.className = "connection-host";
  $("status").replaceChildren(computer, `${(snapshot.sessions || []).length} sessions`);
  if (snapshot.err) $("status").append(` · ${snapshot.err}`);
}

function closePane() {
  if (pane) release(selected, pane, false);
}

function detachPane(id = selected) {
  const retained = panes.get(id);
  if (!retained && chat?.id !== id) return;
  manualAttach.add(id);
  manualDetach.add(id);
  if (retained) return release(id, retained, false);
  // The chat holds no tmux client: Detach leaves it for the details, as it leaves the terminal.
  closeChat();
  updateInspector();
}

function release(id, retained, streamEnded = true) {
  if (retained === pane && showingPaneDetails) {
    showingPaneDetails = false;
    resetPaneBackButton();
  }
  panes.delete(id);
  const { instance, dispose } = retained;
  dispose();
  invoke("detach", { instance }).catch(console.error);
  if (retained !== pane) return;
  pane = null;
  $("terminal").hidden = true;
  $("placeholder").hidden = false;
  $("detach").hidden = true;
  $("pane-changes").hidden = true;
  if (phoneClient) {
    details();
    // The far end going away ends the terminal screen, as it does in the
    // native app: tmux exited, the session was killed or the core went down.
    if (streamEnded) leavePhoneSession();
  } else updateInspector();
}

const chatKey = id => `${host}|${id}`;
function closeChat() {
  if (!chat) return;
  chat.dispose();
  chat = null;
  $("chat").hidden = true;
  $("chat").replaceChildren();
  $("placeholder").hidden = !$("terminal").hidden;
  $("detach").hidden = $("pane-changes").hidden = true;
}
// Chat replaces the terminal: no tmux client stays attached behind it.
function openChat() {
  if (chat?.id === selected) return;
  closePane();
  closeChat();
  $("placeholder").hidden = true;
  $("terminal").hidden = true;
  $("chat").hidden = false;
  // The terminal's header, with Terminal in place of Chat.
  $("detach").hidden = false;
  $("pane-changes").hidden = !phoneClient;
  const root = snapshot.sessions?.find(s => s.id === selected)?.worktree_path;
  const openUrl = url => iosClient && phoneTag ? phoneTag.open(url) : openWeb(url);
  chat = mountChat($("chat"), { invoke, Channel, host, id: selected, root, openUrl, action: sessionAction, onTerminal: () => showChat(false) });
  chat.state(snapshot.views?.[selected]?.state);
  updateInspector();
}
function rememberChat(on) {
  if (on) chatSessions.add(chatKey(selected));
  else chatSessions.delete(chatKey(selected));
  localStorage.setItem("chatSessions", JSON.stringify([...chatSessions]));
}
function showChat(on) {
  rememberChat(on);
  if (on) openChat();
  else { closeChat(); openPane(); }
}
function updateViewToggle() {
  const session = snapshot.sessions?.find(s => s.id === selected);
  const toggle = $("view-toggle");
  // A terminal action, like Detach: shown while the terminal or chat is. Every
  // agent gets it: the core checks the pane and refuses chat when claude isn't running there.
  toggle.hidden = !session || showingPaneDetails ||
    ($("terminal").hidden && !chat);
  const label = chat ? "Terminal" : "Chat";
  toggle.dataset.mode = chat ? "chat" : "terminal";
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
  toggle.querySelector(".header-label").textContent = label;
  toggle.querySelector("path").setAttribute("d", chat ? "M4 6l6 6-6 6m8 0h8" : "M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z");
}
$("view-toggle").onclick = () => showChat(!chat);

function openPane({ justLaunched = false } = {}) {
  phoneNavigation++;
  if (switching) return;
  if (chat) { rememberChat(false); closeChat(); }
  closePane();
  $("pane-error").textContent = "";
  // getRandomValues is available even on WKWebView versions that do not
  // expose secure-context randomUUID() on a custom application URL scheme.
  const instance = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  $("placeholder").hidden = true;
  if (phoneClient) detailStatusKey = null;
  $("terminal").hidden = false;
  updateInspector();
  $("detach").hidden = false;
  $("pane-changes").hidden = !phoneClient;
  const bytes = new Channel();
  const reconnected = new Channel();
  const streamNotice = new Channel();
  streamNotice.onmessage = message => { if (pane?.instance === instance) showNotice(message); };
  let streamGeneration = 0;
  reconnected.onmessage = generation => { streamGeneration = generation; };
  const id = selected;
  // The phones raise the software keyboard on entry only for a session waiting for input.
  const waiting = phoneClient && snapshot.views[id]?.state === "needs-input";
  manualAttach.delete(id);
  const surface = document.createElement("div");
  surface.className = "terminal-surface";
  // Native checks (tests/mac_browser.py) address the pane by it, as the page does.
  surface.dataset.instance = instance;
  if (nativePhone) surface.classList.add("native-phone-terminal");
  $("terminal").append(surface);
  const current = () => panes.get(id)?.instance === instance;
  let visibilityEpoch = 0;
  const visible = () => current() && pane?.instance === instance && selected === id && !switching &&
    !showingPaneDetails && !document.querySelector("dialog[open]");
  const foreground = () => visible() && online;
  function capturePane() {
    const epoch = visibilityEpoch, generation = streamGeneration, disconnects = watchDisconnects, originalHost = host;
    return () => foreground() && originalHost === host && epoch === visibilityEpoch &&
      generation === streamGeneration && disconnects === watchDisconnects;
  }
  const phoneGhostty = phoneGhosttyBridge && phoneUsesGhostty() ? phoneGhosttyBridge : null;
  const native = $("renderer").value === "native" || !!phoneGhostty;
  const begin = (cols, rows) => !switching && invoke("attach", { request: {host, id, instance, cols, rows, native}, bytes, reconnected, streamNotice })
    .catch(error => {
      if (pane?.instance !== instance) return;
      $("pane-error").textContent = String(error);
      const deleted = deletingSession === id || !snapshot.sessions?.some(s => s.id === id);
      if (phoneClient && !deleted) showAlert(String(error)); // The screen closes next; keep the reason.
    })
    .finally(() => {
      if (!current()) return;
      if (macDesktop && !host) manualAttach.add(id);
      release(id, panes.get(id));
    });
  // Serialize input and resize IPC calls so a paste cannot overtake a keystroke.
  let pending = Promise.resolve();
  const send = (method, args, stillCurrent) => {
    // A delayed IPC call can outlive both the outage and the next Watch tick.
    const remoteKeys = host && method === "keys";
    const watchAtInput = watchDisconnects;
    if (method === "keys") args.generation = streamGeneration;
    if (remoteKeys && !online) return;
    pending = pending.then(() => {
      if (current() && (!stillCurrent || stillCurrent()) && (!remoteKeys || watchAtInput === watchDisconnects)) {
        return invoke(method, { instance, ...args });
      }
    }).catch(console.error);
    return pending;
  };
  function selectMacWindow(delta) {
    if (foreground() && canAttach(snapshot.views[id])) {
      sessionAction("SelectWindow", {id, delta}).catch(error => showAlert(String(error)));
    }
  }
  // A remote computer's dev server opens in the session browser, as on the phones (a window on every desktop).
  const browseMac = desktop && (url => {
    if (!host || !isDevServer(url)) return false;
    invoke("mac_browser", { instance, url }).catch(error => showAlert(String(error)));
    return true;
  });
  // Windows and Ubuntu preview text files the same way, and open a temporary copy of an image
  // or PDF with the system's default app (the same command). Ubuntu shows the folder on failure.
  const readMacLink = desktop && macTerminalFileReader({
    capture: capturePane, read: path => sessionAction("ReadFile", { id, path }),
    preview: (path, reply) => openTerminalFile(id, path, reply),
    openCopy: (name, data) => invoke("open_mac_terminal_binary", { host, instance, name, data }),
    reveal: !host && (path => invoke("reveal_mac_terminal_file", { instance, id, path })),
    notice: showAlert,
  });
  const phoneLink = (iosClient || android) && {
    read: path => sessionAction("ReadFile", { id, path }),
    async present(destination) {
      if (android) {
        // The terminal honors "Open PRs in MergeRight" too, as on the iPhone.
        // A dev server opens in the in-app browser, through the computer, as on the iPhone.
        if (destination.web && isDevServer(destination.web.url)) {
          return androidPreview({ browser: { host, session: id, url: destination.web.url } });
        }
        const merge = destination.web && mergeRightLinks() && mergeRightURL(destination.web.url);
        if (merge && await androidPreview.mergeRightInstalled()) return androidPreview({ web: { url: merge } });
        return androidPreview(destination, showTerminalFile);
      }
      if (destination.file) {
        const text = iphoneTerminalText(destination.file);
        if (text !== null) return showTerminalFile(destination.file.name, text);
      }
      return destination.web && isDevServer(destination.web.url)
        ? invoke("phone_browser", { instance, url: destination.web.url })
        : invoke("phone_terminal_link", { destination, mergeRight: mergeRightLinks() });
    },
    notice: showAlert,
  };
  if (phoneGhostty) {
    let latestLink = 0;
    pane = openPhoneGhostty(phoneGhostty, {
      instance, surface, visible, send, begin, fontSize: savedPhoneTerminalSize(),
      colors: terminalColors,
      dismissNotice: notices.dismissNative,
      getAgent: () => snapshot.sessions?.find(session => session.id === id)?.agent || "claude",
      activateLink: text => {
        const request = ++latestLink;
        const current = capturePane();
        return activatePhoneTerminalLink(text, { ...phoneLink, current: () => request === latestLink && current() });
      },
      fileOptions: { capturePane, save: payload => sessionAction("SaveFile", payload),
        trigger: $("pane-attach-files"), notice: showAlert },
    });
    pane.rendererLabel = "Ghostty";
    panes.set(id, pane);
    pane.awaitingLive = justLaunched && snapshot.views[id]?.state === "parked";
    updateInspector();
    pane.open({ keyboard: waiting });
    return;
  }
  if (native) {
    surface.classList.add("native-mac-terminal");
    const handler = window.webkit.messageHandlers.moomuxGhostty;
    let modalBlocked = false;
    function syncModal() {
      const blocked = !!document.querySelector("dialog:modal");
      if (modalBlocked === blocked) return;
      modalBlocked = blocked;
      handler.postMessage({ op: "modal", instance, blocked });
    }
    const place = op => {
      const rect = surface.getBoundingClientRect();
      if (rect.width && rect.height) handler.postMessage({
        op, instance, remote: !!host, ...rect.toJSON(), viewportWidth: innerWidth, viewportHeight: innerHeight,
      });
    };
    const observer = new ResizeObserver(() => place("layout"));
    let attached = false;
    const input = ({detail}) => {
      if (detail.instance !== instance) return;
      if (typeof detail.data.noticeDismissed === "number") {
        notices.dismissNative(panes.get(id), detail.data.noticeDismissed);
        return;
      }
      if (typeof detail.data.terminalLink === "string") {
        if (macDesktop && readMacLink && attached && foreground()) activateMacTerminalLink(detail.data.terminalLink, readMacLink, browseMac);
        return;
      }
      if (detail.data.toggleInfo === true) {
        if (foreground()) $("terminal-info").click();
        return;
      }
      const { keys, cols, rows } = detail.data;
      const delta = detail.data.windowDelta;
      if (delta === 1 || delta === -1) {
        if (attached) selectMacWindow(delta);
        return;
      }
      if (cols > 0 && rows > 0) {
        if (attached) send("resize", {cols, rows});
        else { attached = true; begin(cols, rows); }
      } else if (keys && attached) send("keys", {data: keys});
    };
    let currentDrop;
    // No drop epoch here: the capturePane() guard covers a pane switch.
    pane = { instance, renderer: "native", rendererLabel: "Ghostty", syncModal,
      pickFiles: () => pickAndUploadFiles(capturePane(), payload => sessionAction("SaveFile", payload),
        text => handler.postMessage({op:"paste", instance, text}), showAlert),
      async drop(op, name, base64, epoch) {
      if (op === "begin") currentDrop = capturePane();
      if (!host || !currentDrop?.()) return false;
      if (op === "error") showAlert(name);
      if (op === "file") {
        const same = currentDrop;
        try {
          const file = new File([Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))], name);
          await uploadDroppedFile(file, same, payload => sessionAction("SaveFile", payload),
            text => handler.postMessage({op:"paste", instance, text, epoch}));
        } catch (error) { if (same()) showAlert(`${name}: ${error}`); }
      }
      return currentDrop();
    }, showNotice(message, noticeID = 0) {
      handler.postMessage({op: "notice", instance, message, noticeID});
    }, setOcclusions(rects) {
      handler.postMessage({ op: "occlusion", instance, rects, viewportWidth: innerWidth, viewportHeight: innerHeight });
    }, hide(hidden, { switchingSession = false } = {}) {
      syncModal();
      if (hidden) visibilityEpoch++;
      // Modal presentation has its own visibility state. Only switching
      // sessions hides a retained native pane beyond the life of a dialog.
      if (hidden && !switchingSession) return;
      if (!hidden) place("layout");
      handler.postMessage({op: hidden ? "hide" : "show", instance});
    }, dispose() {
      observer.disconnect();
      surface.remove();
      window.removeEventListener("ghostty-input", input);
      handler.postMessage({op: "close", instance});
    }};
    panes.set(id, pane);
    pane.awaitingLive = justLaunched && snapshot.views[id]?.state === "parked";
    if (desktop && revealHints.delete(id)) infoInstance = instance;
    updateInspector();
    window.addEventListener("ghostty-input", input);
    place("open");
    syncModal();
    observer.observe(surface);
    return;
  }
  const desktopFontSize = macDesktop ? 13.29 : 13;
  // Remembered across panes and reloads; the reset zoom clears it.
  const savedSize = Number(localStorage.getItem("desktopTerminalFontSize"));
  const terminal = new Terminal({
    // Menlo for text; the bundled symbols font fills in Nerd Font icons.
    fontFamily: "Menlo, \"Cascadia Mono\", Consolas, \"DejaVu Sans Mono\", \"Symbols Nerd Font Mono\", monospace",
    // Match Ghostty's 8 pt cell advance for 13 pt Menlo with xterm's fractional font metrics.
    fontSize: phoneClient ? phoneTerminalFont(savedPhoneTerminalSize()) :
      desktop && savedSize >= 8.29 && savedSize <= 40.29 ? savedSize : desktopFontSize,
    // WKWebView measures taller Menlo glyphs than the browser preview.
    // Both multipliers target the Swift phone pane's 22-point default row.
    lineHeight: nativePhone ? 1.23 : phoneClient ? 1.38 : 1,
    screenReaderMode: terminalReader.checked,
    allowProposedApi: true, // terminal.unicode, for the Unicode 11 widths below.
    // Answer size queries (CSI 14t/16t/18t): tmux needs the cell size in pixels
    // before it will send a Sixel image to this client. Read-only reports.
    windowOptions: { getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true },
    theme: desktop
      ? { background: "#282c34", foreground: "#fff", green: "#b4bd68" }
      : { background: "#181a1d" },
  });
  // Windows and Ubuntu: a remote dev server opens in the session browser, other links in MergeRight or the browser.
  if (desktop) installMacTerminalLinks(terminal, readMacLink, macDesktop ? { browse: browseMac }
    : { open: url => browseMac(url) || openWebMerge(url).catch(error => showAlert(String(error))) });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(surface);
  // Inline images (Sixel and iTerm2 IIP). Inside tmux they need `allow-passthrough on`.
  // Each retained pane keeps its own images; 16 MB each (default 128) keeps phones within memory.
  terminal.loadAddon(new ImageAddon({ storageLimit: 16 }));
  // Emoji and symbol widths as tmux counts them, so the cursor stays in the right cell.
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = "11";
  // OSC 52 copies (tmux set-clipboard, vim) reach the system clipboard. Reads are
  // refused, so a program on the other computer cannot see what the user copied.
  // The constructor is (base64, provider), whatever 0.1.0's typings say.
  terminal.loadAddon(new ClipboardAddon(undefined, {
    readText: () => "",
    // WebViews can refuse a clipboard write without a user gesture, so every app
    // writes natively (Android through MainActivity's bridge).
    // Only the clipboard target ("c", or tmux's empty one) is written. An empty payload
    // (a clear, or base64 the addon could not decode) is ignored, so a remote program
    // cannot wipe the clipboard. Only the pane on screen may copy, and every copy shows
    // its size, start and end, so a command planted in output is seen before a paste.
    writeText(selection, text) {
      if (!text || !(selection === "" || selection.includes("c"))) return;
      if (!current() || pane?.instance !== instance || surface.inert) return;
      return copyFromTerminal(text, invoke).then(() => showNotice(copyNotice(text)), () => {});
    },
  }));
  // GPU rendering is the default (localStorage xtermWebgl = "false" opts out). Browser
  // tests read the DOM rows, so automation skips it unless a test asks.
  // On context loss (sleep, GPU reset) xterm falls back to the DOM renderer.
  // `webgl` stays set only while the GPU renderer is live; Details shows which one draws.
  // WebKit keeps only about 16 live WebGL contexts, so a pane retained behind another
  // session gives its context back and makes a new one when shown again.
  let webgl = null;
  const wantsWebgl = window.moomuxTestWebgl || (!navigator.webdriver && localStorage.getItem("xtermWebgl") !== "false");
  const dropWebgl = () => { webgl?.dispose(); webgl = null; };
  const startWebgl = () => {
    if (!wantsWebgl || webgl) return;
    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => { if (webgl === addon) dropWebgl(); details(); });
      terminal.loadAddon(addon);
      webgl = addon;
    } catch { /* No WebGL here: keep the DOM renderer. */ }
  };
  startWebgl();
  // A stale glyph cache (WebGL texture atlas) draws garbled letters. Rebuild it whenever
  // what it was built for may have changed: fonts loaded (canvas text never asks the page
  // for the icon font, so load it explicitly), a new pixel density (moving between
  // displays), or the app coming back from the background or sleep (visibilitychange).
  const glyphEvents = new AbortController();
  const signal = glyphEvents.signal;
  // Only the GPU renderer has an atlas. A hidden pane rebuilds when it is next shown.
  let staleGlyphs = false;
  const refreshGlyphs = () => {
    if (signal.aborted || !webgl) return;
    if (surface.inert) { staleGlyphs = true; return; }
    staleGlyphs = false;
    terminal.clearTextureAtlas();
    terminal.refresh(0, terminal.rows - 1);
  };
  document.fonts?.load("13px \"Symbols Nerd Font Mono\"", "\ue0a0").then(refreshGlyphs, () => {});
  // Only fonts this terminal draws with: its own family or the icon font.
  document.fonts?.addEventListener("loadingdone", event => {
    const families = `${terminal.options.fontFamily},"Symbols Nerd Font Mono"`;
    if (event.fontfaces?.some(face => families.includes(face.family.replace(/^"|"$/g, "")))) refreshGlyphs();
  }, { signal });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshGlyphs(); }, { signal });
  const watchDensity = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    .addEventListener("change", () => { refreshGlyphs(); watchDensity(); }, { once: true, signal });
  watchDensity();
  if (macDesktop) terminal.textarea.setAttribute("aria-description", $("manage").title);
  const disposeMacSwipe = macDesktop && installMacXtermSwipe(terminal, instance, foreground, selectMacWindow);
  // Windows and Ubuntu upload to a remote computer; Ubuntu types the paths of a local one.
  const dropOptions = {
    openCode: snapshot.sessions?.find(session => session.id === id)?.agent === "opencode",
    capture: capturePane, focus: () => terminal.focus(), paste: text => terminal.paste(text), notice: showAlert,
  };
  const save = payload => sessionAction("SaveFile", payload);
  if (macDesktop || (desktop && host && !ubuntuDesktop)) installMacTerminalDrop(surface, {
    ...dropOptions, remote: !!host, save,
  });
  // Without Tauri's event API (an older bridge, or a test stub) there are no drop paths; the pane still opens.
  else if (ubuntuDesktop && (host || window.moomuxLocalSocket) && window.__TAURI__?.event) installLocalPathDrop(surface, {
    ...dropOptions, signal, listen: (name, handler) => window.__TAURI__.event.listen(name, handler),
    upload: host && { save, read: path => invoke("read_dropped_file", { path }) },
  });
  const cancelLinks = phoneLink && installPhoneTerminalLinks(terminal, {
    ...phoneLink,
    capture() {
      const active = capturePane();
      return () => active() && !surface.inert && !document.hidden;
    },
  });
  // Observe before pinch takes ownership of a second finger.
  const disposeSwipe = phoneClient && installPhoneWindowSwipe(surface, terminal, capturePane, cancelLinks,
    delta => {
      if (snapshot.sessions?.some(s => s.id === id) && canAttach(snapshot.views[id])) {
        sessionAction("SelectWindow", { id, delta }).catch(() => {});
      }
    }, () => {
      if (history.state?.phoneSession === id && history.state.host === host) $("back").click();
    });
  const disposeSize = phoneClient && installPhoneTerminalSize(terminal, fit, surface);
  const disposeScroll = phoneClient && installPhoneTerminalScroll(surface, terminal);
  const phoneSelection = phoneClient && installPhoneSelection(surface, terminal, capturePane, cancelLinks, showAlert);
  const disposeCursor = nativePhone && installPhoneTerminalCursor(terminal, instance, capturePane,
    (text, current) => send("keys", { data: Array.from(new TextEncoder().encode(text)) }, current));
  const androidKeys = android && installAndroidInput(terminal, surface);
  // xterm.js sends a plain Return for Shift+Return. Send Esc Return, the newline
  // that Claude Code and Codex read, as their terminal setup does for VS Code.
  terminal.attachCustomKeyEventHandler(event => {
    if (event.key === "Enter" && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.type === "keydown") terminal.input("\x1b\r", true);
      return false;
    }
    return androidKeys ? androidKeys(event) : true;
  });
  const keybar = installKeybar(terminal, ios || android
    ? () => snapshot.sessions?.find(session => session.id === id)?.agent || "claude"
    : null, phoneClient ? {
      capturePane() {
        const generation = streamGeneration, disconnects = watchDisconnects, originalHost = host;
        return () => current() && pane?.instance === instance && originalHost === host && online && !switching &&
          generation === streamGeneration && disconnects === watchDisconnects;
      },
      save: payload => sessionAction("SaveFile", payload),
    } : null);
  fit.fit();
  bytes.onmessage = buffer => {
    if (current()) terminal.write(new Uint8Array(buffer));
  };
  const observer = new ResizeObserver(() => { if (!surface.inert && surface.clientWidth) fit.fit(); });
  pane = { instance, renderer: "web", get rendererLabel() { return `xterm.js (${webgl ? "WebGL" : "DOM"})`; },
    insertSnippet: (choice, agent) => insertSnippet(terminal, choice, agent),
    editSnippets: () => terminalSnippets().edit(terminal),
    pickFiles: keybar.pickFiles ?? (desktop ? () => {
      if (visible()) pickAndUploadFiles(capturePane(), payload => sessionAction("SaveFile", payload),
        text => terminal.paste(text), showAlert, { convert: !!host });
    } : undefined), keyboardDismissed: keybar.keyboardDismissed, zoom(command) {
    if (!desktop || !visible()) return;
    const size = command === "zoom-reset" ? desktopFontSize :
      terminal.options.fontSize + (command === "zoom-in" ? 1 : -1);
    terminal.options.fontSize = Math.max(8.29, Math.min(40.29, size));
    if (command === "zoom-reset") localStorage.removeItem("desktopTerminalFontSize");
    else localStorage.setItem("desktopTerminalFontSize", String(terminal.options.fontSize));
    fit.fit();
  }, restoreBrowserFocus() {
    if (!visible() || surface.inert) return;
    // Native presentation can leave the textarea selected in the DOM even
    // though UIKit has dropped its first responder and software keyboard.
    if (document.activeElement === terminal.textarea) terminal.blur();
    terminal.focus();
  }, setScreenReader(enabled) {
    terminal.options.screenReaderMode = enabled;
  }, hide(hidden, { switchingSession = false } = {}) {
    if (!hidden && showingPaneDetails) return;
    if (hidden && switchingSession) dropWebgl();
    if (!hidden) startWebgl();
    if (hidden) visibilityEpoch++;
    if (hidden && cancelLinks) cancelLinks();
    if (hidden && phoneSelection) phoneSelection.reset();
    keybar.hide(hidden);
    surface.inert = hidden;
    surface.style.visibility = hidden ? "hidden" : "";
    if (!hidden) { if (staleGlyphs) refreshGlyphs(); fit.fit(); terminal.focus(); }
  }, dispose() {
    if (cancelLinks) cancelLinks();
    if (terminalColors) terminalColors.detach(terminal);
    if (disposeSwipe) disposeSwipe();
    if (disposeMacSwipe) disposeMacSwipe();
    if (disposeSize) disposeSize();
    if (disposeScroll) disposeScroll();
    if (phoneSelection) phoneSelection.dispose();
    if (disposeCursor) disposeCursor();
    keybar.dispose();
    glyphEvents.abort();
    observer.disconnect();
    terminal.dispose();
    surface.remove();
  } };
  panes.set(id, pane);
  pane.awaitingLive = justLaunched && snapshot.views[id]?.state === "parked";
  if (desktop && revealHints.delete(id)) infoInstance = instance;
  updateInspector();
  begin(terminal.cols, terminal.rows);
  if (terminalColors) terminalColors.attach(terminal);
  terminal.onData(text => send("keys", { data: Array.from(new TextEncoder().encode(text)) }));
  terminal.onResize(size => send("resize", size));
  observer.observe(surface);
  // A focus inside the row tap raises the keyboard. Keep focus, with the keyboard down.
  if (phoneClient && !waiting) keybar.focusHidden();
  else terminal.focus();
  // Without a tap (a notification), Android WebView keeps the keyboard down; MainActivity raises it.
  if (android && waiting) window.moomuxAndroidKeyboard?.postMessage("show");
}

if (macDesktop) window.moomuxGhosttyDrop = (instance, op, name, base64, epoch) =>
  pane?.instance === instance && pane.drop ? pane.drop(op, name, base64, epoch) : false;

async function launchParked(agent) {
  const id = selected, navigation = phoneNavigation;
  if (!updateParkedPicker || parkedLaunch || pane || !online || switching || snapshot.views[id]?.state !== "parked") return;
  parkedLaunch = id;
  const current = () => selected === id && phoneNavigation === navigation && online && !switching &&
    !pane && !document.querySelector("dialog[open]") && snapshot.sessions.some(session => session.id === id);
  $("pane-error").textContent = "";
  details();
  try {
    const reply = await sessionAction(agent ? "StartFresh" : "EnsureTmux", agent ? {id, agent} : {id});
    if (!current()) return;
    if (reply?.hint) { createHints.set(id, reply.hint); revealHints.add(id); }
    else createHints.delete(id);
    openPane({ justLaunched: true });
  } catch (error) {
    if (current()) $("pane-error").textContent = agent && String(error).includes('unknown method "StartFresh"')
      ? "This core is too old to start a fresh conversation. Upgrade moomux on the selected computer." : String(error);
  } finally {
    parkedLaunch = null;
    details();
  }
}
$("attach").onclick = () => showingPaneDetails ? $("back").click() :
  updateParkedPicker && snapshot.views[selected]?.state === "parked" ? launchParked() : openPane();
const renderer = $("renderer");
const supportsGhostty = macDesktop && !!window.webkit?.messageHandlers?.moomuxGhostty;
if (supportsGhostty) {
  const dialogs = new MutationObserver(() => pane?.syncModal?.());
  dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
}
// xterm.js by default; Ghostty when chosen in Settings.
renderer.value = supportsGhostty && localStorage.getItem("macTerminalRenderer") === "native" ? "native" : "web";
renderer.disabled = !supportsGhostty;
$("settings-renderer").textContent = supportsGhostty
  ? "Changes apply the next time you attach. The current terminal stays connected."
  : "This build includes xterm.js only.";
renderer.onchange = () => localStorage.setItem("macTerminalRenderer", renderer.value);
$("detach").onclick = () => detachPane();
$("search").oninput = draw;
function focusSearch() {
  if (desktop) desktopToolbar.showSidebar();
  if (!$("search").getClientRects().length) document.body.classList.remove("selected");
  $("search").focus();
}
if (desktop) {
  const search = $("search");
  search.setAttribute("aria-keyshortcuts", macDesktop ? "Meta+F" : "Control+F");
  document.addEventListener("keydown", event => {
    const findModifier = macDesktop ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (window.webkit?.messageHandlers?.moomuxSessionMenu ||
        event.key.toLowerCase() !== "f" || !findModifier || event.altKey || event.shiftKey ||
        event.defaultPrevented || event.isComposing || (!sessionShortcutAllowed() && document.activeElement !== search) ||
        document.querySelector("dialog[open]")) return;
    if (!macDesktop && document.activeElement.closest("#terminal .xterm")) return;
    event.preventDefault();
    event.stopPropagation();
    focusSearch();
  }, { capture: true });
}
// Terminal text size: the Mac's View menu sends these commands; elsewhere Ctrl +, − and 0.
// preventDefault also keeps the webview from zooming the whole page.
if (desktop && !macDesktop) document.addEventListener("keydown", event => {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  const command = { "=": "zoom-in", "+": "zoom-in", "-": "zoom-out", "0": "zoom-reset" }[event.key];
  if (!command || !pane?.zoom || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  pane.zoom(command);
}, { capture: true });
// Next and previous tmux window: Ctrl+PageDown and Ctrl+PageUp (⌘ on the Mac), the swipe's switch.
// Windows and Ubuntu also get the Mac menu's commands as Ctrl shortcuts, outside the terminal and
// text fields. Ctrl+Alt+Arrows (GNOME workspaces) and Ctrl+Alt+Shift+A (AltGr) are not used.
const ctrlCommands = { r: "refresh", "shift+a": "show-archived", enter: "attach", "shift+d": "detach",
  i: "info", g: "review", d: "diff", "shift+r": "edit", t: "tags", e: "archive", "shift+k": "kill",
  backspace: "delete", n: "new", ",": "settings", "shift+f": "group", "alt+s": "sidebar",
  arrowdown: "next", arrowup: "previous", "shift+arrowup": "up", "shift+arrowdown": "down" };
if (desktop) document.addEventListener("keydown", event => {
  const modifier = macDesktop ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modifier || event.defaultPrevented || event.isComposing || event.repeat ||
      document.querySelector("dialog[open], .mac-row-menu:not([hidden])")) return;
  if ((event.key === "PageDown" || event.key === "PageUp") && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (pane === panes.get(selected) && !switching && !$("terminal").hidden && canAttach(snapshot.views[selected])) {
      sessionAction("SelectWindow", { id: selected, delta: event.key === "PageDown" ? 1 : -1 })
        .catch(error => showAlert(String(error)));
    }
    return;
  }
  if (macDesktop || !sessionShortcutAllowed()) return;
  const key = (event.altKey ? event.code.replace(/^Key/, "") : event.key).toLowerCase();
  const command = ctrlCommands[`${event.shiftKey ? "shift+" : ""}${event.altKey ? "alt+" : ""}${key}`];
  const state = sessionMenuState();
  const actions = { settings: true, ...workspaceActions(), ...state?.actions };
  if (!command || !Object.hasOwn(actions, command)) return;
  event.preventDefault();
  Promise.resolve(runSessionCommand(command, state?.id ?? null, actions[command])).catch(error => showAlert(String(error)));
}, { capture: true });
$("archived").onchange = draw;
function returnToList() {
  phoneNavigation++;
  closePane();
  closeChat();
  const returning = document.body.classList.contains("selected");
  document.body.classList.remove("selected");
  if (phoneClient && returning) $("sessions").scrollTop = phoneListScroll;
  detailStatusKey = null;
}
let leavingPhonePane = false;
function goBackPhone(steps = 1) {
  if (leavingPhonePane) return;
  leavingPhonePane = true;
  history.go(-steps);
}
function leavePhoneSession() {
  if (!document.body.classList.contains("selected")) return;
  if (!history.state?.phoneSession) return returnToList();
  // Details adds a history entry above the terminal. Skip both when leaving
  // the session, even if the terminal stream has already ended.
  goBackPhone(history.state.paneDetails ? 2 : 1);
}
let removingChangesHistory = false;
// Android's activity delegates system Back to the WebView's history. A guard
// entry lets Back unwind the review even when it was opened from the session list.
function pushChangesHistory() {
  if (android && !removingChangesHistory && !history.state?.phoneChanges)
    history.pushState({ ...history.state, phoneChanges: true }, "");
}
function removeChangesHistory() {
  if (!android || !history.state?.phoneChanges) return;
  removingChangesHistory = true;
  history.back();
}
function resetPaneBackButton() {
  $("back").setAttribute("aria-label", showingPaneDetails ? "Back to terminal" : "‹ Sessions");
  $("back").title = showingPaneDetails ? "Back to terminal" : "Back to sessions";
}
function setPaneDetails(show) {
  showingPaneDetails = show;
  $("terminal").hidden = show;
  $("placeholder").hidden = !show;
  $("detach").hidden = show;
  $("pane-changes").hidden = show;
  resetPaneBackButton();
  if (show) $("placeholder").scrollTop = 0;
  pane.hide(show);
  details();
}
$("back").onclick = () => {
  if (!phoneClient || !history.state?.phoneSession) return returnToList();
  if (leavingPhonePane) return;
  // Restore keyboard focus inside the user's tap (WKWebView gesture requirement).
  if (showingPaneDetails) {
    phoneNavigation++;
    setPaneDetails(false);
  }
  goBackPhone();
};
if (phoneClient) {
  $("detail-folder").onclick = () => organization.open(selected, $("detail-folder"));
  $("detail-copy-path").onclick = () => {
    const path = snapshot.sessions?.find(s => s.id === selected)?.worktree_path;
    if (path) copyText(path).then(() => showNotice("Copied worktree path"), e => showAlert(`Couldn’t copy: ${e}`));
  };
  $("detail-rename").onclick = () => sessionEdit.open(selected);
  $("detail-tags").onclick = () => sessionEdit.open(selected, true);
  window.addEventListener("moomux-browser-done", ({detail}) => {
    if (pane?.instance === detail) pane.restoreBrowserFocus?.();
  });
  // xterm: iOS raises the keyboard only for a user tap, so let the next tap
  // refocus. Ghostty's native view can take focus back right away.
  window.addEventListener("moomux-preview-done", () =>
    pane?.keyboardDismissed ? pane.keyboardDismissed() : pane?.restoreBrowserFocus?.());
  $("pane-browser").onclick = () => {
    if (!pane || !$("manage-sheet").open) return;
    const { instance } = pane;
    $("manage-sheet").close();
    const open = androidPreview ? androidPreview({ browser: { host, session: selected } })
      : invoke("phone_browser", { instance });
    open.catch(error => showAlert(String(error)));
  };
  $("pane-attach-files").onclick = () => {
    if (!pane?.pickFiles || !$("manage-sheet").open) return;
    $("manage-sheet").close();
    pane.hide(false);
    // Opening the shared input must stay in the user's WebKit tap.
    pane.pickFiles();
  };
  $("pane-computer").onclick = () => {
    $("manage-sheet").close();
    chooseComputer();
  };
  $("pane-detach").onclick = () => {
    $("manage-sheet").close();
    detachPane();
  };
  $("pane-details").onclick = () => {
    if (!pane || !$("manage-sheet").open) return;
    $("manage-sheet").close();
    history.pushState({phoneSession:selected, host, paneDetails:pane.instance}, "");
    phoneNavigation++;
    setPaneDetails(true);
  };
  // Reload starts on the list, even when restoring a previous WebKit entry.
  history.scrollRestoration = "manual";
  history.replaceState(null, "");
  window.addEventListener("popstate", ({state}) => {
    leavingPhonePane = false;
    if (removingChangesHistory) {
      removingChangesHistory = false;
      if ($("diff-sheet").open) pushChangesHistory();
      return;
    }
    if (android && state?.phoneChanges) return;
    if (android && phoneChanges.back()) {
      if ($("diff-sheet").open) pushChangesHistory();
      return;
    }
    if (document.body.classList.contains("selected") && document.querySelector("dialog[open]")) {
      history.pushState({phoneSession:selected, host, ...(showingPaneDetails && {paneDetails:pane.instance})}, "");
      return;
    }
    if (pane && state?.host === host && selected === state.phoneSession) {
      phoneNavigation++;
      setPaneDetails(state.paneDetails === pane.instance);
      return;
    }
    if (state?.host === host && snapshot.sessions?.some(s => s.id === state.phoneSession)) {
      // A forward gesture restores details without waking or attaching a pane.
      selectSession(state.phoneSession, { detailsOnly: true, autoAttach: false });
    } else returnToList();
  });
}
function readComputers() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("computers")); } catch { saved = []; }
  const computers = new Set(Array.isArray(saved) ? saved.map(normalizeHost).filter(Boolean) : []);
  // The previous chooser stored only its active hostname.
  if (activeComputer && !computers.has(activeComputer)) {
    computers.add(activeComputer);
    localStorage.setItem("computers", JSON.stringify([...computers]));
  }
  return computers;
}
const computers = readComputers();
if (phoneListToolbar) {
  const computerTitle = document.createElement("span");
  computerTitle.id = "phone-computer-title";
  $("computer").replaceChildren(computerTitle);
  const aside = $("sessions").closest("aside");
  aside.classList.add("phone-list");
  const header = $("computer").parentElement;
  const menu = document.createElement("button");
  menu.setAttribute("aria-label", "List options");
  const options = document.createElement("div");
  options.id = "phone-list-options";
  options.popover = "auto";
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", "List filters");
  options.addEventListener("beforetoggle", event => {
    if (event.newState === "open")
      options.style.setProperty("--phone-list-menu-top", `${menu.getBoundingClientRect().bottom}px`);
  });
  const recent = $("recent-messages");
  options.append($("lens-control"), $("archived").parentElement, recent, $("about"));
  recent.addEventListener("click", () => {
    options.hidePopover();
    menu.focus();
  });
  const folderProjectsLabel = folderProjects.closest("label");
  folderProjectsLabel.replaceChildren(folderProjects, " Projects in Folders");
  options.querySelector("#lens-control").after(folderProjectsLabel);
  updatePhoneSettings = installPhoneSettings({ $, menu, options, aside, call: sessionAction,
    ghosttyAvailable: !!phoneGhosttyBridge, mergeRightAvailable: iosClient || android,
    connected: () => online && !switching, computer: () => computerName(activeComputer) || "the connected computer",
    closed: focusCreatedSession, readThemes });
  $("about-sheet").addEventListener("close", () => menu.focus());
  menu.popoverTargetElement = options;
  const notes = $("phone-notes");
  aside.querySelector("footer").after($("core-update"), $("mac-app-update"));
  notes.append(aside.querySelector(".release-notes"));
  const showNotes = document.createElement("button");
  showNotes.textContent = "What’s New";
  showNotes.setAttribute("aria-haspopup", "dialog");
  showNotes.onclick = () => {
    options.hidePopover();
    // Asked for from the menu, so show the notes rather than a closed summary.
    for (const panel of notes.querySelectorAll("details")) panel.open = true;
    notes.showModal();
  };
  notes.onclose = () => menu.focus();
  options.querySelector("#about").before(showNotes);
  // The Mac workspace menu's order: Settings…, What’s New, Recent Messages…, About….
  showNotes.after(recent);
  options.addEventListener("change", () => { options.hidePopover(); menu.focus(); });
  header.prepend(menu);
  const trailing = document.createElement("div");
  trailing.className = "phone-trailing";
  const connection = document.createElement("button");
  connection.id = "phone-connection";
  connection.className = "connecting";
  connection.setAttribute("aria-label", "Connecting");
  connection.setAttribute("aria-describedby", "status");
  connection.setAttribute("aria-controls", "status");
  connection.setAttribute("aria-expanded", "false");
  connection.onclick = () => {
    const expanded = aside.classList.toggle("show-status");
    connection.setAttribute("aria-expanded", String(expanded));
  };
  const usage = $("agent-usage");
  trailing.append(usage);
  header.append($("computer"), trailing, options);
  header.after(connection, $("status").parentElement);
  $("new").textContent = "+";
  $("search").placeholder = "Search names";
  aside.append($("search").parentElement);
  const filters = $("search").parentElement;
  filters.append($("new"));
  phoneBatch = installSessionBatch({list: $("sessions"), phone: {options, menu, filters, trailing},
    state: () => ({online: online && !switching && !snapshot.err, snapshot, folders: folds.config.folders}),
    call: sessionAction, notice: showNotice, alert: showAlert, hidePane: hidden => pane?.hide?.(hidden)
  });
  installPullRefresh($("sessions"), () => refreshWorkspace());
  // A visible sign that Archived Only is on; the Mac tints its toolbar button instead.
  const archivedChip = document.createElement("button");
  archivedChip.id = "phone-archived-chip";
  archivedChip.textContent = "Archived ✕";
  archivedChip.setAttribute("aria-label", "Archived Only is on. Turn off");
  archivedChip.onclick = () => {
    // Toggle quietly: a bubbling change would close the list options and focus its menu button.
    $("archived").checked = false;
    syncArchivedChip();
    draw();
    $("search").focus();
  };
  const syncArchivedChip = () => { archivedChip.hidden = !$("archived").checked; };
  $("archived").addEventListener("change", syncArchivedChip);
  syncArchivedChip();
  $("sessions").before(archivedChip);
  updatePhoneComputerTitle();
}
function updatePhoneComputerTitle() {
  if (phoneListToolbar) $("phone-computer-title").textContent = activeComputer ? computerName(activeComputer) : "Computers";
}
function syncPhoneRefreshHosts() {
  if (phoneClient && window.moomuxPhoneRefresh) {
    const names = Object.fromEntries([...computers].map(saved => [saved, computerName(saved)]));
    invoke("sync_phone_refresh_hosts", { hosts: [...computers], names }).catch(console.error);
  }
}
syncPhoneRefreshHosts();
function computerName(target) {
  return localStorage.getItem(`computer-nickname:${target}`) || localStorage.getItem(`computer-name:${target}`) || target;
}
function computerLabel(target) {
  const name = target && computerName(target);
  return name && name !== target ? `${name} (${target})` : target || "Local computer";
}
function saveComputer(target) {
  if (computers.has(target)) return;
  computers.add(target);
  localStorage.setItem("computers", JSON.stringify([...computers]));
  syncPhoneRefreshHosts();
}
function removeComputer(target) {
  if (phoneClient || desktop) sweepBrowsers(target, []).catch(error => showAlert(String(error)));
  localStorage.setItem("computers", JSON.stringify([...computers].filter(saved => saved !== target)));
  computers.delete(target);
  syncPhoneRefreshHosts();
  localStorage.removeItem(`computer-name:${target}`);
  localStorage.removeItem(`computer-nickname:${target}`);
}
async function switchComputer(target, forgotten, fromNotice = false) {
  if (switching) return;
  if (target === activeComputer) {
    dismissComputerMenu();
    $("chooser").close();
    return;
  }
  if (phoneClient && phoneBusy.length) {
    showAlert(`${phoneBusy[0]}… Switch computers when it finishes.`);
    return;
  }
  switching = true;
  refreshManageActions?.();
  if (sessionEdit) sessionEdit.update();
  updateInspector();
  for (const control of computerControls()) control.disabled = true;
  try {
    if (!fromNotice && phoneNotices) await phoneNotices.cancelPending();
    await invoke("switch_computer", {host: target});
    try {
      localStorage.setItem("host", target);
      if (forgotten) removeComputer(forgotten);
    } catch (error) {
      await invoke("switch_computer", {host});
      if (forgotten && localStorage.getItem("host") === target) localStorage.setItem("host", host);
      watch();
      throw error;
    }
    location.reload();
    return true;
  } catch (error) {
    switching = false;
    updateInspector();
    for (const control of computerControls()) control.disabled = false;
    updateManualAddress();
    alert(`Could not switch computer: ${error}`);
    if (ios && !desktop) window.dispatchEvent(new Event("moomux-pairing-ready"));
  }
}
function computerControls() {
  return document.querySelectorAll("#chooser :is(button, input), #phone-computer-menu button");
}

function dismissComputerMenu() {
  const menu = $("phone-computer-menu");
  if (!menu.matches(":popover-open")) return;
  menu.hidePopover();
  $("computer").focus({ preventScroll: true });
}
function editComputer(target, rename) {
  const dialog = $("computer-action");
  const nickname = $("computer-nickname");
  $("computer-action-title").textContent = rename ? "Rename" : `Forget ${computerLabel(target)}?`;
  $("nickname-label").hidden = !rename;
  $("forget-help").hidden = rename;
  $("computer-action-save").textContent = rename ? "Save" : "Forget";
  $("computer-action-save").dataset.action = rename ? "rename" : "forget";
  nickname.value = localStorage.getItem(`computer-nickname:${target}`) || "";
  nickname.placeholder = localStorage.getItem(`computer-name:${target}`) || target;
  $("computer-action-cancel").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    dialog.close();
    if (rename) {
      localStorage.setItem(`computer-nickname:${target}`, nickname.value.trim());
      syncPhoneRefreshHosts();
      if (target === activeComputer && online) showSessionCount();
    } else if (target === activeComputer) {
      switchComputer([...computers].find(saved => saved !== target) || "", target);
      return;
    } else {
      removeComputer(target);
    }
    drawComputers();
  };
  dialog.showModal();
  (rename ? nickname : $("computer-action-cancel")).focus();
}
function drawComputers() {
  updatePhoneComputerTitle();
  const items = document.createDocumentFragment();
  for (const target of localSocket ? ["", ...computers] : computers) {
    const row = document.createElement("button");
    row.textContent = computerLabel(target);
    row.dataset.host = target;
    row.setAttribute("aria-label", row.textContent);
    row.setAttribute("aria-current", String(target === activeComputer));
    row.onclick = () => switchComputer(target);
    // The local computer ("") has nothing to rename or forget.
    if ((phoneClient || desktop) && target) {
      const group = document.createElement("div");
      group.className = "saved-computer";
      group.append(row);
      for (const action of ["Rename", "Forget"]) {
        const control = document.createElement("button");
        control.className = "computer-action";
        control.textContent = action;
        control.setAttribute("aria-label", `${action} ${row.textContent}`);
        control.onclick = () => editComputer(target, action === "Rename");
        group.append(control);
      }
      items.append(group);
    } else items.append(row);
  }
  $("computers").replaceChildren(items);
}
function openComputerChooser(page) {
  pane?.hide(true);
  const chooser = $("chooser");
  chooser.dataset.phonePage = page;
  const managing = page === "manage";
  $("computers-title").textContent = page === "add" ? "Add computer" : "Computers";
  $("computers").hidden = page === "add";
  $("phone-computer-manage").hidden = !managing;
  $("add-computer-heading").hidden = page !== "combined";
  $("qr-scan").hidden = managing || !canScanQR;
  $("connection").hidden = managing;
  $("cancel").textContent = page === "add" ? "Cancel" : "Close";
  $("scan-error").textContent = "";
  $("connection").reset();
  updateManualAddress();
  drawComputers();
  chooser.scrollTop = 0;
  if (!chooser.open) chooser.showModal();
  window.dispatchEvent(new Event("moomux-chooser-open"));
  if (page === "add") $(canScanQR ? "scan-qr" : "host").focus({ preventScroll: true });
}
function chooseComputer() {
  if (switching || document.querySelector("dialog[open]")) return;
  openComputerChooser("combined");
}
// At launch, What's New can be up first (always, on a fresh install). Open the
// chooser once every dialog has closed, unless a computer connected meanwhile.
function chooseComputerAfterDialogs() {
  if (!document.querySelector("dialog[open]")) return chooseComputer();
  document.addEventListener("close", function retry() {
    queueMicrotask(() => {
      if (document.querySelector("dialog[open]")) return;
      document.removeEventListener("close", retry, true);
      if (!online && !switching) chooseComputer();
    });
  }, true);
}
if (phoneListToolbar) {
  const trigger = $("computer");
  const menu = $("phone-computer-menu");
  trigger.popoverTargetElement = menu;
  menu.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    if (switching) {
      event.preventDefault();
      return;
    }
    menu.style.setProperty("--computer-menu-top", `${trigger.getBoundingClientRect().top + 12}px`);
    const names = [...computers].map(computerName);
    const duplicates = new Set(names.filter((name, index) => names.indexOf(name) !== index));
    $("phone-computer-choices").replaceChildren(...[...computers].map(target => {
      const row = document.createElement("button");
      const name = computerName(target);
      row.textContent = duplicates.has(name) ? computerLabel(target) : name;
      row.dataset.host = target;
      row.setAttribute("aria-current", String(target === activeComputer));
      row.onclick = () => switchComputer(target);
      return row;
    }));
  });
  $("manage-computers").onclick = () => {
    dismissComputerMenu();
    openComputerChooser("manage");
  };
  $("add-computer").onclick = () => openComputerChooser("add");
  $("close-computers").onclick = () => $("chooser").close();
} else {
  $("computer").onclick = chooseComputer;
}
$("detail-computer").onclick = chooseComputer;
$("chooser").addEventListener("cancel", event => { if (switching) event.preventDefault(); });
$("chooser").addEventListener("close", () => {
  if (pane) pane.hide(false);
  else if (phoneListToolbar && $("chooser").dataset.phonePage !== "combined") {
    $("computer").focus({ preventScroll: true });
  }
});
$("cancel").onclick = () => $("chooser").close();
function updateManualAddress() {
  $("host").setCustomValidity("");
  if (phoneClient) $("save-computer").disabled = !normalizeHost($("host").value);
}
$("host").oninput = updateManualAddress;
$("connection").onsubmit = event => {
  event.preventDefault();
  const target = normalizeHost($("host").value);
  if (!target) {
    $("host").setCustomValidity("Enter a hostname or IP address, optionally with a port. Use [IPv6]:port for an IPv6 address with a port.");
    $("host").reportValidity();
    return;
  }
  saveComputer(target);
  $("connection").reset();
  updateManualAddress();
  drawComputers();
  // A live terminal stays attached until the user explicitly selects a row.
  if (phoneClient && !pane) {
    switchComputer(target);
    return;
  }
  $("computers").querySelector(`[data-host="${CSS.escape(target)}"]`)?.focus();
};

async function offerPairing(raw) {
  const dialog = $("pairing");
  let link, title;
  try {
    link = parsePairingLink(raw);
    title = `Connect to ${link.name}?`;
  } catch (error) { title = error.message; }
  const endpoint = link && (link.host.includes(":") ? `[${link.host}]:${link.port}` : `${link.host}:${link.port}`);
  const target = link && normalizeHost(endpoint);
  $("pairing-title").textContent = title;
  $("pairing-address").textContent = link ? (link.port === 45876 ? link.host : endpoint) : "";
  $("pairing-connect").hidden = !target;
  // The placeholder is what an empty name falls back to, as in the native app.
  $("pairing-name-label").hidden = !target || !phoneClient;
  $("pairing-name").value = "";
  $("pairing-name").placeholder = link?.name || "";
  $("pairing-dismiss").textContent = target ? "Cancel" : "OK";
  dialog.returnValue = "";
  const closed = new Promise(resolve => dialog.addEventListener("close", resolve, {once: true}));
  const previousPane = pane;
  function resumeTerminal() {
    if (pane === previousPane && !switching && !document.querySelector("dialog[open]")) pane?.hide(false);
  }
  function dismiss(choice) {
    dialog.close(choice);
    if (choice === "connect" && target === activeComputer) $("chooser").close();
    // WKWebView only reopens xterm's keyboard inside the dismissal gesture.
    if (choice !== "connect" || target === activeComputer) resumeTerminal();
  }
  $("pairing-dismiss").onclick = () => dismiss("cancel");
  $("pairing-connect").onclick = () => dismiss("connect");
  dialog.oncancel = event => { event.preventDefault(); dismiss("cancel"); };
  if (!document.querySelector("dialog[open]")) pane?.hide(true);
  dialog.showModal();
  await closed;
  try {
    if (target && dialog.returnValue === "connect") {
      saveComputer(target);
      localStorage.setItem(`computer-name:${target}`, $("pairing-name").value.trim() || link.name);
      syncPhoneRefreshHosts();
      drawComputers();
      if (target === activeComputer && online) showSessionCount();
      await switchComputer(target);
    }
  } finally {
    // A failed handoff returns to the previous terminal.
    if (dialog.returnValue === "connect" && target !== activeComputer) resumeTerminal();
  }
}

const pendingPairingKey = "pending-pairing-links";

// A handoff reloads the page. Keep the unoffered part of a native batch
// across that reload, and revalidate every link before presenting it.
function pairingQueue() {
  const key = pendingPairingKey;
  let work = Promise.resolve();
  return function schedule(readLinks) {
    work = work.then(async () => {
      if (switching) return;
      const queue = JSON.parse(sessionStorage.getItem(key) || "[]");
      queue.push(...await readLinks());
      sessionStorage.setItem(key, JSON.stringify(queue));
      while (!switching && queue.length) {
        const raw = queue.shift();
        sessionStorage.setItem(key, JSON.stringify(queue));
        await offerPairing(raw);
      }
      if (!queue.length) sessionStorage.removeItem(key);
    }).catch(console.error);
    return work;
  };
}

// Pairing links and the QR camera, on both phones: one queue, one set of checks,
// one confirmation. Only the native ends are passed in: Tauri commands on the
// iPhone, MainActivity's bridges on Android (android-scanner.js, android-links.js).
function listenForPairing({ scanOnce, takeLinks, subscribeToLinks, webLinks }) {
  const schedule = pairingQueue();
  if (webLinks) {
    $("tailscale-link").hidden = false;
    $("tailscale-link").onclick = event => {
      event.preventDefault();
      openWeb(event.currentTarget.href).catch(error => showAlert(String(error)));
    };
  }
  // The iPhone collects links when told they are ready; Android pushes them,
  // and its first reply (possibly empty) is the launch batch.
  let launchLinks = takeLinks || (async () => []);
  if (takeLinks) window.addEventListener("moomux-pairing-ready", () => schedule(takeLinks));
  if (subscribeToLinks) {
    let first;
    const launched = new Promise(resolve => { first = resolve; });
    subscribeToLinks(links => {
      if (first) { first(links); first = null; } else schedule(async () => links);
    });
    launchLinks = () => launched;
  }
  if (!scanOnce) {
    schedule(launchLinks);
    return;
  }
  const scan = $("scan-qr");
  $("qr-scan").hidden = false;
  // A queued scan (the first-run one) may come due after the chooser closed or a
  // switch began; it must not open the camera over a terminal.
  async function readScan() {
    if (!$("chooser").open || switching) return [];
    try {
      const raw = (await scanOnce())?.trim();
      // A camera also reads unrelated codes. Only pass our own to the
      // normal validation and confirmation path; never open a scanned URL.
      if (raw && /^moomux:\/\/connect(?:[/?#]|$)/i.test(raw)) return [raw];
      if (raw) $("scan-error").textContent = notALink; // Empty: cancelled.
    } catch (error) {
      $("scan-error").textContent = String(error?.message || error);
    }
    return [];
  }
  let busy = false;
  scan.onclick = async () => {
    if (busy || switching) return;
    busy = scan.disabled = true;
    $("scan-error").textContent = "";
    await schedule(readScan);
    busy = false;
    scan.disabled = switching;
  };
  // First run opens the camera by itself, unless a launch link gets its own confirmation.
  const firstRun = !computers.size && localStorage.getItem("host") === null;
  scan.disabled = firstRun;
  schedule(async () => {
    const links = await launchLinks();
    if (!firstRun || links.length || sessionStorage.getItem(pendingPairingKey) || $("host").value) return links;
    // What's New may be up first; the chooser, and so the scan, follows it.
    if (!$("chooser").open) await new Promise(resolve => window.addEventListener("moomux-chooser-open", resolve, { once: true }));
    if ($("host").value) return [];
    return readScan();
  }).finally(() => { if (firstRun) scan.disabled = switching; });
}
const phoneBusy = [];
const busyLabels = { EnsureTmux: "Starting tmux", StartFresh: "Starting fresh", KillTmux: "Killing tmux",
  DeleteSession: "Deleting session", CreateSession: "Creating session", AddProject: "Add project",
  UpdateProject: "Update project", RemoveProject: "Remove project" };
function sessionAction(method, args) {
  const work = invoke("session_action", { host, action: args ? {method, args} : {method} });
  // Slow writes and settings saves show a spinner in the Mac toolbar, as Swift's `busy` does.
  const label = desktop && (busyLabels[method] || (/^Set(?!Session|Folder|Project)/.test(method) && "Saving"));
  if (label) { const end = desktopToolbar.busy(label); work.then(end, end); }
  if (phoneClient && busyLabels[method]) {
    // Like the native app's `busy`: no computer switch while a write is in flight,
    // since a switch would drop its refusal and the form with it.
    const entry = busyLabels[method];
    phoneBusy.push(entry);
    const end = () => phoneBusy.splice(phoneBusy.indexOf(entry), 1);
    work.then(end, end);
  }
  if (method === "SaveFile") {
    // A slow connection can take seconds per file; keep a notice up until the reply.
    const message = `Uploading ${args.name}…`;
    showNotice(message, { pending: true });
    const end = () => { if ($("notice").textContent === message && !$("notice").hidden) showNotice(""); };
    work.then(end, end);
  }
  return work;
}
function showNotice(message, options) { notices.show(message, options); }
$("recent-messages").hidden = !desktop && !phoneListToolbar;
$("recent-messages").onclick = notices.open;
let pendingCreated, attachWhenLive;
const openDesktopSettings = desktop ? installDesktopSettings(hidden => pane?.hide(hidden), focusCreatedSession,
  () => invoke("list_font_families"), () => {
    updateCoreSettings(online && !switching);
    updateDesktopConnection(online && !switching);
  }, macDesktop ? updateWaitingMenuEmoji : null, !host && localSocket, () => mergeRightHandler) : null;
function focusCreatedSession() {
  // The Create reply can beat the snapshot where tmux is up, so the new
  // session opens parked on details. Attach once it goes live, if still there.
  if (attachWhenLive && (attachWhenLive !== selected || pane || switching ||
      (phoneClient && !document.body.classList.contains("selected")))) attachWhenLive = null;
  if (attachWhenLive && canAttach(snapshot.views[attachWhenLive])) {
    attachWhenLive = null;
    openPane();
  }
  if (!pendingCreated) return;
  const { id, origin } = pendingCreated;
  // A create started in a terminal may replace that terminal, while a
  // create started from the list should leave a terminal opened meanwhile alone.
  const shouldFocus = autofocusNewSession() &&
    (origin ? pane === origin.pane && phoneNavigation === origin.navigation :
      desktop || (phoneClient && !document.body.classList.contains("selected")));
  if (!shouldFocus || switching || (origin && document.querySelector("dialog[open]"))) {
    pendingCreated = null;
    return;
  }
  // The watch can deliver the new row before or after the Create reply.
  if ($("settings-sheet").open || $("phone-settings").open) return;
  if (!snapshot.views[id]?.state || !snapshot.sessions?.some(s => s.id === id)) return;
  pendingCreated = null;
  selectSession(id);
  if (!pane && snapshot.views[id].state === "parked") attachWhenLive = id;
}
const { phoneChanges, openFile, openTerminalFile, showTerminalFile, askDelete, askKill } = installForms({
  canCreate: () => online && !switching && !noPhoneProjects(),
  reviewTarget: id => online && !switching && selected === id &&
    snapshot.sessions?.find(s => s.id === id),
  sessionById: id => online && !switching && snapshot.sessions?.find(s => s.id === id),
  onDeleting: id => { deletingSession = id; },
  onDeleted: id => {
    localStorage.removeItem(draftKey(host, id));
    if (phoneClient && selected === id) leavePhoneSession();
  },
  reviewLive: id => ["working", "needs-input", "background", "done"].includes(snapshot.views[id]?.state),
  phoneTag,
  onManageRefresh: refresh => { refreshManageActions = refresh; },
  sessionEdit, desktop, macDesktop,
  organization,
  host,
  prepareSessionCreated(fromPane) {
    const origin = fromPane && { pane, navigation: phoneNavigation };
    return (id, hint) => {
      if (hint) createHints.set(id, hint);
      pendingCreated = { id, origin };
      focusCreatedSession();
      if (selected === id) details();
    };
  },
  inspectFiles: phoneClient,
  phoneGit: phoneClient && {
    available: phoneGitActions, run: runPhoneGit,
    connection: () => online && !switching ? watchDisconnects : null,
    changesOpened: pushChangesHistory, changesClosed: removeChangesHistory,
  },
  call: sessionAction,
  hideSurface: hidden => pane?.hide?.(hidden),
  selection() {
    const session = (snapshot.sessions || []).find(s => s.id === selected);
    return session && {...session, state: snapshot.views[selected]?.state};
  },
  notice: showNotice, alert: showAlert,
});
if (desktop) {
  const openChanges = installDesktopChanges($,
    !host && window.moomuxLocalSocket ? (id, request) => invoke("local_changes", { id, request }) : null,
    sessionAction, hidden => pane?.hide?.(hidden), activeComputer, () => online ? watchDisconnects : null, openFile);
  $("desktop-changes-open").onclick = () => {
    const session = snapshot.sessions?.find(s => s.id === selected);
    if (online && !switching && hasChanges(session)) {
      openChanges(session);
    }
  };
}
// A webview reload can interrupt a handoff between the Rust acknowledgment
// and the storage write. Reconcile against the persisted choice on startup.
function copyNotice(text) {
  const flat = text.replace(/\s+/g, " ").trim();
  const lines = text.replace(/\n$/, "").split("\n").length;
  const shown = flat.length > 80 ? `${flat.slice(0, 40)} … ${flat.slice(-30)}` : flat;
  return `Copied ${lines > 1 ? `${lines} lines` : "text"} from the terminal: ${shown}`;
}

async function start() {
  if (localSocket || host) {
    try {
      await invoke("switch_computer", {host, restoring: true});
      watch();
    } catch (error) {
      $("status").textContent = `Could not open computer: ${error}`;
      chooseComputerAfterDialogs();
    }
  } else {
    $("status").textContent = "Choose a computer to connect.";
    chooseComputerAfterDialogs();
  }
  if (phoneClient && window.moomuxPhoneRefresh) phoneNotices = installPhoneNotices();
  // Android's banners while the app is open: Rust computes them, MainActivity posts them.
  if (window.moomuxAndroidNotices) addEventListener("moomux-android-notices", event => {
    window.moomuxAndroidNotices.postMessage(event.detail);
  });
  if (ios && !desktop) listenForPairing({ scanOnce: () => invoke("scan_pairing_qr"),
    takeLinks: () => invoke("take_pairing_links"), webLinks: true });
  else if (androidScan || androidLinks) listenForPairing({ scanOnce: androidScan,
    subscribeToLinks: androidLinks, webLinks: !!androidPreview });
}

function installPhoneNotices() {
  let pending, read = 0, lastVisible;
  function visible() {
    const id = online && !switching && !document.hidden && document.body.classList.contains("selected") &&
      pane && !$("terminal").hidden && !document.querySelector("dialog[open]") ? selected : null;
    if (lastVisible === id) return;
    lastVisible = id;
    invoke("set_phone_visible", {host: activeComputer, id}).catch(console.error);
  }
  async function resolve() {
    if (!pending || switching) return;
    const route = pending;
    if (computers.has(route.host) && route.host !== activeComputer && route.navigation === phoneNavigation) {
      pending = null;
      // The destination reads the same native token after the switch barrier.
      if (await switchComputer(route.host, undefined, true)) return;
      await invoke("claim_phone_notice", {token:route.token});
      return resolve();
    } else if (computers.has(route.host) && route.navigation === phoneNavigation && !online) {
      return;
    }
    pending = null;
    if (!await invoke("claim_phone_notice", {token:route.token})) return;
    if (route.host !== activeComputer || !computers.has(route.host) || switching || !online ||
        route.navigation !== phoneNavigation) return;
    const session = snapshot.sessions?.find(s => s.id === route.id);
    const state = snapshot.views[route.id]?.state;
    if (!session || session.archived || !["needs-input", "working", "done", "background", "parked"].includes(state)) return;
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close("cancel");
    if (state !== "parked" && pane && selected === route.id && !$("terminal").hidden) return;
    selectSession(route.id, { detailsOnly: state === "parked" });
  }
  async function receive() {
    const generation = ++read, navigation = phoneNavigation;
    const route = await invoke("phone_notice_route");
    if (generation !== read) return;
    pending = route && {...route, navigation};
    await resolve();
  }
  const wake = () => receive().catch(console.error);
  window.addEventListener("moomux-phone-notice", wake);
  document.addEventListener("visibilitychange", visible);
  new MutationObserver(visible).observe(document.body, {subtree:true, attributes:true, attributeFilter:["open"]});
  visible();
  wake();
  async function cancelPending() {
    ++read;
    const route = pending;
    pending = null;
    if (route) await invoke("claim_phone_notice", {token:route.token});
  }
  return {visible, cancelPending, resolve: () => resolve().catch(console.error)};
}
// iOS status-bar tap (phone_navigation.m): scroll the pane under the screen centre to the top.
window.addEventListener("statusbartap", () => {
  let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  while (node && !(node.scrollTop > 0)) node = node.parentElement;
  node?.scrollTo({ top: 0, behavior: "smooth" });
});
// A Swift import that wrote settings reloads the page, so start only after it.
swiftImport.then(changed => { if (!changed) start(); });
window.addEventListener("pagehide", () => {
  for (const [id, retained] of panes) release(id, retained, false);
  manualAttach.clear();
});
