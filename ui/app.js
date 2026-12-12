import { markRaw, nextTick, watch as watchStore } from "vue";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ImageAddon } from "@xterm/addon-image";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import "@xterm/xterm/css/xterm.css";
import "./terminal-fonts.css";
import "./style.css";
import { draftKey } from "./chat-draft.js";
import { helpUrl, issuesUrl } from "./brand.mjs";
import "./chat-view.css";
import "./iphone-terminal-type.css";
import "./iphone-sheets.css";
import "./mac-dialogs.css";
import { mountRecentMessages } from "./screens/recent-messages-entry.js";
import { installForms } from "./forms.js";
import "./mac-settings.css";
import "./mac-sidebar-filters.css";
import "./desktop-changes.css";
import { autofocusNewSession, installDesktopSettings, mergeRightLinks } from "./mac-settings.js";
import "./mac-projects.css";
import "./mac-project-drag.css";
import "./session-state.css";
import "./phone-settings.css";
import { android, desktop, ios, localCorePlace, macDesktop, phoneClient, phoneListToolbar, ubuntuDesktop } from "./platform.js";
import { phoneUsesGhostty } from "./phone-settings.js";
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
import "./folder-controls.css";
import "./iphone-editing.css";
import { options as folderOptions } from "./components/FolderControls.vue";
import "./usage.css";
import "./mac-notes.css";
import { updateUsage } from "./usage.js";
import { installReleaseNotes } from "./release-notes.js";
import { applyPalette, knownState, stateLabel } from "./session-state.js";
import { sessionBadges } from "./session-badges.js";
import { installOrganization } from "./file-reorder.js";
import { installProjectDrag, orderedProjectNames, projectGroupsInOrder } from "./mac-project-drag.js";
import "./mac-inspector.css";
import { creationDate, lastOpened, webTag } from "./mac-inspector.js";
import { reuseCheckTimings } from "./check-timings.js";
import { copyFromTerminal, copyText } from "./clipboard.js";
import { installInspectorCommands, installMacSessionCommands, sessionShortcutAllowed, workspaceMenuOpen } from "./mac-session-commands.js";
import { installPilotMenu } from "./pilot-row-menu.js";
import { bindPullRefresh, createRowMenu, installAndroidBack, installStatusBarTap, markPointerSelects, markTouchInput, mountPhoneRowMenu } from "glass-controls";
import { confirmInDialog } from "./pilot-confirmation.js";
import { showAlert } from "./refusals.js";
import { installSessionEdit } from "./session-edit.js";
import { chatImageReader } from "./chat-images.js";
import { activateMacTerminalLink, installMacTerminalLinks, macTerminalFileReader } from "./mac-terminal-links.js";
import { installLocalPathDrop, installMacTerminalDrop, pickAndUploadFiles, uploadDroppedFile } from "./mac-terminal-drop.js";
import { activatePhoneTerminalLink, installPhoneTerminalLinks, iphoneTerminalText, isDevServer } from "./phone-terminal-links.js";
import { mergeRightURL } from "./mergeright-link.js";
import { installAndroidTerminalPreview } from "./android-terminal-preview.js";
import { interactiveHtmlDocument } from "./terminal-file.js";
import { openPhoneGhostty } from "./phone-ghostty.js";
import { installPhoneWindowSwipe } from "./phone-window-swipe.js";
import { installPhoneTerminalScroll } from "./phone-terminal-scroll.js";
import { installPhoneDrawers } from "./phone-drawer.js";
import { installAndroidSelectSheets } from "./android-select-sheet.js";
import { installAndroidScanner } from "./android-scanner.js";
import { installAndroidPairingLinks } from "./android-links.js";
import { installPhoneSelection } from "./phone-selection.js";
import { installPhoneTerminalCursor } from "./phone-terminal-cursor.js";
import { installMacXtermSwipe } from "./mac-xterm-swipe.js";
import "./mac-toolbar.css";
import { busy, showSidebar, toggleSidebar, wideNow } from "./mac-toolbar.js";
import { installSessionBatch } from "./session-batch.js";
import { normalizeHost } from "./host.js";
import { store } from "./store.js";
import { demoBridge, demoMode } from "./demo-core.js";
import { mountComputers } from "./screens/computers-entry.js";
import { checkAppUpdate } from "./app-update.js";
import { importSwiftSettings } from "./swift-import.js";

// WebKit leaves a focus ring on a select picked with the mouse; style.css hides it while marked.
markPointerSelects();
const { invoke, Channel } = demoBridge(window.__TAURI__.core);
const $ = id => document.getElementById(id);
const notices = mountRecentMessages($("recent-messages-root"), () => store.pane);
const updateListState = sessionListState(() => sessionAction("Config"), draw,
  macDesktop ? () => openDesktopSettings() : undefined, () => chooseComputer());
store.refreshWorkspace = refreshWorkspace;
let themeCatalogue;
function readThemes() {
  return themeCatalogue ??= sessionAction("Themes").then(reply =>
    Array.isArray(reply?.themes) ? reply.themes.filter(t => t?.name) : []).catch(() => []);
}
const openTag = url => invoke("open_inspector_tag", {url, mergeRight:mergeRightLinks()});
// Every outside web link opens in the system browser through this one path: Android's preview
// bridge, or open_external_url (open_url.rs) on the Mac, iPhone, Windows and Linux. The Mac's
// terminal ⌘-click and the iPhone's tag links keep their own routes: those can open MergeRight.
function openWeb(url) {
  return androidPreview ? androidPreview({ web: { url } }) : invoke("open_external_url", { url });
}
store.openWeb = url => openWeb(url).catch(error => showAlert(String(error)));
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
const macMenu = desktop && createRowMenu();
let macMenuOccludedPane;
function setMacMenuBounds(rects) {
  const target = rects.length ? store.pane : null;
  // Selection may have switched panes before the Inspector dismisses its menu.
  if (target !== macMenuOccludedPane) macMenuOccludedPane?.setOcclusions?.([]);
  target?.setOcclusions?.(rects);
  macMenuOccludedPane = target;
  requestAnimationFrame(() => updateSessionCommands?.());
}
if (desktop) store.inspectorTools = {
  call: sessionAction, macDesktop, openTag: openLink,
  openDiffTool: desktop && !store.host && window.moomuxLocalSocket ? options => invoke("open_local_diff_tool", options) : null,
  mergeRight: mergeRightAvailable, openMergeRight: session => openMergeRight(session),
  linkMenu: macMenu, onLinkMenuBounds: setMacMenuBounds,
  ...(macDesktop ? {
    plain: session => folds.config.projects?.[session.project]?.kind === "plain",
    hint: showHint, renderer: id => panes.get(id)?.rendererLabel,
  } : {}),
};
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
  if (store.selected === id) details();
}
async function reviewSession(id) {
  const reply = await sessionAction("Review", { id });
  showHint(id, reply?.hint || "Opened a review window.");
}
const localSocket = !!window.moomuxLocalSocket;
// Windows reaches its local core, in WSL, over TCP: it has the entry but none of the local-file features.
const localCore = localSocket || !!window.moomuxWslCore;
// No saved computer and no core of its own: the device has nothing to connect to until the user adds one.
const noComputer = !store.host && !localCore;
let parkedLaunch = null;
let watchRetry = 0;
let phoneNotices;
let watchDisconnects = 0;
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
let listSignature, listKey = {}, listRevision = 0;
let projectEmoji = Object.create(null);

const iosClient = ios && !desktop;
// First launch after replacing the Swift app: adopt its saved settings, then restart the page once.
// Only the iOS and macOS apps register `swift_defaults`.
// start() waits for it: a reload mid-startup would drop an attach, a dialog, or a pairing
// link already taken from the native queue.
const swiftImport = macDesktop || iosClient
  ? importSwiftSettings(invoke).then(changed => { if (changed) location.reload(); return changed; }, () => false)
  : Promise.resolve(false);
