import { reactive, shallowReactive } from "vue";
import { normalizeHost } from "./host.js";
import { demoHost, demoMode } from "./demo-core.js";

const host = demoMode ? demoHost : (localStorage.getItem("host") || "").trim();

// UI state that more than one region reads. app.js owns the writes for now.
export const store = shallowReactive({
  host,                                            // the computer this page talks to; "" is the local one
  activeComputer: demoMode ? host : normalizeHost(host) || host,
  snapshot: { sessions: [], views: {} },           // latest Watch snapshot
  online: false,                                   // the Watch stream is up
  coreMissing: "",                                 // this device's own core never answered: its connection error (SetupPanel.vue)
  openWeb: null,                                   // app.js's openWeb(url), reporting a failure itself; every outside link goes through it
  switching: false,                                // a computer switch is in flight
  selectedRow: null,                               // the selected session's row view, shown above the list and in the rail (app.js draw)
  selected: null,                                  // selected session id
  pane: null,                                      // the attached terminal pane for `selected`
  showingPaneDetails: false,                       // the phone shows details over a live pane
  chatByDefault: localStorage.getItem("chatByDefault") === "true",
  folderFirst: localStorage.getItem("folderFirst") === "true",
  file: { back: "", title: "", status: "", content: "", open: null, name: "" }, // what the file sheet shows
  phoneSettings: null,                             // asks the phone Settings screen to open: "root" or "agents"
  deviceDefaults: null,                            // { autofocusNewSession, mergeRightLinks } from mac-settings.js; importing it here would reorder the CSS
  computerName: null,                              // computerName(target), set by app.js
  forms: shallowReactive({}),                      // installForms options plus the create and manage sheets' controllers, filled by forms.js and the sheets
  listNotice: { message: "", action: null },       // the session list's empty/offline notice, with one { label, run } way out; list-state.js writes it, ListState.vue shows it
  usage: {},                                       // { usage, codex_usage, usage_setup } from the latest snapshot (usage.js)
  freeQuota: localStorage.getItem("showFreeQuota") === "true", // show quota left instead of used
  quotaWarning: localStorage.getItem("quotaWarning") === "threshold" ? "threshold" : "pace",
  usageSettingsOpen: false,                        // asks the phone Usage Settings sheet to open (UsageSheets.vue)
  notes: reactive({ app: null, core: null, update: "" }), // release-note panels: { subject, releases, open } or null, plus the core update text
  whatsNew: { version: undefined, releases: [] },  // the Mac What's New sheet's input (grouped core releases), replaced on every snapshot (MacNotesSheet.vue)
  appUpdate: null,                                 // { text, page } when a newer Mac app exists (app-update.js)
  aboutOpen: false,                                // asks the About sheet to open (AboutSheet.vue)
  sidebarStyle: (() => { try { return localStorage.getItem("sidebarCollapsed") === "true"; } catch { return false; } })(), // the Settings choice: the desktop sidebar is a rail of icons (mac-toolbar.js); kept across launches
  sidebarRailHover: (() => { try { return localStorage.getItem("sidebarRailHover") === "true"; } catch { return false; } })(), // the Rail opens the full list over the workspace while a mouse rests on it; off unless Settings turns it on
  sidebarRail: (() => { try { return localStorage.getItem("sidebarRail") === "true"; } catch { return false; } })(), // collapsed, a rail of icons (collapse, find, Sessions, Settings, status) when Settings picks it over the hover shelf; kept across launches
  sidebarCollapsed: false,                         // the sidebar as shown now: starts as sidebarStyle, and the toggle changes only this
  searchShown: false,                              // the desktop sidebar shows its find box, opened by Find or ⌘F (Sidebar.vue)
  openSettings: null,                              // app.js's openDesktopSettings, for the sidebar's Settings button
  toggleSearch: null,                              // app.js's toggleSearch, for the sidebar's Find button
  busy: [],                                        // running writes shown in the Mac toolbar: { label }
  refreshWorkspace: null,                          // app.js's refreshWorkspace, for the Mac toolbar's refresh button
  detail: null,                                    // what the detail pane shows, assembled by app.js details() (see DetailPane.vue)
  detailStatus: { text: "", shown: false },        // the phone's worktree change summary row
  detailLinks: { ticket: "", pr: "", merge: "", open: null }, // the phone's ticket, pull request and MergeRight links
  inspector: null,                                 // { session, view, connected, force } for the Mac inspector; a new object per update
  inspectorTools: null,                            // calls the Mac inspector needs from app.js (set once by app.js)
  openChatLink: null,
  chat: null,                                      // the open chat (markRaw), drawn by ChatView.vue; app.js opens and closes it
  paneError: "",                                   // the detail pane's alert text
  search: "",                                      // the session list's find box
  archived: false,                                 // Archived Only
  folderProjects: localStorage.getItem("showFolderProjects") === "true", // Projects in Folders
  list: { groups: [], emoji: {}, folderFirst: false, wrap: false, online: false, actionable: false, searching: false,
    pending: false, lensDisabled: true, lensChecked: false, folderProjectsDisabled: false }, // what the session list shows, rebuilt by app.js draw() (SessionList.vue)
  rowActions: null,                                // { click, dblclick, details, toggle, openTag } for list rows and headings, set by app.js
  listRendered: null,                              // app.js hook run after SessionList updates, for DOM-based row helpers
  computerTitle: "",                               // the phone list's title: the active computer's name (app.js)
  status: { host: "", link: false, text: "Connecting…" }, // the sidebar status line, replaced whole (app.js)
  connection: "Connecting",                        // the phone connection pill: Connecting, Connected or Connection issue (app.js draw())
  statusShown: false,                              // the phone list shows its status line; the pill toggles it
  phoneEmoji: localStorage.getItem("showProjectEmoji") === "true", // the phone list shows project emoji (PhoneSettings.vue)
  pullHint: { height: 0, text: "" },               // the phone list's pull-to-refresh hint, replaced whole (bindPullRefresh in app.js)
  selectSheet: { title: "", groups: [] },          // what the Android select sheet shows, replaced whole (android-select-sheet.js, SelectSheet.vue)
  parkedPicker: null,                              // id of the parked session whose "Start fresh with…" picker shows (app.js details())
  launchParked: null,                              // app.js's launchParked(agent)
  // Select Sessions mode: written by session-batch.js, read by SessionBatch.vue and the Select toggle and Done button.
  batch: reactive({ active: false, disabled: true, busy: false, count: "", finishedDisabled: true, finishedTitle: "", buttons: [],
    menuDisabled: true, on: {} }),
  dispatch: null,                                  // sessionAction(method, args), set by app.js
});