const supportsParked = desktop || phoneClient;
const nativePhone = iosClient && !!window.moomuxPhoneRefresh;
const phoneGhosttyBridge = nativePhone && window.webkit?.messageHandlers?.moomuxPhoneGhostty;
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
}
const updateReleaseNotes = desktop || phoneClient ? installReleaseNotes(desktop, phoneClient ? () => {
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
  const changes = Boolean(session && store.online && !store.switching && phoneProjects?.[session.project]?.kind !== "plain");
  return { changes, review: changes && canAttach(store.snapshot.views[session.id]) };
}

async function runPhoneGit(id, method, fromPane) {
  const session = store.snapshot.sessions?.find(s => s.id === id);
  function allowed() {
    const available = phoneGitActions(store.snapshot.sessions?.find(s => s.id === id));
    return method === "Review" ? available.review : available.changes;
  }
  if (!allowed() || phoneRequest?.navigation === phoneNavigation) return;
  if (method === "Diff") {
    phoneChanges.open(session, store.snapshot.views[id], fromPane?.restoreChangesFocus);
    return;
  }
  const request = { navigation: phoneNavigation };
  phoneRequest = request;
  const current = () => phoneRequest === request && phoneNavigation === request.navigation &&
    (!fromPane || store.pane === fromPane) && allowed() && !document.querySelector("dialog[open]");
  details();
  try {
    const reply = await sessionAction("Review", { id });
    createHints.set(id, reply?.hint || "Opened a review window.");
    if (current()) {
      if (store.showingPaneDetails) $("back").click();
      else selectSession(id);
    }
  } catch (error) { if (current()) showAlert(String(error)); }
  finally {
    if (phoneRequest === request) phoneRequest = null;
    details();
  }
}
$("phone-changes").onclick = () => runPhoneGit(store.selected, "Diff");
$("pane-changes").onclick = () => runPhoneGit(store.selected, "Diff", store.pane);
$("phone-review").onclick = () => runPhoneGit(store.selected, "Review");
const supportsLenses = desktop || phoneClient;
// Group by Folder needs the core to send a folder layout.
const folderFirstAvailable = () => supportsLenses && !!store.snapshot.folder_rows?.length;
const folderFirstOn = () => folderFirstAvailable() && store.folderFirst;
let refreshListConfig;
const folds = listFolds(sessionAction, draw, showAlert, () => refreshListConfig(true));
let phoneBatch;
const macBatch = desktop ? installSessionBatch({
  list: $("sessions"), state: () => ({online: store.online && !store.switching && !store.snapshot.err, snapshot: store.snapshot, folders: folds.config.folders, selected: store.selected}),
  call: sessionAction, notice: showNotice, alert: showAlert, hidePane: hidden => store.pane?.hide?.(hidden),
  modeChanged: () => updateSessionCommands?.(),
}) : null;
if (supportsLenses) folderOptions.value = {
  mac: desktop, state: () => ({ online: store.online && !store.switching, sessions: store.snapshot.sessions, folders: folds.config.folders }),
  call: sessionAction, refresh: () => refreshListConfig(true), hideSurface: hidden => store.pane?.hide?.(hidden),
};
function matchesFilter(session, query, archived) {
  return query ? session.name.toLowerCase().includes(query) : Boolean(session.archived) === archived;
}
const organization = supportsLenses && installOrganization({
  $, mac: desktop, phone: phoneClient, call: sessionAction, notice: showAlert,
  canDragOnPhone: () => phoneBatch?.canReorder,
  refreshConfig: () => refreshListConfig(true),
  hideSurface: hidden => store.pane?.hide?.(hidden),
  state() {
    const query = store.search.trim().toLowerCase();
    const archived = store.archived;
    return { online: store.online && !store.switching && !store.snapshot.err, host: store.host, snapshot: store.snapshot, folderFirst: folderFirstOn(), config: folds.config, revision: store.list.revision,
      matches: s => matchesFilter(s, query, archived) };
  },
});
const sessionEdit = supportsLenses && installSessionEdit({ $, mac: desktop, call: sessionAction,
  lookup: id => store.online && !store.switching && !phoneBatch?.active && store.snapshot.sessions?.find(s => s.id === id),
  hideSurface: hidden => store.pane?.hide?.(hidden) });
if (desktop) installProjectDrag({
  list: $("sessions"), enabled: () => store.online && !store.switching && !store.snapshot.err && !macBatch.active,
  config: () => folds.config, call: sessionAction, refresh: () => refreshListConfig(true), notice: showAlert,
  revision: () => store.list.revision,
});
function snippetsItem(target, agent) {
  const { choices } = terminalSnippets();
  return { label: "Snippets", group: "terminal", identity: [target.instance, agent, choices.map(c => c.title(agent))],
    children: [...choices.map(choice => ({ label: choice.title(agent),
      run: () => target.insertSnippet(choice, agent) })),
    { label: "Edit Snippets…", group: "edit", run: () => target.editSnippets() }] };
}
const refreshMacMenu = desktop && installPilotMenu($("sessions"),
  id => store.online && !store.switching && store.snapshot.sessions?.find(s => s.id === id),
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
      const alive = batch.some(s => ["working", "background", "done", "needs-input"].includes(store.snapshot.views[s.id]?.state));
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
      ...(attached && store.host && desktop ? [{ label: "Open Browser", group: "terminal", identity: attached.instance,
        run: () => invoke("mac_browser", { instance: attached.instance }).catch(error => showAlert(String(error))) }] : []),
      ...(attached?.pickFiles ? [{ label: "Attach Files…", group: "terminal", identity: attached.instance,
        run: () => attached.pickFiles() }] : []),
      command("Kill tmux", "kill", "end"), command("Delete Session…", "delete", "end"),
    ];
  }, showAlert, setMacMenuBounds, { menu: macMenu });
let sidebarSteps = {};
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
  const index = all.indexOf(store.selected);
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
  if (["working", "background", "done", "needs-input"].includes(store.snapshot.views[id]?.state)) {
    actions.kill = true;
    if (folds.config.projects && folds.config.projects[session.project]?.kind !== "plain") actions.review = true;
  }
  if (!store.host && localSocket && session.worktree_path?.startsWith("/") && $("diff-tool-path").value.trim()) {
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
  if (!store.online || store.switching) return null;
  // Select mode: these act on the marked sessions, like Swift's multi-selection.
  if (macBatch?.active) return { actions: { ...macBatch.shortcutActions(), ...macBatch.toggleActions(),
    ...(macBatch.hasFinished ? { "select-finished": true } : {}) } };
  const session = store.snapshot.sessions?.find(s => s.id === store.selected);
  const actions = { find: true, ...sidebarSteps, ...(session && sessionActions(session)) };
  if (session) {
    actions.protect = session.protected ? "off" : "on";
    if (folds.config.projects) actions.collapse = true;
  }
  if (macBatch?.hasFinished) actions["select-finished"] = true;
  if (session && mergeRightAvailable(session)) actions.merge = [session.pr, session.ticket].filter(Boolean);
  if (session && actions.kill && !store.pane) actions.attach = true;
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
      const session = store.snapshot.sessions.find(s => s.id === id);
      if (!session) return;
      return sessionAction("SetProjectCollapsed", { project: session.project,
        on: !folds.config.projects?.[session.project]?.collapsed }).then(() => refreshListConfig(true));
    }
    case "settings": return openDesktopSettings();
    case "new": return $("new").click();
    case "refresh": return refreshWorkspace();
    case "sidebar": return toggleSidebar();
    case "group": return $("folder-first").click();
    case "show-archived": return $("archived").click();
    case "attach": return openPane();
    case "detach": return detachPane();
    case "info": return $("terminal-info").click();
    case "terminal-actions": return $("manage").click();
    case "recent-messages": return notices.open();
    case "zoom-in": case "zoom-out": case "zoom-reset":
      return store.pane?.zoom?.(command);
    case "computer": return chooseComputer();
    case "about": return $("about").click();
    case "help": return $("help-link").click();
    case "report-issue": return $("report-issue").click();
    case "select-sessions": return macBatch.toggle();
    case "next": case "previous": return selectSession(value);
    case "find": return toggleSearch();
    case "edit": case "tags": return sessionEdit.open(id, command === "tags");
    case "up": case "down": return organization.move(id, command === "up" ? -1 : 1);
    case "pin": case "archive":
      return sessionAction(command === "pin" ? "SetSessionPinned" : "SetSessionArchived", { id, on: value === "on" });
    case "review": return reviewSession(id);
    case "kill": return askKill(store.snapshot.sessions.find(s => s.id === id));
    case "diff": return invoke("open_local_diff_tool", { id, executable: value.executable, arguments: value.arguments });
    case "delete": return askDelete(store.snapshot.sessions.find(s => s.id === id));
  }
}
const workspaceActions = () => ({
    about: true, help: true, "report-issue": true, "recent-messages": true, "show-archived": store.archived ? "on" : "off",
    ...(innerWidth >= 651 ? { sidebar: true } : {}),
    ...(store.snapshot.folder_rows?.length ? { group: store.folderFirst ? "project" : "folder" } : {}),
    ...(store.switching ? {} : { computer: true, refresh: true }),
    ...(store.online && !store.switching ? { new: true } : {}),
    ...(store.chat || store.pane && panes.get(store.selected) === store.pane && !$("terminal").hidden ? {
      detach: true, ...(store.online && !store.switching ? { info: true, "terminal-actions": true } : {}),
    } : {}),
    ...(macBatch.canToggle ? { "select-sessions": macBatch.active ? "finish" : "start" } : {}),
  });
const updateSessionCommands = macDesktop ? installMacSessionCommands(sessionMenuState,
  () => store.pane === panes.get(store.selected) && !store.switching ? store.pane : null, runSessionCommand, showAlert, workspaceActions) : null;
// Windows and Ubuntu have no session menu, but the inspector's Tags and Edit buttons still act.
if (desktop && !macDesktop) installInspectorCommands(sessionMenuState, runSessionCommand, showAlert);
if (macDesktop) document.addEventListener("keydown", event => {
  if (macBatch?.active || window.webkit?.messageHandlers?.moomuxSessionMenu ||
      !(event.metaKey && event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented ||
      !["ArrowUp", "ArrowDown"].includes(event.key) || !sessionShortcutAllowed() || !store.selected) return;
  event.preventDefault();
  if (!event.repeat) organization.move(store.selected, event.key === "ArrowUp" ? -1 : 1);
});
// The list's inputs are bound to the store (Sidebar.vue, SettingsSheet.vue); a change redraws at once.
watchStore(() => store.folderProjects, on => { localStorage.setItem("showFolderProjects", String(on)); draw(); }, { flush: "sync" });
watchStore(() => store.folderFirst, on => { localStorage.setItem("folderFirst", String(on)); draw(); }, { flush: "sync" });
watchStore([() => store.search, () => store.archived], draw, { flush: "sync" });
if (macDesktop) {
  $("folder-first").setAttribute("aria-keyshortcuts", "Meta+Shift+F");
  document.addEventListener("keydown", event => {
    if (window.webkit?.messageHandlers?.moomuxSessionMenu ||
        event.key.toLowerCase() !== "f" || !event.metaKey || !event.shiftKey || event.altKey || event.ctrlKey ||
        event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]") || !folderFirstAvailable()) return;
    event.preventDefault();
    $("folder-first").click();
  });
}
// A selected session leaves the list interactive in the wide phone layout.
const phoneRowSession = id => store.online && !store.switching && !phoneBatch?.active &&
  store.snapshot.sessions?.find(s => s.id === id);
const phoneRowActions = phoneClient && installRowActions($("sessions"), {
  lookup: phoneRowSession,
  details: id => selectSession(id, { detailsOnly: true }), call: sessionAction, notice: showAlert,
  gitActions: phoneGitActions, runGit: runPhoneGit,
});
const refreshPhoneRowMenu = phoneClient ?
  installPilotMenu($("sessions"), phoneRowSession, phoneRowActions, showAlert, undefined, { phone: true }) : null;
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
// MainActivity asks window.moomuxAndroidBack() before Back reaches the WebView history. The Changes
// sheet's Back is unwound by the history entry it pushes (see popstate below).
if (android) { installAndroidSelectSheets(); installAndroidBack("moomuxAndroidBack", { skip: sheet => sheet.id === "diff-sheet" }); }
// A touch should not leave a focus ring behind (Android draws one on a tapped
// picker or button); Tab on a hardware keyboard brings the rings back.
if (ios || android) markTouchInput();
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
  if (store.showingPaneDetails && store.selected === id && !detailsOnly) {
    $("back").click();
    return;
  }
  phoneNavigation++;
  if (store.selected !== id) {
    closeChat();
    // Swift re-attaches on the next selection after a manual Detach.
    if (macDesktop && manualDetach.delete(store.selected)) manualAttach.delete(store.selected);
    if (window.moomuxDesktop) store.pane?.hide(true, { switchingSession: true });
    else closePane();
    store.pane = panes.get(id) || null;
    $("terminal").hidden = !store.pane;
    $("placeholder").hidden = !!store.pane;
    $("detach").hidden = !store.pane;
    if (store.pane) store.pane.hide(false);
    store.paneError = "";
  }
  if (detailsOnly) { closePane(); closeChat(); }
  store.selected = id;
  if (desktop) invoke("set_waiting_selection", {host: store.host, id}).catch(console.error);
  if (phoneClient && history.state?.phoneSession !== id) {
    const route = {phoneSession:id, host: store.host};
    if (document.body.classList.contains("selected")) history.replaceState(route, "");
    else history.pushState(route, "");
  }
  if (phoneClient && !document.body.classList.contains("selected")) phoneListScroll = $("sessions").scrollTop;
  document.body.classList.add("selected");
  draw();
  if (!detailsOnly && canAttach(store.snapshot.views[id]) && chatSessions.has(chatKey(id)) && (explicit || !manualAttach.has(id))) openChat();
  else if (autoAttach && (explicit || !manualAttach.has(id)) && !detailsOnly && !store.pane && canAttach(store.snapshot.views[id]) &&
      (phoneClient || matchMedia("(min-width:651px)").matches)) openPane();
}

if (desktop) window.addEventListener("moomux-select-waiting", ({detail}) => {
  if (!store.online || store.switching || detail?.host !== store.host) return;
  const session = store.snapshot.sessions?.find(s => s.id === detail.id);
  if (!session || session.archived || store.snapshot.views[session.id]?.state !== "needs-input") return;
  // Raise the existing pane or show details. Menu selection never creates an attach.
  selectSession(session.id, { autoAttach: false });
});

function updateWaitingMenuEmoji() {
  const emoji = localStorage.getItem("showMenuBarEmoji") === "false" ? {} : projectEmoji;
  if (store.online && !store.switching) invoke("set_waiting_menu_emoji", {host: store.host, emoji}).catch(console.error);
}

function canAttach(view) {
  if (!store.online || !view || (phoneClient && !view.state)) return false;
  return view.state !== "parked";
}

const createHints = new Map();
// A parked restart's hint opens the info panel once. A create hint goes to Recent Messages instead.
const revealHints = new Set();
function updateInspector(forceSummary = false) {
  updateViewToggle();
  phoneNotices?.visible();
  updateSessionCommands?.();
  if (phoneClient) {
    const terminalVisible = store.pane && !store.showingPaneDetails;
    // Over the chat, More offers the terminal's actions that need no terminal.
    const sessionVisible = terminalVisible || !!store.chat;
    for (const id of ["pane-details", "pane-detach"]) $(id).hidden = !terminalVisible;
    for (const id of ["pane-new", "pane-computer"]) $(id).hidden = !sessionVisible;
    $("pane-browser").hidden = !terminalVisible || !(iosClient || androidPreview);
    $("pane-attach-files").hidden = !terminalVisible || !store.pane.pickFiles;
    const label = sessionVisible ? "More" : "Actions…";
    $("manage").setAttribute("aria-label", label);
    $("manage").title = label;
  }
  if (!desktop) return;
  const session = store.snapshot.sessions?.find(s => s.id === store.selected);
  $("desktop-changes-open").hidden = !hasChanges(session);
  $("desktop-changes-open").disabled = !store.online || store.switching;
  // Info shows the details beside the terminal or the chat.
  const shown = store.chat || (store.pane && panes.get(store.selected) === store.pane && session && !$("terminal").hidden && store.pane.instance);
  const info = $("terminal-info");
  info.hidden = !shown;
  info.disabled = !store.online || store.switching;
  if (!shown || info.disabled || infoInstance !== shown) infoInstance = null;
  info.setAttribute("aria-expanded", String(!!infoInstance));
  $("detail").classList.toggle("attached-info", !!infoInstance);
  $("placeholder").hidden = (!$("terminal").hidden || !!store.chat) && !infoInstance;
  store.inspector = { session: !$("placeholder").hidden && session || null, view: store.snapshot.views[store.selected],
    connected: store.online && !store.switching, force: forceSummary };
}

let refreshingWorkspace = false;
async function refreshWorkspace() {
  if (refreshingWorkspace || store.switching) return;
  refreshingWorkspace = true;
  const original = store.pane;
  const button = $(desktop ? "mac-refresh" : "phone-refresh");
  button?.setAttribute("aria-busy", "true");
  try {
    await Promise.all([invoke("refresh_watch", {host: store.host}), refreshListConfig?.(true)]);
    updateInspector(true);
  } catch (error) { showAlert(String(error)); }
  finally {
    refreshingWorkspace = false;
    button?.removeAttribute("aria-busy");
  }
  // WebKit leaves a clicked button unfocused and moves focus to the body instead.
  if (original && store.pane === original && [button, document.body].includes(document.activeElement)) store.pane.hide(false);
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
    if (!(store.chat || store.pane) || info.hidden || info.disabled || workspaceMenuOpen()) return;
    infoInstance = infoInstance ? null : store.chat || store.pane.instance;
    updateInspector();
    store.pane?.hide(false); // Keep the attached renderer as the keyboard target.
  };
  if (macDesktop) document.addEventListener("keydown", event => {
    if ((window.moomuxNativeMacMenus && window.webkit?.messageHandlers?.moomuxSessionMenu) ||
        event.key.toLowerCase() !== "i" || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        event.defaultPrevented || event.isComposing || info.hidden || info.disabled ||
        workspaceMenuOpen()) return;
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
  const open = (url, merge) => { if (key === detailLinkKey) phoneTag.open(url, merge).catch(showAlert); };
  store.detailLinks = { ticket: ticket || "", pr: pr || "", merge: "", open };
  if (ticket || pr) Promise.resolve(phoneTag.mergeTarget(pr, ticket)).then(url => {
    if (key === detailLinkKey && url && (url === ticket || url === pr)) store.detailLinks = { ...store.detailLinks, merge: url };
  }).catch(() => {});
}

let detailStatusKey;
function updateDetailStatus(session, view) {
  const key = session && store.online && !store.switching && !$("placeholder").hidden &&
    document.body.classList.contains("selected") ?
    JSON.stringify([store.host, session.id, view?.git_ok, view?.dirty, view?.unpushed]) : null;
  if (key === detailStatusKey) return;
  detailStatusKey = key;
  store.detailStatus = { text: "", shown: false };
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
      store.detailStatus = { text: text || "clean", shown: !(!text && !status.ok) };
    } catch { /* Older cores may not provide worktree metadata. */ }
  });
}

const phoneTimings = reuseCheckTimings();
function details() {
  refreshManageActions?.();
  const session = (store.snapshot.sessions || []).find(s => s.id === store.selected);
  const view = store.snapshot.views[store.selected];
  updateInspector();
  const saying = session && supportsLenses && (view?.quip || (phoneClient ? stateLabel(view) : ""));
  if (!session) store.paneError = "";
  const parked = supportsParked && session && store.online && !store.pane && view?.state === "parked";
  const attachHidden = !session || (!canAttach(view) && !parked);
  const { changes, review } = phoneClient ? phoneGitActions(session) : {};
  if (phoneClient && phoneTag) updateDetailLinks(store.online && !store.switching ? session : null);
  if (phoneClient) updateDetailStatus(session, view);
  store.detail = {
    session, view, quip: saying || "", state: knownState(view?.state), stateLabel: stateLabel(view),
    // Which renderer draws this session's open terminal: Ghostty, or xterm.js with WebGL or DOM.
    drawing: session && panes.get(session.id)?.rendererLabel || "",
    // The same fields as the Mac inspector, and the check times of the pull request.
    fields: phoneClient && session ? [["Worktree", session.worktree_path],
      ["tmux", session.tmux_session && session.tmux_session + (view?.state === "parked" ? "  (not running)" : "")],
      ["Created", creationDate(session.created_at)], ["Last opened", lastOpened(session.last_opened)]].filter(([, value]) => value) : [],
    copyPath: !!session?.worktree_path,
    timings: phoneTimings(phoneClient && session && view?.pr ? view.pr.checks : null),
    hint: session && createHints.get(session.id) || "", canAttach: canAttach(view),
    attach: { hidden: attachHidden, disabled: !!parkedLaunch || store.switching, parked: !!parked },
    phoneGit: { changes, review, busy: phoneClient && phoneRequest?.navigation === phoneNavigation },
  };
  if (supportsParked) store.parkedPicker = parked && !store.switching && !parkedLaunch ? session.id : null;
  // The Mac Actions button sits in the sidebar toolbar (Sidebar.vue), outside DetailPane's binding.
  if (desktop) $("manage").hidden = !store.online || !session;
  // Projects are added on the computer; the phone's + stays off until one exists.
  $("new").disabled = !store.online || noPhoneProjects();
}
function noPhoneProjects() {
  return phoneClient && !!phoneProjects && Object.keys(phoneProjects).length === 0;
}

function rowView(s, query) {
  const view = store.snapshot.views[s.id];
  const badges = sessionBadges(s, view, supportsLenses, phoneClient);
  if (supportsLenses && s.archived && query) badges.push({kind:"archived", text:"▤", title:"Archived"});
  return {
    id: s.id, name: s.name, state: supportsLenses ? knownState(view?.state) : view?.state || "unknown",
    stateHelp: stateLabel(view), showDetails: phoneClient && canAttach(view),
    pinned: Boolean(s.pinned), subgroup: s.folder || "", badges,
  };
}

function draw() {
  if (phoneListToolbar) {
    const state = noComputer ? "No computer" : store.online && !store.snapshot.err ? "Connected"
      : watchDisconnects || store.online ? "Connection issue" : "Connecting";
    // Connecting is said once, by the pill; a connection issue opens the status for its details.
    if (store.connection !== state) store.statusShown = state === "Connection issue";
    if (state === "Connected" && document.activeElement === $("phone-connection")) $("computer").focus();
    store.connection = state;
  }
  details();
  const query = store.search.trim().toLowerCase();
  const projects = new Map();
  for (const s of store.snapshot.sessions || []) {
    if (!matchesFilter(s, query, store.archived)) continue;
    if (!projects.has(s.project)) projects.set(s.project, []);
    projects.get(s.project).push(rowView(s, query));
  }
  // The selected session shows in the toolbar pill whatever the search hides (MacToolbar.vue).
  const current = desktop && (store.snapshot.sessions || []).find(s => s.id === store.selected);
  const selectedRow = current ? rowView(current, "") : null;
  if (JSON.stringify(selectedRow) !== JSON.stringify(store.selectedRow)) store.selectedRow = selectedRow;
  const folderFirst = folderFirstOn();
  organization?.update?.();
  if (sessionEdit) sessionEdit.update();
  const emptyFolders = folderFirst && !query ? folds.emptyFolders(store.snapshot.sessions || []) : [];
  const orderedProjects = supportsLenses && !folderFirst ? projectGroupsInOrder(projects, folds.config) : projects;
  const layout = sessionGroups(orderedProjects, supportsLenses && store.snapshot.rows, folderFirst && store.snapshot.folder_rows, emptyFolders, store.folderProjects);
  const groups = folds.prepare(layout, folderFirst, supportsLenses && !query);
  updateListState({ online: store.online, failed: watchDisconnects > 0, sessionCount: store.snapshot.sessions?.length || 0,
    hasRows: projects.size > 0, query, archived: store.archived, noComputer });
  if (desktop) updateSidebarSteps(groups);
  // A drag started on an older list must not commit: Vue keeps row nodes across updates, so node identity no longer shows a change.
  const signature = JSON.stringify([store.selected, groups, folderFirst, projectEmoji, store.online, folds.pending, !!query]);
  if (signature !== listSignature) {
    listSignature = signature;
    listRevision++;
  }
  // An identical snapshot must not re-render the list: a rebuilt row list rewrites layout and scroll offsets, which stops iOS momentum scrolling.
  const lensDisabled = !folderFirstAvailable();
  const unchanged = signature === listKey.signature && store.switching === listKey.switching && lensDisabled === listKey.lensDisabled;
  if (unchanged && store.list) {
    // Menus and batch selection read state beyond the rows (a pending move, say), so they still catch up.
    store.listRendered?.();
    return;
  }
  listKey = { signature, switching: store.switching, lensDisabled };
  store.list = {
    revision: listRevision,
    groups, emoji: projectEmoji, folderFirst, wrap: phoneListToolbar && groups.length > 0,
    online: store.online, actionable: store.online && !store.switching, searching: !!query, pending: folds.pending,
    lensDisabled, lensChecked: folderFirst, folderProjectsDisabled: phoneClient && !folderFirst,
  };
}
// SessionList.vue has rendered: the helpers that query its rows catch up.
store.listRendered = () => {
  macBatch?.refresh();
  phoneBatch?.refresh();
  updateSessionCommands?.();
  if (desktop) refreshMacMenu();
  refreshPhoneRowMenu?.();
};
store.rowActions = {
  click(event, id) {
    // ⌘-click on the Mac, Ctrl-click elsewhere, adds a row to the selection.
    const add = macDesktop ? event.metaKey : event.ctrlKey;
    if (desktop && (add || event.shiftKey) && store.online) return macBatch.pick(id, event.shiftKey);
    // A phone row is a direct request for its terminal when the session is live.
    if (!(macDesktop && event.ctrlKey)) selectSession(id, { explicit: phoneClient });
  },
  // Swift's DoubleClickCatcher: attach a live session, or start a parked one.
  dblclick(event, id) {
    if (event.metaKey || event.shiftKey || event.ctrlKey || macBatch.active || !store.online) return;
    selectSession(id);
    if (store.selected === id && !store.pane && !parkedLaunch) $("attach").click();
  },
  details: id => selectSession(id, { detailsOnly: true }),
  toggle: folds.toggle,
  openTag: openRowTag,
};

async function watch() {
  const snapshots = new Channel();
  let answered = false;
  let nextConfigRefresh = 0;
  let readingConfig;
  let watching = true;
  refreshListConfig = async function refreshProjectConfig(force = false) {
    if (!supportsLenses || (!force && (!store.snapshot.sessions?.length || Date.now() < nextConfigRefresh))) return;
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
    // The setup panel greets an install that has never reached a core.
    if (!answered && !demoMode) localStorage.setItem("coreSeen", "1");
    answered = true;
    store.coreMissing = "";
    if (next.err && !next.sessions?.length) {
      updateReleaseNotes?.(null);
      if (terminalColors) terminalColors.disconnect();
      phoneNavigation++;
      store.online = false;
      updateUsage(null);
      watchDisconnects++;
      phoneChanges?.connectionChanged();
      store.status = { text: `${computerLabel(store.activeComputer)} · Could not load sessions: ${next.err}` };
      draw();
      return;
    }
    if (!store.online && terminalColors) terminalColors.reconnect();
    store.online = true;
    phoneChanges?.connectionChanged();
    store.snapshot = next;
    if ((phoneClient || desktop) && store.host && !next.err) {
      const sessions = (next.sessions || []).map(s => s.id);
      const signature = JSON.stringify(sessions);
      if (signature !== browserSessions) {
        browserSessions = signature;
        sweepBrowsers(store.host, sessions).catch(() => { browserSessions = undefined; });
      }
    }
    updateReleaseNotes?.(next);
    updateUsage(next);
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
    if (store.chat && !canAttach(next.views[store.chat.id])) {
      closeChat();
      if (phoneClient) details(); else updateInspector();
    }
    showSessionCount();
    focusCreatedSession();
    draw();
    phoneNotices?.resolve();
  };
  try {
    await invoke("watch", { host: store.host, snapshots });
  } catch (error) {
    watching = false;
    updateReleaseNotes?.(null);
    if (terminalColors) terminalColors.disconnect();
    themeCatalogue = undefined;
    phoneNavigation++;
    store.online = false;
    updateUsage(null);
    watchDisconnects++;
    phoneChanges?.connectionChanged();
    const hint = (phoneClient || (desktop && store.activeComputer)) &&
      phoneConnectionHint(error, computerName(store.activeComputer), answered, desktop ? (macDesktop ? "Mac" : "computer") : "phone");
    // This device's own core never answered: it is not installed or not running. Say that, and how to
    // start it (SetupPanel.vue), in place of the socket's error.
    store.coreMissing = localCore && !store.activeComputer && !answered ? String(error) : "";
    store.status = { text: hint || (store.coreMissing ? `The Moomux core isn't running ${localCorePlace}.`
      : `${computerLabel(store.activeComputer)} disconnected · ${error}`) };
    draw();
    watchRetry = setTimeout(() => { watchRetry = 0; watch(); }, 2000);
  }
}

// A native popover light-dismisses on a click in the page, not when the window loses focus (a click
// on another app, or on a native pane). Close every open one here; manual popovers stay.
window.addEventListener("blur", () => {
  for (const popover of document.querySelectorAll(":popover-open:not([popover=manual])")) popover.hidePopover();
});

// Coming back to the foreground, the Watch socket may be dead without knowing
// it yet. refresh_watch ends a dead one, so the retry above reconnects.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || store.switching) return;
  invoke("refresh_watch", {host: store.host}).catch(error => {
    if (watchRetry && String(error).includes("No active session list")) {
      clearTimeout(watchRetry);
      watchRetry = 0;
      watch();
    }
  });
});

function showSessionCount() {
  const { err, sessions = [] } = store.snapshot;
  // The desktop sidebar hides its footer while connected (`link`). The demo keeps it up: it holds the way out.
  store.status = { host: `${computerLabel(store.activeComputer)} · `, link: !err && !demoMode,
    text: demoMode ? "sample sessions" : `${sessions.length} sessions${err ? ` · ${err}` : ""}` };
}

function closePane() {
  if (store.pane) release(store.selected, store.pane, false);
}

function detachPane(id = store.selected) {
  const retained = panes.get(id);
  if (!retained && store.chat?.id !== id) return;
  manualAttach.add(id);
  manualDetach.add(id);
  if (retained) return release(id, retained, false);
  // The chat holds no tmux client: Detach leaves it for the details, as it leaves the terminal.
  closeChat();
  updateInspector();
}

function release(id, retained, streamEnded = true) {
  if (retained === store.pane && store.showingPaneDetails) {
    store.showingPaneDetails = false;
    resetPaneBackButton();
  }
  panes.delete(id);
  const { instance, dispose } = retained;
  dispose();
  invoke("detach", { instance }).catch(console.error);
  if (retained !== store.pane) return;
  store.pane = null;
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

const chatKey = id => `${store.host}|${id}`;
// The selected session's chat, shown in place of its terminal, is store.chat: ChatView.vue draws it
// while it is set, and its teardown ends the conversation stream.
function closeChat() {
  if (!store.chat) return;
  store.chat = null;
  $("placeholder").hidden = !$("terminal").hidden;
  $("detach").hidden = $("pane-changes").hidden = true;
}
// Chat replaces the terminal: no tmux client stays attached behind it.
function openChat() {
  if (store.chat?.id === store.selected) return;
  closePane();
  closeChat();
  $("placeholder").hidden = true;
  $("terminal").hidden = true;
  // The terminal's header, with Terminal in place of Chat.
  $("detach").hidden = false;
  $("pane-changes").hidden = !phoneClient;
  const root = store.snapshot.sessions?.find(s => s.id === store.selected)?.worktree_path;
  const openUrl = url => iosClient && phoneTag ? phoneTag.open(url) : openWeb(url);
  const host = store.host, id = store.selected;
  store.chat = markRaw({
    invoke, Channel, host, id, root, openUrl, action: sessionAction, onTerminal: () => showChat(false),
    readImage: chatImageReader(path => invoke("session_action", { host, action: { method: "ReadFile", args: { id, path } } })),
    openImage(name, src) {
      const image = new Image();
      image.alt = name;
      image.addEventListener("error", () => image.replaceWith("Unable to display this image."), { once: true });
      image.src = src;
      showTerminalFile(name, image, undefined, { back: "Back to chat" });
    },
    imageUnavailable: path => showAlert(`Unable to preview ${path}`),
  });
  updateInspector();
}
function rememberChat(on) {
  if (on) chatSessions.add(chatKey(store.selected));
  else chatSessions.delete(chatKey(store.selected));
  localStorage.setItem("chatSessions", JSON.stringify([...chatSessions]));
}
function showChat(on) {
  rememberChat(on);
  if (on) openChat();
  else { closeChat(); openPane(); }
}
function updateViewToggle() {
  const session = store.snapshot.sessions?.find(s => s.id === store.selected);
  const toggle = $("view-toggle");
  // A terminal action, like Detach: shown while the terminal or chat is. Every
  // agent gets it: the core checks the pane and refuses chat when claude isn't running there.
  toggle.hidden = !session || store.showingPaneDetails ||
    ($("terminal").hidden && !store.chat);
  const label = store.chat ? "Terminal" : "Chat";
  toggle.dataset.mode = store.chat ? "chat" : "terminal";
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
  toggle.querySelector(".header-label").textContent = label;
  toggle.querySelector("path").setAttribute("d", store.chat ? "M4 6l6 6-6 6m8 0h8" : "M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-5 4v-4a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z");
}
$("view-toggle").onclick = () => showChat(!store.chat);

function openPane({ justLaunched = false } = {}) {
  phoneNavigation++;
  if (store.switching) return;
  if (store.chat) { rememberChat(false); closeChat(); }
  closePane();
  store.paneError = "";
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
  streamNotice.onmessage = message => { if (store.pane?.instance === instance) showNotice(message); };
  let streamGeneration = 0;
  reconnected.onmessage = generation => { streamGeneration = generation; };
  const id = store.selected;
  // The phones raise the software keyboard on entry only for a session waiting for input.
  const waiting = phoneClient && store.snapshot.views[id]?.state === "needs-input";
  manualAttach.delete(id);
  const surface = document.createElement("div");
  surface.className = "terminal-surface";
  // Native checks (tests/mac_browser.py) address the pane by it, as the page does.
  surface.dataset.instance = instance;
  if (nativePhone) surface.classList.add("native-phone-terminal");
  $("terminal").append(surface);
  const current = () => panes.get(id)?.instance === instance;
  let visibilityEpoch = 0;
  const visible = () => current() && store.pane?.instance === instance && store.selected === id && !store.switching &&
    !store.showingPaneDetails && !document.querySelector("dialog[open]");
  const foreground = () => visible() && store.online;
  function capturePane() {
    const epoch = visibilityEpoch, generation = streamGeneration, disconnects = watchDisconnects, originalHost = store.host;
    return () => foreground() && originalHost === store.host && epoch === visibilityEpoch &&
      generation === streamGeneration && disconnects === watchDisconnects;
  }
  // The demo's fake core answers only the streamed attach that xterm.js uses.
  const phoneGhostty = !demoMode && phoneGhosttyBridge && phoneUsesGhostty() ? phoneGhosttyBridge : null;
  const native = (!demoMode && $("renderer").value === "native") || !!phoneGhostty;
  const begin = (cols, rows) => !store.switching && invoke("attach", { request: {host: store.host, id, instance, cols, rows, native}, bytes, reconnected, streamNotice })
    .catch(error => {
      if (store.pane?.instance !== instance) return;
      store.paneError = String(error);
      const deleted = deletingSession === id || !store.snapshot.sessions?.some(s => s.id === id);
      if (phoneClient && !deleted) showAlert(String(error)); // The screen closes next; keep the reason.
    })
    .finally(() => {
      if (!current()) return;
      if (macDesktop && !store.host) manualAttach.add(id);
      release(id, panes.get(id));
    });
  // Serialize input and resize IPC calls so a paste cannot overtake a keystroke.
  let pending = Promise.resolve();
  const send = (method, args, stillCurrent) => {
    // A delayed IPC call can outlive both the outage and the next Watch tick.
    const remoteKeys = store.host && method === "keys";
    const watchAtInput = watchDisconnects;
    if (method === "keys") args.generation = streamGeneration;
    if (remoteKeys && !store.online) return;
    pending = pending.then(() => {
      if (current() && (!stillCurrent || stillCurrent()) && (!remoteKeys || watchAtInput === watchDisconnects)) {
        return invoke(method, { instance, ...args });
      }
    }).catch(console.error);
    return pending;
  };
  function selectMacWindow(delta) {
    if (foreground() && canAttach(store.snapshot.views[id])) {
      sessionAction("SelectWindow", {id, delta}).catch(error => showAlert(String(error)));
    }
  }
  // A remote computer's dev server opens in the session browser, as on the phones (a window on every desktop).
  const browseMac = desktop && (url => {
    if (!store.host || !isDevServer(url)) return false;
    invoke("mac_browser", { instance, url }).catch(error => showAlert(String(error)));
    return true;
  });
  // Windows and Ubuntu preview text files the same way, and open a temporary copy of an image
  // or PDF with the system's default app (the same command). Ubuntu shows the folder on failure.
  const readMacLink = desktop && macTerminalFileReader({
    capture: capturePane, read: path => sessionAction("ReadFile", { id, path }),
    preview: (path, name, text, open) => showTerminalFile(name, text, open, { title: path }),
    openCopy: (name, data, text) => invoke("open_mac_terminal_binary", { host: store.host, instance, name, data, ...(text && { text }) }),
    reveal: !store.host && (path => invoke("reveal_mac_terminal_file", { instance, id, path })),
    notice: showAlert,
  });
  const phoneLink = (iosClient || android) && {
    read: path => sessionAction("ReadFile", { id, path }),
    async present(destination) {
      if (android) {
        // The terminal honors "Open PRs in MergeRight" too, as on the iPhone.
        // A dev server opens in the in-app browser, through the computer, as on the iPhone.
        if (destination.web && isDevServer(destination.web.url)) {
          return androidPreview({ browser: { host: store.host, session: id, url: destination.web.url } });
        }
        const merge = destination.web && mergeRightLinks() && mergeRightURL(destination.web.url);
        if (merge && await androidPreview.mergeRightInstalled()) return androidPreview({ web: { url: merge } });
        return androidPreview(destination, showTerminalFile);
      }
      if (destination.file) {
        const text = iphoneTerminalText(destination.file);
        if (text !== null) {
          // Keep the inert copy available to share or save through Quick Look.
          return showTerminalFile(destination.file.name, text,
            () => invoke("phone_terminal_link", { destination: { file: destination.file } }));
        }
      }
      return destination.web && isDevServer(destination.web.url)
        ? invoke("phone_browser", { instance, url: destination.web.url })
        : invoke("phone_terminal_link", { destination, mergeRight: mergeRightLinks() });
    },
    notice: showAlert,
  };
  if (phoneGhostty) {
    let latestLink = 0;
    store.pane = openPhoneGhostty(phoneGhostty, {
      instance, surface, visible, send, begin, fontSize: savedPhoneTerminalSize(),
      colors: terminalColors,
      getAgent: () => store.snapshot.sessions?.find(session => session.id === id)?.agent || "claude",
      activateLink: text => {
        const request = ++latestLink;
        const current = capturePane();
        return activatePhoneTerminalLink(text, { ...phoneLink, current: () => request === latestLink && current() });
      },
      fileOptions: { capturePane, save: payload => sessionAction("SaveFile", payload),
        trigger: $("pane-attach-files"), notice: showAlert },
    });
    store.pane.rendererLabel = "Ghostty";
    panes.set(id, store.pane);
    store.pane.awaitingLive = justLaunched && store.snapshot.views[id]?.state === "parked";
    updateInspector();
    store.pane.open({ keyboard: waiting });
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
        op, instance, remote: !!store.host, ...rect.toJSON(), viewportWidth: innerWidth, viewportHeight: innerHeight,
      });
    };
    const observer = new ResizeObserver(() => place("layout"));
    let attached = false;
    const input = ({detail}) => {
      if (detail.instance !== instance) return;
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
    store.pane = { instance, renderer: "native", rendererLabel: "Ghostty", syncModal,
      pickFiles: () => pickAndUploadFiles(capturePane(), payload => sessionAction("SaveFile", payload),
        text => handler.postMessage({op:"paste", instance, text}), showAlert),
      async drop(op, name, base64, epoch) {
      if (op === "begin") currentDrop = capturePane();
      if (!store.host || !currentDrop?.()) return false;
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
    panes.set(id, store.pane);
    store.pane.awaitingLive = justLaunched && store.snapshot.views[id]?.state === "parked";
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
      if (!current() || store.pane?.instance !== instance || surface.inert) return;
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
    openCode: store.snapshot.sessions?.find(session => session.id === id)?.agent === "opencode",
    capture: capturePane, focus: () => terminal.focus(), paste: text => terminal.paste(text), notice: showAlert,
  };
  const save = payload => sessionAction("SaveFile", payload);
  if (macDesktop || (desktop && store.host && !ubuntuDesktop)) installMacTerminalDrop(surface, {
    ...dropOptions, remote: !!store.host, save,
  });
  // Without Tauri's event API (an older bridge, or a test stub) there are no drop paths; the pane still opens.
  else if (ubuntuDesktop && (store.host || window.moomuxLocalSocket) && window.__TAURI__?.event) installLocalPathDrop(surface, {
    ...dropOptions, signal, listen: (name, handler) => window.__TAURI__.event.listen(name, handler),
    upload: store.host && { save, read: path => invoke("read_dropped_file", { path }) },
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
      if (store.snapshot.sessions?.some(s => s.id === id) && canAttach(store.snapshot.views[id])) {
        sessionAction("SelectWindow", { id, delta }).catch(() => {});
      }
    }, () => {
      if (history.state?.phoneSession === id && history.state.host === store.host) $("back").click();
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
    ? () => store.snapshot.sessions?.find(session => session.id === id)?.agent || "claude"
    : null, phoneClient ? {
      capturePane() {
        const generation = streamGeneration, disconnects = watchDisconnects, originalHost = store.host;
        return () => current() && store.pane?.instance === instance && originalHost === store.host && store.online && !store.switching &&
          generation === streamGeneration && disconnects === watchDisconnects;
      },
      save: payload => sessionAction("SaveFile", payload),
    } : null);
  fit.fit();
  bytes.onmessage = buffer => {
    if (current()) terminal.write(new Uint8Array(buffer));
  };
  const observer = new ResizeObserver(() => { if (!surface.inert && surface.clientWidth) fit.fit(); });
  store.pane = { instance, renderer: "web", get rendererLabel() { return `xterm.js (${webgl ? "WebGL" : "DOM"})`; },
    insertSnippet: (choice, agent) => insertSnippet(terminal, choice, agent),
    editSnippets: () => terminalSnippets().edit(terminal),
    pickFiles: keybar.pickFiles ?? (desktop ? () => {
      if (visible()) pickAndUploadFiles(capturePane(), payload => sessionAction("SaveFile", payload),
        text => terminal.paste(text), showAlert, { convert: !!store.host });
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
    if (!hidden && store.showingPaneDetails) return;
    if (hidden && switchingSession) dropWebgl();
    if (!hidden) startWebgl();
    if (hidden) visibilityEpoch++;
    if (hidden && cancelLinks) cancelLinks();
    if (hidden && phoneSelection) phoneSelection.reset();
    keybar.hide(hidden);
    surface.inert = hidden;
    surface.style.visibility = hidden ? "hidden" : "";
    // A pane kept behind another session leaves the render tree: xterm.js stops drawing a
    // terminal that no longer intersects the page (it still parses the output, and repaints in
    // full when shown). A dialog only covers the pane for a moment, so that keeps its layout.
    if (hidden && switchingSession) surface.style.display = "none";
    if (!hidden) surface.style.display = "";
    // One xterm.js 5.5 redraw skips that pause: every scroll refreshes the selection, and the DOM
    // renderer (all a kept pane has) then rebuilds each row. Hold it while the pane is kept, and
    // let the next draw apply the selection. These are xterm.js internals, pinned at 5.5.0.
    const draws = terminal._core?._renderService;
    if (draws?._selectionState && hidden && switchingSession) draws.handleSelectionChanged = (start, end, columnSelectMode) => {
      Object.assign(draws._selectionState, { start, end, columnSelectMode });
      draws._needsSelectionRefresh = true;
    };
    if (!hidden) delete draws?.handleSelectionChanged;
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
  panes.set(id, store.pane);
  store.pane.awaitingLive = justLaunched && store.snapshot.views[id]?.state === "parked";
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
  store.pane?.instance === instance && store.pane.drop ? store.pane.drop(op, name, base64, epoch) : false;

async function launchParked(agent) {
  const id = store.selected, navigation = phoneNavigation;
  if (!supportsParked || parkedLaunch || store.pane || !store.online || store.switching || store.snapshot.views[id]?.state !== "parked") return;
  parkedLaunch = id;
  const current = () => store.selected === id && phoneNavigation === navigation && store.online && !store.switching &&
    !store.pane && !document.querySelector("dialog[open]") && store.snapshot.sessions.some(session => session.id === id);
  store.paneError = "";
  details();
  try {
    const reply = await sessionAction(agent ? "StartFresh" : "EnsureTmux", agent ? {id, agent} : {id});
    if (!current()) return;
    if (reply?.hint) { createHints.set(id, reply.hint); revealHints.add(id); }
    else createHints.delete(id);
    openPane({ justLaunched: true });
  } catch (error) {
    if (current()) store.paneError = agent && String(error).includes('unknown method "StartFresh"')
      ? "This core is too old to start a fresh conversation. Upgrade moomux on the selected computer." : String(error);
  } finally {
    parkedLaunch = null;
    details();
  }
}
$("attach").onclick = () => store.showingPaneDetails ? $("back").click() :
  supportsParked && store.snapshot.views[store.selected]?.state === "parked" ? launchParked() : openPane();
const renderer = $("renderer");
const supportsGhostty = macDesktop && !!window.webkit?.messageHandlers?.moomuxGhostty;
if (supportsGhostty) {
  const dialogs = new MutationObserver(() => store.pane?.syncModal?.());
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
// Find and ⌘F toggle the find box like the sidebar's Find button: a second press hides it and clears the search.
function toggleSearch() {
  // A narrow window has no Find button and always shows the box, so there it only focuses.
  if (desktop && wideNow() && store.searchShown) {
    store.searchShown = false;
    store.search = "";
    return;
  }
  focusSearch();
}
function focusSearch() {
  if (desktop) {
    showSidebar();
    store.searchShown = true;
  }
  // The find box shows on the next render (it hides while not searching).
  nextTick(() => {
    if (!$("search").getClientRects().length) document.body.classList.remove("selected");
    $("search").focus();
  });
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
    toggleSearch();
  }, { capture: true });
}
// Terminal text size: the Mac's View menu sends these commands; elsewhere Ctrl +, − and 0.
// preventDefault also keeps the webview from zooming the whole page.
if (desktop && !macDesktop) document.addEventListener("keydown", event => {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  const command = { "=": "zoom-in", "+": "zoom-in", "-": "zoom-out", "0": "zoom-reset" }[event.key];
  if (!command || !store.pane?.zoom || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  store.pane.zoom(command);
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
      workspaceMenuOpen()) return;
  if ((event.key === "PageDown" || event.key === "PageUp") && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (store.pane === panes.get(store.selected) && !store.switching && !$("terminal").hidden && canAttach(store.snapshot.views[store.selected])) {
      sessionAction("SelectWindow", { id: store.selected, delta: event.key === "PageDown" ? 1 : -1 })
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
function returnToList() {
  phoneNavigation++;
  closePane();
  closeChat();
  const returning = document.body.classList.contains("selected");
  document.body.classList.remove("selected");
  if (phoneClient && returning) $("sessions").scrollTop = phoneListScroll;
  detailStatusKey = null;
}
let completePhoneBack;
function goBackPhone(steps = 1, toTerminal = false) {
  if (completePhoneBack) return;
  const revision = phoneNavigation;
  const route = toTerminal ? {phoneSession:store.selected, host:store.host} : null;
  // A subframe history entry can consume the traversal without moving the
  // app's route or delivering popstate to the main frame.
  function complete(state, timedOut = false) {
    clearTimeout(timer);
    completePhoneBack = null;
    const arrived = route
      ? state?.phoneSession === route.phoneSession && state.host === route.host && !state.paneDetails && !state.phoneChanges
      : !state?.phoneSession && !state?.phoneChanges;
    if (!timedOut && arrived) return false;
    if (revision !== phoneNavigation) return false;
    history.replaceState(route, "");
    if (!toTerminal) returnToList();
    return true;
  }
  const timer = setTimeout(() => complete(null, true), 400);
  completePhoneBack = complete;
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
  $("back").setAttribute("aria-label", store.showingPaneDetails ? "Back to terminal" : "‹ Sessions");
  $("back").title = store.showingPaneDetails ? "Back to terminal" : "Back to sessions";
}
function setPaneDetails(show) {
  store.showingPaneDetails = show;
  $("terminal").hidden = show;
  $("placeholder").hidden = !show;
  $("detach").hidden = show;
  $("pane-changes").hidden = show;
  resetPaneBackButton();
  if (show) $("placeholder").scrollTop = 0;
  store.pane.hide(show);
  details();
}
$("back").onclick = () => {
  if (!phoneClient || !history.state?.phoneSession) return returnToList();
  if (completePhoneBack) return;
  const toTerminal = store.showingPaneDetails;
  // Restore keyboard focus inside the user's tap (WKWebView gesture requirement).
  if (toTerminal) {
    phoneNavigation++;
    setPaneDetails(false);
  }
  goBackPhone(1, toTerminal);
};
if (phoneClient) {
  $("detail-folder").onclick = () => organization.open(store.selected, $("detail-folder"));
  $("detail-copy-path").onclick = () => {
    const path = store.snapshot.sessions?.find(s => s.id === store.selected)?.worktree_path;
    if (path) copyText(path).then(() => showNotice("Copied worktree path"), e => showAlert(`Couldn’t copy: ${e}`));
  };
  $("detail-rename").onclick = () => sessionEdit.open(store.selected);
  $("detail-tags").onclick = () => sessionEdit.open(store.selected, true);
  window.addEventListener("moomux-browser-done", ({detail}) => {
    if (store.pane?.instance === detail) store.pane.restoreBrowserFocus?.();
  });
  // xterm: iOS raises the keyboard only for a user tap, so let the next tap
  // refocus. Ghostty's native view can take focus back right away.
  window.addEventListener("moomux-preview-done", () =>
    store.pane?.keyboardDismissed ? store.pane.keyboardDismissed() : store.pane?.restoreBrowserFocus?.());
  $("pane-browser").onclick = () => {
    if (!store.pane || !$("manage-sheet").open) return;
    const { instance } = store.pane;
    $("manage-sheet").close();
    const open = androidPreview ? androidPreview({ browser: { host: store.host, session: store.selected } })
      : invoke("phone_browser", { instance });
    open.catch(error => showAlert(String(error)));
  };
  $("pane-attach-files").onclick = () => {
    if (!store.pane?.pickFiles || !$("manage-sheet").open) return;
    $("manage-sheet").close();
    store.pane.hide(false);
    // Opening the shared input must stay in the user's WebKit tap.
    store.pane.pickFiles();
  };
  $("pane-computer").onclick = () => {
    $("manage-sheet").close();
    chooseComputer($("manage"));
  };
  $("pane-detach").onclick = () => {
    $("manage-sheet").close();
    detachPane();
  };
  $("pane-details").onclick = () => {
    if (!store.pane || !$("manage-sheet").open) return;
    $("manage-sheet").close();
    history.pushState({phoneSession:store.selected, host: store.host, paneDetails:store.pane.instance}, "");
    phoneNavigation++;
    setPaneDetails(true);
  };
  // Reload starts on the list, even when restoring a previous WebKit entry.
  history.scrollRestoration = "manual";
  history.replaceState(null, "");
  window.addEventListener("popstate", ({state}) => {
    if (completePhoneBack?.(state)) return;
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
      history.pushState({phoneSession:store.selected, host: store.host, ...(store.showingPaneDetails && {paneDetails:store.pane.instance})}, "");
      return;
    }
    if (store.pane && state?.host === store.host && store.selected === state.phoneSession) {
      phoneNavigation++;
      setPaneDetails(state.paneDetails === store.pane.instance);
      return;
    }
    if (state?.host === store.host && store.snapshot.sessions?.some(s => s.id === state.phoneSession)) {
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
  if (store.activeComputer && !demoMode && !computers.has(store.activeComputer)) {
    computers.add(store.activeComputer);
    localStorage.setItem("computers", JSON.stringify([...computers]));
  }
  return computers;
}
const computers = readComputers();
if (phoneListToolbar) {
  const menu = $("phone-list-menu"), options = $("phone-list-options");
  store.phoneGhostty = !!phoneGhosttyBridge;
  const settings = $("settings");
  const usageAgents = $("usage-agent-settings");
  usageAgents.hidden = false;
  let settingsFromUsage = false;
  settings.onclick = () => {
    settingsFromUsage = false;
    options.hidePopover();
    store.phoneSettings = "root";
  };
  usageAgents.onclick = () => {
    settingsFromUsage = true;
    store.phoneSettings = "agents";
  };
  $("phone-settings").addEventListener("close", () => {
    if (settingsFromUsage && $("phone-usage-sheet").open) usageAgents.focus();
    else menu.focus();
    focusCreatedSession();
  });
  $("about-sheet").addEventListener("close", () => menu.focus());
  $("phone-notes").onclose = () => menu.focus();
  phoneBatch = installSessionBatch({list: $("sessions"), phone: {options, menu},
    state: () => ({online: store.online && !store.switching && !store.snapshot.err, snapshot: store.snapshot, folders: folds.config.folders}),
    call: sessionAction, notice: showNotice, alert: showAlert, hidePane: hidden => store.pane?.hide?.(hidden)
  });
  // Sidebar.vue draws the hint from store.pullHint.
  bindPullRefresh($("sessions"), {
    refresh: refreshWorkspace, isRefreshing: () => refreshingWorkspace,
    onHint: ({ height, ready }) => {
      store.pullHint = { height, text: height ? (ready ? "Release to refresh" : "Pull to refresh") : store.pullHint.text };
    },
  });
  updatePhoneComputerTitle();
}
function updatePhoneComputerTitle() {
  if (phoneListToolbar) store.computerTitle = store.activeComputer ? computerName(store.activeComputer) : "Computers";
}
function syncPhoneRefreshHosts() {
  if (phoneClient && window.moomuxPhoneRefresh) {
    const names = Object.fromEntries([...computers].map(saved => [saved, computerName(saved)]));
    invoke("sync_phone_refresh_hosts", { hosts: [...computers], names }).catch(console.error);
    // Android's job runs only while a computer is saved, as the iPhone's BGTask does.
    window.moomuxAndroidRefresh?.postMessage(computers.size ? "schedule" : "cancel");
  }
}
syncPhoneRefreshHosts();
store.computerName = computerName;
store.launchParked = launchParked;
store.deviceDefaults = { autofocusNewSession, mergeRightLinks };
function computerName(target) {
  return localStorage.getItem(`computer-nickname:${target}`) || localStorage.getItem(`computer-name:${target}`) || target;
}
function computerLabel(target) {
  const name = target && computerName(target);
  return name && name !== target ? `${name} (${target})` : target || (window.moomuxWslCore ? "This PC (WSL)" : "Local computer");
}
function saveComputer(target) {
  if (computers.has(target)) return;
  localStorage.setItem("computers", JSON.stringify([...computers, target]));
  computers.add(target);
  syncPhoneRefreshHosts();
}
function removeComputer(target) {
  if (phoneClient || desktop) sweepBrowsers(target, []).catch(error => showAlert(String(error)));
  localStorage.setItem("computers", JSON.stringify([...computers].filter(saved => saved !== target)));
  computers.delete(target);
  localStorage.removeItem(`computer-name:${target}`);
  localStorage.removeItem(`computer-nickname:${target}`);
  syncPhoneRefreshHosts();
  syncComputersView();
}
async function switchComputer(target, forgotten, fromNotice = false) {
  if (store.switching) return;
  if (target && !computers.has(target)) return;
  if (target === store.activeComputer) {
    dismissComputerMenu();
    computersView.close();
    return;
  }
  if (phoneClient && phoneBusy.length) {
    showAlert(`${phoneBusy[0]}… Switch computers when it finishes.`);
    return;
  }
  store.switching = true;
  computersView.setBusy(true);
  if (phoneListToolbar) $("phone-computer-menu").setAttribute("aria-busy", "true");
  refreshManageActions?.();
  if (sessionEdit) sessionEdit.update();
  updateInspector();
  try {
    const previousHost = localStorage.getItem("host");
    if (!fromNotice && phoneNotices) await phoneNotices.cancelPending();
    await invoke("switch_computer", {host: target});
    try {
      localStorage.setItem("host", target);
      if (forgotten) removeComputer(forgotten);
    } catch (error) {
      await invoke("switch_computer", {host: store.host});
      try {
        if (localStorage.getItem("host") !== previousHost) {
          if (previousHost === null) localStorage.removeItem("host");
          else localStorage.setItem("host", previousHost);
        }
      } finally {
        if (store.host || localCore) watch();
      }
      throw error;
    }
    location.reload();
    return true;
  } catch (error) {
    store.switching = false;
    computersView.setBusy(false);
    if (phoneListToolbar) $("phone-computer-menu").removeAttribute("aria-busy");
    updateInspector();
    alert(`Could not switch computer: ${error}`);
    if (ios && !desktop) window.dispatchEvent(new Event("moomux-pairing-ready"));
  }
}
function dismissComputerMenu() {
  const menu = $("phone-computer-menu");
  if (!menu.matches(":popover-open")) return;
  menu.hidePopover();
  $("computer").focus({ preventScroll: true });
}
const computersView = mountComputers($("computers-root"), { edit: phoneClient || desktop, scan: canScanQR, link: iosClient || !!androidPreview }, {
  normalizeAddress: normalizeHost,
  confirm: confirmInDialog,
  notice: showNotice,
  switch: switchComputer,
  hidePane: () => store.pane?.hide(true),
  resumePane() {
    if (!store.pane || store.switching || document.querySelector("dialog[open]")) return false;
    store.pane.hide(false);
    return true;
  },
  saveAddress(target) {
    saveComputer(target);
    syncComputersView();
    // An attached terminal stays on its computer until the user selects a row.
    return phoneClient && !store.pane;
  },
  rename(target, nickname) {
    if (store.switching || !computers.has(target)) return;
    localStorage.setItem(`computer-nickname:${target}`, nickname);
    syncPhoneRefreshHosts();
    if (target === store.activeComputer && store.online) showSessionCount();
    syncComputersView();
  },
  forget(target) {
    if (store.switching || !computers.has(target)) return;
    if (target === store.activeComputer) {
      return switchComputer([...computers].find(saved => saved !== target) || "", target);
    }
    removeComputer(target);
  },
  scan: (current, reportError) => schedulePairing(() => readPairingScan(current, reportError)),
  openTailscale: event => openWeb(event.currentTarget.href).catch(error => showAlert(String(error))),
});
if (ios || android) installPhoneDrawers();
syncComputersView();

function syncComputersView() {
  updatePhoneComputerTitle();
  const endpoints = localCore ? ["", ...computers] : [...computers];
  computersView.update(endpoints.map(endpoint => ({
    endpoint,
    label: computerLabel(endpoint),
    active: endpoint === store.activeComputer,
    nickname: localStorage.getItem(`computer-nickname:${endpoint}`) || "",
    advertisedName: localStorage.getItem(`computer-name:${endpoint}`) || endpoint,
  })));
}
function chooseComputer(trigger) {
  if (store.switching || document.querySelector("dialog[open]")) return;
  return computersView.open("combined", trigger ?? $("mac-workspace-options") ?? document.activeElement);
}
// At launch, What's New can be up first (always, on a fresh install). Open the
// chooser once every dialog has closed, unless a computer connected meanwhile.
function chooseComputerAfterDialogs() {
  if (!document.querySelector("dialog[open]")) return chooseComputer();
  document.addEventListener("close", function retry() {
    queueMicrotask(() => {
      if (document.querySelector("dialog[open]")) return;
      document.removeEventListener("close", retry, true);
      if (!store.online && !store.switching) chooseComputer();
    });
  }, true);
}
if (phoneListToolbar) {
  const trigger = $("computer");
  const menu = $("phone-computer-menu");
  let unmount;
  menu.addEventListener("beforetoggle", event => {
    if (event.newState === "open") {
      if (store.switching) event.preventDefault();
      else menu.style.setProperty("--computer-menu-top", `${trigger.getBoundingClientRect().top + 12}px`);
      return;
    }
    if (!unmount) return;
    unmount();
    unmount = undefined;
  });
  menu.addEventListener("toggle", event => {
    if (event.newState !== "open" || !menu.matches(":popover-open") || unmount) return;
    const targets = [...computers];
    const names = targets.map(computerName);
    const duplicates = new Set(names.filter((name, index) => names.indexOf(name) !== index));
    const items = targets.map((target, index) => ({
      type: "checkbox", checked: target === store.activeComputer,
      label: duplicates.has(names[index]) ? computerLabel(target) : names[index],
      onSelect(event) {
        // Keep the menu available when the write guard or the endpoint refuses.
        event.preventDefault();
        if (computers.has(target)) switchComputer(target);
      },
    }));
    if (items.length) items.push({ type: "separator" });
    items.push({
      label: "Manage Computers…", class: "manage-computers",
      glyph: '<svg viewBox="0 0 24 24"><path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-6v2h2v1H8v-1h2v-2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 2v9h16V7Z"/></svg>',
      onSelect(event) {
        event.preventDefault();
        if (store.switching) return;
        dismissComputerMenu();
        computersView.open("manage", trigger);
      },
    });
    unmount = mountPhoneRowMenu(menu, {
      label: "Choose computer", items, onReady() {}, onClose: dismissComputerMenu,
    });
  });
  if (window.moomuxAndroidBack) window.addEventListener("pagehide", () => menu.hidePopover());
  menu.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    event.stopPropagation();
    dismissComputerMenu();
  }, true);
} else {
  $("computer").onclick = () => chooseComputer(desktop ? $("mac-workspace-options") : $("computer"));
}
$("detail-computer").onclick = () => chooseComputer($("detail-computer"));

async function offerPairing(raw) {
  let link, title;
  try {
    link = parsePairingLink(raw);
    title = `Connect to ${link.name}?`;
  } catch (error) { title = error.message; }
  const endpoint = link && (link.host.includes(":") ? `[${link.host}]:${link.port}` : `${link.host}:${link.port}`);
  const target = link && normalizeHost(endpoint);
  const previousPane = store.pane;
  function resumeTerminal() {
    if (store.pane === previousPane && !store.switching && !document.querySelector("dialog[open]")) store.pane?.hide(false);
  }
  if (!document.querySelector("dialog[open]")) store.pane?.hide(true);
  const answer = await computersView.offerPairing({
    title, valid: Boolean(target), name: link?.name,
    address: link ? (link.port === 45876 ? link.host : endpoint) : "",
  }, connected => {
    if (connected && target === store.activeComputer) computersView.close();
    if (!connected || target === store.activeComputer) resumeTerminal();
  });
  try {
    if (answer && !store.switching) {
      saveComputer(target);
      localStorage.setItem(`computer-name:${target}`, answer.name);
      syncPhoneRefreshHosts();
      syncComputersView();
      if (target === store.activeComputer && store.online) showSessionCount();
      await switchComputer(target);
    }
  } finally {
    // A failed handoff returns to the previous terminal.
    if (answer && target !== store.activeComputer) resumeTerminal();
  }
}

// A handoff reloads the page. Keep the unoffered part of a native batch
// across that reload, and revalidate every link before presenting it.
const pendingPairingKey = "pending-pairing-links";
let pairingWork = Promise.resolve();
function schedulePairing(readLinks) {
  pairingWork = pairingWork.then(async () => {
    if (store.switching) return;
    const queue = JSON.parse(sessionStorage.getItem(pendingPairingKey) || "[]");
    queue.push(...await readLinks());
    sessionStorage.setItem(pendingPairingKey, JSON.stringify(queue));
    while (!store.switching && queue.length) {
      const raw = queue.shift();
      sessionStorage.setItem(pendingPairingKey, JSON.stringify(queue));
      await offerPairing(raw);
    }
    if (!queue.length) sessionStorage.removeItem(pendingPairingKey);
  }).catch(console.error);
  return pairingWork;
}

// The native camera: a Tauri command on the iPhone, MainActivity's bridge on Android (null without it).
const pairingScanner = iosClient ? () => invoke("scan_pairing_qr") : androidScan;
async function readPairingScan(current, reportError) {
  if (!current()) return [];
  try {
    const raw = (await pairingScanner())?.trim();
    // A dismissed chooser cannot start pairing. A camera also reads unrelated codes: never open one.
    if (!current() || !raw) return [];
    if (/^moomux:\/\/connect(?:[/?#]|$)/i.test(raw)) return [raw];
    reportError(notALink);
  } catch (error) {
    reportError(error?.message || error);
  }
  return [];
}

// Pairing links and the QR camera, on both phones: one queue, one set of checks,
// one confirmation. Only the native ends are passed in: Tauri commands on the
// iPhone, MainActivity's bridges on Android (android-scanner.js, android-links.js).
function listenForPairing({ takeLinks, subscribeToLinks, scanOnce }) {
  // The iPhone collects links when told they are ready; Android pushes them,
  // and its first reply (possibly empty) is the launch batch.
  let launchLinks = takeLinks || (async () => []);
  if (takeLinks) window.addEventListener("moomux-pairing-ready", () => schedulePairing(takeLinks));
  if (subscribeToLinks) {
    let first;
    const launched = new Promise(resolve => { first = resolve; });
    subscribeToLinks(links => {
      if (first) { first(links); first = null; } else schedulePairing(async () => links);
    });
    launchLinks = () => launched;
  }
  // A cold-start URL gets its own confirmation instead of a camera sheet.
  const firstRun = !demoMode && scanOnce && !computers.size && localStorage.getItem("host") === null;
  if (!firstRun) return schedulePairing(launchLinks);
  return schedulePairing(async () => {
    const links = await launchLinks();
    if (links.length || sessionStorage.getItem(pendingPairingKey) || computersView.hasAddress()) return links;
    // What's New may be up first; the chooser, and so the scan, follows it.
    if (!computersView.isOpen()) await new Promise(resolve => window.addEventListener("moomux-chooser-open", resolve, { once: true }));
    if (computersView.hasAddress()) return [];
    return await computersView.scan(readPairingScan) || [];
  });
}
const phoneBusy = [];
const busyLabels = { EnsureTmux: "Starting tmux", StartFresh: "Starting fresh", KillTmux: "Killing tmux",
  DeleteSession: "Deleting session", CreateSession: "Creating session", AddProject: "Add project",
  UpdateProject: "Update project", RemoveProject: "Remove project" };
store.dispatch = sessionAction;
function sessionAction(method, args) {
  const work = invoke("session_action", { host: store.host, action: args ? {method, args} : {method} });
  // Slow writes and settings saves show a spinner in the Mac toolbar, as Swift's `busy` does.
  const label = desktop && (busyLabels[method] || (method === "SaveFile" && `Uploading ${args.name}`) ||
    (/^Set(?!Session|Folder|Project)/.test(method) && "Saving"));
  if (label) { const end = busy(label); work.then(end, end); }
  if (phoneClient && busyLabels[method]) {
    // Like the native app's `busy`: no computer switch while a write is in flight,
    // since a switch would drop its refusal and the form with it.
    const entry = busyLabels[method];
    phoneBusy.push(entry);
    const end = () => phoneBusy.splice(phoneBusy.indexOf(entry), 1);
    work.then(end, end);
  }
  return work;
}
function showNotice(message) { notices.show(message); }
$("recent-messages").onclick = notices.open;
$("help-link").onclick = () => store.openWeb(helpUrl);
$("report-issue").onclick = () => store.openWeb(issuesUrl);
let pendingCreated, attachWhenLive;
// ProjectSheet and the phone's Settings read these hooks too, so every client installs them.
const openSettings = installDesktopSettings({
  onClose: focusCreatedSession, readThemes, applyPalette, orderedProjectNames, chooseComputer,
  readFamilies: desktop ? () => invoke("list_font_families") : null,
  chooseProjectFolder: desktop && !store.host && window.moomuxLocalSocket ? () => invoke("choose_project_folder") : null,
  updateWaitingMenuEmoji: macDesktop ? updateWaitingMenuEmoji : null,
  localDiffTool: desktop && !store.host && localSocket, mergeRightInstalled: () => mergeRightHandler,
});
const openDesktopSettings = desktop ? openSettings : null;
store.openSettings = openDesktopSettings;
store.toggleSearch = toggleSearch;
function focusCreatedSession() {
  // The Create reply can beat the snapshot where tmux is up, so the new
  // session opens parked on details. Attach once it goes live, if still there.
  if (attachWhenLive && (attachWhenLive !== store.selected || store.pane || store.switching ||
      (phoneClient && !document.body.classList.contains("selected")))) attachWhenLive = null;
  if (attachWhenLive && canAttach(store.snapshot.views[attachWhenLive])) {
    attachWhenLive = null;
    openPane();
  }
  if (!pendingCreated) return;
  const { id, origin } = pendingCreated;
  // A create started in a terminal may replace that terminal, while a
  // create started from the list should leave a terminal opened meanwhile alone.
  const shouldFocus = autofocusNewSession() &&
    (origin ? store.pane === origin.pane && phoneNavigation === origin.navigation :
      desktop || (phoneClient && !document.body.classList.contains("selected")));
  if (!shouldFocus || store.switching || (origin && document.querySelector("dialog[open]"))) {
    pendingCreated = null;
    return;
  }
  // The watch can deliver the new row before or after the Create reply.
  if ($("settings-sheet").open || $("phone-settings")?.open) return;
  if (!store.snapshot.views[id]?.state || !store.snapshot.sessions?.some(s => s.id === id)) return;
  pendingCreated = null;
  selectSession(id);
  if (!store.pane && store.snapshot.views[id].state === "parked") attachWhenLive = id;
}
const { phoneChanges, openFile, showTerminalFile, askDelete, askKill } = installForms({
  openInteractiveHtml(name, source) {
    const request = { name, html: interactiveHtmlDocument(source) };
    return android ? androidPreview.openInteractive(request) : invoke("open_terminal_html", request);
  },
  canCreate: () => store.online && !store.switching && !noPhoneProjects(),
  reviewTarget: id => store.online && !store.switching && store.selected === id &&
    store.snapshot.sessions?.find(s => s.id === id),
  sessionById: id => store.online && !store.switching && store.snapshot.sessions?.find(s => s.id === id),
  onDeleting: id => { deletingSession = id; },
  onDeleted: id => {
    localStorage.removeItem(draftKey(store.host, id));
    if (phoneClient && store.selected === id) leavePhoneSession();
  },
  reviewLive: id => ["working", "needs-input", "background", "done"].includes(store.snapshot.views[id]?.state),
  phoneTag,
  onManageRefresh: refresh => { refreshManageActions = refresh; },
  sessionEdit, desktop, macDesktop,
  organization,
  host: store.host,
  prepareSessionCreated(fromPane) {
    const origin = fromPane && { pane: store.pane, navigation: phoneNavigation };
    return (id, hint) => {
      if (hint) createHints.set(id, hint);
      pendingCreated = { id, origin };
      focusCreatedSession();
      if (store.selected === id) details();
    };
  },
  inspectFiles: phoneClient,
  phoneGit: phoneClient && {
    available: phoneGitActions, run: runPhoneGit,
    connection: () => store.online && !store.switching ? watchDisconnects : null,
    changesOpened: pushChangesHistory, changesClosed: removeChangesHistory,
  },
  call: sessionAction,
  hideSurface: hidden => store.pane?.hide?.(hidden),
  selection() {
    const session = (store.snapshot.sessions || []).find(s => s.id === store.selected);
    return session && {...session, state: store.snapshot.views[store.selected]?.state};
  },
  notice: showNotice, alert: showAlert,
});
if (desktop) {
  // DesktopChanges.vue reads these when it opens.
  store.forms.desktopChanges = {
    readLocal: !store.host && window.moomuxLocalSocket ? (id, request) => invoke("local_changes", { id, request }) : null,
    connection: () => store.online ? watchDisconnects : null,
    computer: store.activeComputer,
  };
  $("desktop-changes-open").onclick = () => {
    const session = store.snapshot.sessions?.find(s => s.id === store.selected);
    if (store.online && !store.switching && hasChanges(session)) {
      store.forms.desktopChangesSheet.open(session);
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
  if (localCore || store.host) {
    try {
      await invoke("switch_computer", {host: store.host, restoring: true});
      watch();
    } catch (error) {
      store.status = { text: `Could not open computer: ${error}` };
      chooseComputerAfterDialogs();
    }
  } else {
    store.status = { text: "Choose a computer to connect." };
    // No Watch will draw the list: show its no-computer state now.
    draw();
    chooseComputerAfterDialogs();
  }
  if (phoneClient && window.moomuxPhoneRefresh) phoneNotices = installPhoneNotices();
  // Android's banners while the app is open: Rust computes them, MainActivity posts them.
  if (window.moomuxAndroidNotices) addEventListener("moomux-android-notices", event => {
    window.moomuxAndroidNotices.postMessage(event.detail);
  });
  if (ios && !desktop) listenForPairing({ scanOnce: pairingScanner,
    takeLinks: () => invoke("take_pairing_links") });
  else if (androidScan || androidLinks) listenForPairing({ scanOnce: pairingScanner,
    subscribeToLinks: androidLinks });
}

function installPhoneNotices() {
  let pending, read = 0, lastVisible;
  function visible() {
    const id = store.online && !store.switching && !document.hidden && document.body.classList.contains("selected") &&
      store.pane && !$("terminal").hidden && !document.querySelector("dialog[open]") ? store.selected : null;
    if (lastVisible === id) return;
    lastVisible = id;
    invoke("set_phone_visible", {host: store.activeComputer, id}).catch(console.error);
  }
  async function resolve() {
    if (!pending || store.switching) return;
    const route = pending;
    if (computers.has(route.host) && route.host !== store.activeComputer && route.navigation === phoneNavigation) {
      pending = null;
      // The destination reads the same native token after the switch barrier.
      if (await switchComputer(route.host, undefined, true)) return;
      await invoke("claim_phone_notice", {token:route.token});
      return resolve();
    } else if (computers.has(route.host) && route.navigation === phoneNavigation && !store.online) {
      return;
    }
    pending = null;
    if (!await invoke("claim_phone_notice", {token:route.token})) return;
    if (route.host !== store.activeComputer || !computers.has(route.host) || store.switching || !store.online ||
        route.navigation !== phoneNavigation) return;
    const session = store.snapshot.sessions?.find(s => s.id === route.id);
    const state = store.snapshot.views[route.id]?.state;
    if (!session || session.archived || !["needs-input", "working", "done", "background", "parked"].includes(state)) return;
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close("cancel");
    if (state !== "parked" && store.pane && store.selected === route.id && !$("terminal").hidden) return;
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
installStatusBarTap();
// A Swift import that wrote settings reloads the page, so start only after it.
swiftImport.then(changed => { if (!changed) start(); });
window.addEventListener("pagehide", () => {
  for (const [id, retained] of panes) release(id, retained, false);
  manualAttach.clear();
});
