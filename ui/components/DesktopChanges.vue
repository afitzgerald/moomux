<!-- The desktop Changes window (#desktop-changes): sources, commit history, a file tree, and a streamed review of
  every file's diff. Hunkwork renders and virtualizes the diff rows (desktop-diff-stream.js owns the [data-diff] host);
  Vue owns the window around them. app.js opens it through store.forms.desktopChangesSheet. -->
<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef } from "vue";
import { changeGroups, createDiffSearch, fileTreeRows, walkChange } from "@afitzgerald/hunkwork-web";
import { store } from "../store.js";
import { macDesktop as mac } from "../platform-info.js";
import { copyText } from "../clipboard.js";
import { isMarkdownPath, safeCurrentPath } from "../changed-files.js";
import { defaultCollapseNote, patchFiles, statusMark } from "../diff-files.js";
import { defaultDiffTextSize, maxDiffTextSize, minDiffTextSize, readDiffPreferences, writeDiffPreference } from "../desktop-diff-preferences.js";
import { installChangesResize } from "../desktop-changes-resize.js";
import { installDesktopDiffStream } from "../desktop-diff-stream.js";
import { loadBookmarks } from "../diff-bookmarks.js";
import { readBaseText, readWorktreeText } from "../markdown.js";
import { imageReader } from "../diff-image.js";
import { registerDialogCommands } from "../mac-session-commands.js";
import { confirmRange, hasChangesContent, olderChangesRequest, rangeUnsupportedMessage, remoteChangeReader, unknownChanges, unknownChangesRequest, workingRequest } from "../remote-changes.js";
import { unpushedPatch, unpushedSummary } from "../unpushed-changes.js";
import ChangesNotes from "./ChangesNotes.vue";
import CommitHistory from "./CommitHistory.vue";
import MarkdownPreview from "./MarkdownPreview.vue";

const f = store.forms;
const command = mac ? "Meta" : "Control";
const commandLabel = mac ? "⌘" : "Ctrl+";
const kinds = ["working", "unpushed", "history"];
const sourceLabels = { working: "Working tree", unpushed: "Unpushed", history: "History" };
const hashPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const basename = path => path.split("/").at(-1);

// What the window shows.
const dialog = ref(null);
const diff = ref(null);
const pinned = ref(null);
const scrollbars = ref(null);
const body = ref(null);
const filesList = ref(null);
const optionsMenu = ref(null);
const fileMenu = ref(null);
const fileOptions = ref(null);
const filterInput = ref(null);
const findInput = ref(null);
const closeButton = ref(null);
const sessionLabel = ref("");
const source = ref(null);
const sourceKinds = ref(new Set());
const navHidden = ref(true);
const status = ref("");
const basis = ref("");
const refreshDisabled = ref(false);
const commitRows = shallowRef([]);
const showGraph = ref(false);
const allUnpushed = ref(false);
const commitsShown = computed(() => source.value === "history" || (source.value === "unpushed" && !allUnpushed.value));
const selectedCommit = shallowRef(null);
const compared = shallowRef([]);   // the two commits being compared
const commitMessage = ref("");
const moreHidden = ref(true);
const moreDisabled = ref(false);
const files = shallowRef([]);
const visible = shallowRef([]);
const selectedFile = shallowRef(null);
const filter = ref("");
const showIgnored = ref(false);
const canShowIgnored = ref(false);
const ignoredPaths = shallowRef(new Set());
const heading = ref("Files");
const emptyMessage = ref("");
const bookmarks = shallowRef({ has: () => false, toggle: () => false, scope: list => list });
const marksVersion = ref(0);
const bookmarksOnly = ref(false);
const flatList = ref(localStorage.getItem("desktopDiffFlatList") === "true");
const foldedDirectories = shallowReactive(new Set());
const layout = ref("split");
const wrap = ref(false);
const hideWhitespace = ref(false);
const codeSize = ref(defaultDiffTextSize);
const hideSidebar = ref(false);
const findOpen = ref(false);
const findQuery = ref("");
const findCount = ref("");
const findStepsDisabled = ref(true);
const hunkCount = ref("");
const stepDisabled = ref([true, true]);
const menuFile = shallowRef(null);
const preview = shallowRef(null);

const search = createDiffSearch();
const groupsByFile = new WeakMap();
const collapseOverrides = new WeakSet();
let session, readLocal, readChanges, activeChange, highlightsSyntax = true, readContext, readImage, lastResult;
let request = 0, patchRequest = 0, commits, unavailableSources = "", settleCommit, viewer, reader;
let sourceData = new Map();
let rangeUnsupported = false;   // the connected core rejected a two-commit request
let anchorCommit = null;   // the commit a ⌘- or ⇧-click compares against

const keys = Object.fromEntries([
  ["find-open", "F", "Find"], ["find-next", "G", "Next match"], ["find-prev", "Shift+G", "Previous match"],
  ["prev-hunk", "J", "Previous change"], ["next-hunk", "K", "Next change"],
  ["bookmark-current", "Shift+B", "Bookmark file"],
  ["layout", "Shift+D", "Switch diff layout"], ["refresh", "R", "Refresh"],
].map(([name, binding, label]) => [name, {
  "aria-keyshortcuts": `${command}+${binding}`,
  title: `${label} (${binding.startsWith("Shift+") ? (mac ? "⇧" : "Shift+") : ""}${commandLabel}${binding.at(-1)})`,
}]));

const connection = () => f.desktopChanges.connection();
const worktreeRoot = () => session.worktree_path?.startsWith("/") ? session.worktree_path.replace(/\/+$/, "") : null;
const marked = path => (marksVersion.value, bookmarks.value.has(path));
const hasBookmarks = computed(() => (marksVersion.value, files.value.some(file => bookmarks.value.has(file.path))));
const treeRows = computed(() => fileTreeRows(visible.value, {
  flat: flatList.value, collapsed: filter.value.trim() ? new Set() : foldedDirectories,
}));
const visibleDirectories = computed(() => fileTreeRows(visible.value).map(row => row.directory).filter(Boolean));
const allFolded = computed(() => visibleDirectories.value.length > 0 && visibleDirectories.value.every(directory => foldedDirectories.has(directory)));
const foldDisabled = computed(() => flatList.value || !!filter.value.trim() || !visibleDirectories.value.length);
const searchable = computed(() => visible.value.some(file => file.patch && !file.raw));
const noFile = computed(() => !selectedFile.value);
const bookmarkedCurrent = computed(() => Boolean(selectedFile.value && marked(selectedFile.value.path)));
const previewable = computed(() => Boolean(selectedFile.value && isMarkdownPath(selectedFile.value.path)));
const sourceShown = kind => sourceKinds.value.has(kind);
const diffText = computed(() => `${codeSize.value}px`);

function setStatus(text) { status.value = text; }

// ---- Diff review
function paintDiff() {
  const key = viewer.key(selectedFile.value);
  for (const item of diff.value.querySelectorAll("[data-stream-file]")) {
    const active = item.dataset.streamFile === key;
    search.paint(item, item.dataset.streamFile);
    for (const row of item.querySelectorAll("[data-diff-line], [data-change-line]")) {
      row.parentElement.classList.toggle("changes-active-edit", active &&
        activeChange?.ids.includes(Number(row.dataset.diffLine ?? row.dataset.changeLine)) === true);
    }
  }
}

function findInPatch(delta) {
  search.setQuery(findOpen.value ? findQuery.value : "");
  const files = search.query ? visible.value.filter(file => file.patch && !file.raw) : [];
  search.update(files.map(file => ({ path: viewer.key(file), patch: file.patch })), hideWhitespace.value);
  const match = delta && selectedFile.value ? search.step(viewer.key(selectedFile.value), delta) : null;
  if (match) {
    const file = visible.value[Number(match.path)];
    const wasCollapsed = isCollapsed(file);
    if (wasCollapsed) {
      flipCollapse(file);
      viewer.update(options());
    }
    if (selectedFile.value !== file) setCurrentFile(file);
    else if (wasCollapsed) updateChanges();
    viewer.jump(file, match.row);
  }
  paintDiff();
  const summary = search.summary();
  findCount.value = summary;
  findStepsDisabled.value = !summary || summary === "No results";
}
async function openFind() {
  findOpen.value = true;
  await nextTick();
  findInput.value.focus();
  findInput.value.select();
  findInPatch();
}
async function closeFind() {
  findOpen.value = false;
  findInPatch();
  await nextTick();
  (searchable.value ? dialog.value.querySelector("[data-find-open]") : filterInput.value).focus();
}
function onFindInput(event) {
  findQuery.value = event.target.value;
  findInPatch();
}

function groups(file) {
  if (!file?.patch || file.raw || isCollapsed(file)) return [];
  let cached = groupsByFile.get(file);
  if (cached?.whitespace !== hideWhitespace.value) {
    cached = { whitespace: hideWhitespace.value, groups: changeGroups(file.patch, hideWhitespace.value) };
    groupsByFile.set(file, cached);
  }
  return cached.groups;
}

function nextChange(direction) {
  if (!selectedFile.value) return;
  const next = walkChange(visible.value, selectedFile.value, direction, file => ({ groups: groups(file) }), { selected: activeChange });
  if (next?.ids && (next.path !== activeChange?.path || next.index !== activeChange.index)) return next;
}

function updateChanges() {
  const count = groups(selectedFile.value).length;
  stepDisabled.value = [!nextChange(-1), !nextChange(1)];
  hunkCount.value = activeChange ? `${activeChange.index + 1} of ${count}` : `${count} ${count === 1 ? "change" : "changes"}`;
}

function updateReview() {
  updateChanges();
  findInPatch();
}

function stepChange(delta) {
  const next = nextChange(delta);
  if (!next) return;
  setCurrentFile(next.path);
  activeChange = next;
  viewer.jump(next.path, next.ids[0]);
  paintDiff();
  updateChanges();
}

const options = () => ({
  split: layout.value === "split", hideWhitespace: hideWhitespace.value, wrap: wrap.value, readContext, readImage,
  collapsed: isCollapsed, defaultCollapseNote, codeSize: codeSize.value, highlightsSyntax,
});
function setLayout(value) {
  layout.value = value;
  writeDiffPreference("layout", value);
  viewer.update(options());
  updateReview();
}
function onWrap(event) {
  wrap.value = event.target.checked;
  writeDiffPreference("wrap", wrap.value);
  viewer.update(options());
}
function onWhitespace(event) {
  hideWhitespace.value = event.target.checked;
  writeDiffPreference("hideWhitespace", hideWhitespace.value);
  activeChange = undefined;
  viewer.update(options());
  updateReview();
}
function isCollapsed(file) {
  return Boolean(defaultCollapseNote(file)) !== collapseOverrides.has(file);
}
function flipCollapse(file) {
  if (!collapseOverrides.delete(file)) collapseOverrides.add(file);
}
function toggleFile(file) {
  if (!file) return;
  flipCollapse(file);
  activeChange = undefined;
  setCurrentFile(file);
  viewer.update(options());
  viewer.jump(file);
  updateReview();
}

// ---- File list
const fileButton = file => filesList.value.querySelector(`.changes-file[title="${CSS.escape(file.path)}"]`);
function toggleBookmark(path) {
  bookmarks.value.toggle(path);
  marksVersion.value++;
  if (bookmarksOnly.value) {
    const index = visible.value.indexOf(selectedFile.value);
    const prefer = selectedFile.value?.path === path ? (visible.value[index + 1] ?? visible.value[index - 1])?.path : selectedFile.value?.path;
    const sidebarHadFocus = filesList.value.contains(document.activeElement);
    showFiles(prefer);
    if (sidebarHadFocus) nextTick(() => (selectedFile.value && fileButton(selectedFile.value) || fileOptions.value).focus({ preventScroll: true }));
  } else {
    updateBookmarkScope();
    updateReview();
  }
}
function positionMenu(menu, x, y, alignRight = false) {
  const { offsetWidth: width, offsetHeight: height } = menu;
  menu.style.left = `${Math.max(4, Math.min(x - (alignRight ? width : 0), window.innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
}
function onOptionsToggle(event) {
  if (event.newState !== "open") return;
  const anchor = fileOptions.value.getBoundingClientRect();
  positionMenu(optionsMenu.value, anchor.right, anchor.bottom + 4, true);
  const pick = name => optionsMenu.value.querySelector(`[data-${name}]`);
  (bookmarksOnly.value ? pick("bookmark-filter") : !hasBookmarks.value ? pick("flat-files") : pick("all-files")).focus({ preventScroll: true });
}
function onOptionsKey(event) {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const items = [...optionsMenu.value.querySelectorAll("button:not(:disabled):not([hidden])")];
  const index = items.indexOf(document.activeElement);
  const step = event.key === "ArrowUp" ? -1 : 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
    (index + step + items.length) % items.length;
  event.preventDefault();
  items[next].focus({ preventScroll: true });
}
function chooseFileScope(onlyBookmarked) {
  optionsMenu.value.hidePopover();
  bookmarksOnly.value = onlyBookmarked;
  showFiles();
}
async function keepFileVisible() {
  await nextTick();
  const button = selectedFile.value && fileButton(selectedFile.value);
  if (!button) return;
  const list = filesList.value;
  const bounds = list.getBoundingClientRect();
  const row = button.getBoundingClientRect();
  if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
  else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
}
async function toggleIgnored() {
  optionsMenu.value.hidePopover();
  const token = request;
  const next = !showIgnored.value;
  refreshDisabled.value = true;
  setStatus("Loading changes…");
  try {
    const result = await readChanges(session.id, workingRequest(next));
    if (token !== request || !dialog.value.open) return;
    showIgnored.value = next;
    sourceData.set("working", result);
    refreshDisabled.value = false;
    showSource("working", { preferFile: selectedFile.value?.path });
  } catch (error) {
    if (token === request) {
      refreshDisabled.value = false;
      setStatus(String(error));
    }
  }
}
function toggleFlat() {
  optionsMenu.value.hidePopover();
  flatList.value = !flatList.value;
  localStorage.setItem("desktopDiffFlatList", String(flatList.value));
  keepFileVisible();
}
function foldAll() {
  optionsMenu.value.hidePopover();
  const directories = visibleDirectories.value;
  if (allFolded.value) for (const directory of directories) foldedDirectories.delete(directory);
  else for (const directory of directories) foldedDirectories.add(directory);
  keepFileVisible();
}
async function toggleDirectory(directory) {
  const list = filesList.value, top = list.scrollTop;
  if (!foldedDirectories.delete(directory)) foldedDirectories.add(directory);
  await nextTick();
  list.scrollTop = top;
  list.querySelector(`[data-directory="${CSS.escape(directory)}"]`)?.focus({ preventScroll: true });
}
async function copyPath() {
  const file = menuFile.value;
  fileMenu.value.hidePopover();
  try {
    await copyText(file.path);
  } catch (error) {
    setStatus(`${unavailableSources} Could not copy the file path: ${error.message}`.trim());
  }
}
function openWorkingFile() {
  const file = menuFile.value;
  fileMenu.value.hidePopover();
  f.openFile(session.id, `${worktreeRoot()}/${file.path}`, file.path, "Back to diff", undefined, () => dialog.value.open);
}
// Same sides as the phones' Changes: pinned commits for a commit, the working file otherwise.
function previewFile(original) {
  const file = { ...original, currentPath: original.currentPath ?? (original.status === "removed" ? "" : original.path),
    addedFile: original.addedFile ?? original.status === "added" };
  const { base_commit: base = lastResult.commit, revision } = lastResult;
  const root = worktreeRoot();
  const readPinned = (path, hash) => readBaseText(f.call, session.id, path, hash);
  const both = readContext && !file.addedFile && file.currentPath;
  const [token, patchToken] = [request, patchRequest];
  let sides;
  const readSides = () => sides ??= readContext(file);
  preview.value = { file, options: {
    base, revision,
    readBefore: both ? async () => (await readSides()).before : readPinned,
    readAfter: both ? async () => (await readSides()).after :
      revision ? path => readPinned(path, revision) : root && (path => readWorktreeText(f.call, session.id, `${root}/${path}`)),
    current: () => dialog.value.open && token === request && patchToken === patchRequest,
  } };
}
function previewFromMenu() {
  const file = menuFile.value;
  fileMenu.value.hidePopover();
  previewFile(file);
}
async function openFileMenu(file, x, y) {
  menuFile.value = file;
  fileMenu.value.style.left = `${x}px`;
  fileMenu.value.style.top = `${y}px`;
  fileMenu.value.showPopover();
  await nextTick();
  positionMenu(fileMenu.value, x, y);
}
function onContextMenu(event, file) {
  event.preventDefault();
  const open = () => openFileMenu(file, event.clientX, event.clientY);
  // Where contextmenu fires on press (Mac, Linux), WebKit light-dismisses the popover on the
  // release that ends the same right-click, so open it after the release.
  if (event.buttons) addEventListener("pointerup", open, { once: true, capture: true });
  else open();
}
function onFileKey(event, file) {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const bounds = event.currentTarget.getBoundingClientRect();
  openFileMenu(file, bounds.left, bounds.bottom);
}
function selectFile(file) {
  setCurrentFile(file);
  viewer.jump(file);
}
function moveFile(delta) {
  const next = visible.value[visible.value.indexOf(selectedFile.value) + delta];
  if (next) selectFile(next);
}
function zoom(delta) {
  codeSize.value = delta ? Math.max(minDiffTextSize, Math.min(maxDiffTextSize, codeSize.value + delta)) : defaultDiffTextSize;
  writeDiffPreference("codeSize", codeSize.value);
  viewer.update(options());
}

function onKeydown(event) {
  const dlg = dialog.value;
  if (!dlg.open || event.isComposing || event.defaultPrevented ||
      (event.target !== document.body && !dlg.contains(event.target))) return;
  const key = event.key.toLowerCase();
  const click = name => dlg.querySelector(`[data-${name}]`).click();
  if (findOpen.value && key === "escape" && !dlg.querySelector(":popover-open")) {
    event.preventDefault();
    closeFind();
    return;
  }
  if (event.target === findInput.value && key === "enter") {
    findInPatch(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && ["arrowup", "arrowdown"].includes(key)) {
    event.preventDefault();
    moveFile(key === "arrowdown" ? 1 : -1);
    return;
  }
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
  if (event.altKey) {
    if ((key === "s" || event.code === "KeyS") && !event.shiftKey) {
      event.preventDefault();
      hideSidebar.value = !hideSidebar.value;
      if (hideSidebar.value) diff.value.focus({ preventScroll: true });
    }
    return;
  }
  const shortcuts = event.shiftKey
    ? { b: "bookmark-current", g: "find-prev" }
    : { f: "find-open", g: "find-next", j: "prev-hunk", k: "next-hunk", r: "refresh" };
  if (Object.hasOwn(shortcuts, key)) {
    if (key === "g" && !findOpen.value) return;
    event.preventDefault();
    click(shortcuts[key]);
  } else if (event.shiftKey && key === "d") {
    event.preventDefault();
    setLayout(layout.value === "split" ? "unified" : "split");
  } else if (mac) {
    // The native menu owns ⌘H/⌘L and the zoom keys on macOS (mac-session-commands.js).
    return;
  } else if (!event.shiftKey && (key === "h" || key === "l")) {
    event.preventDefault();
    moveFile(key === "h" ? -1 : 1);
  } else if (["+", "=", "-", "0"].includes(key)) {
    event.preventDefault();
    zoom(key === "0" ? 0 : key === "-" ? -1 : 1);
  }
}

function setCurrentFile(file) {
  if (!file || selectedFile.value === file) return;
  selectedFile.value = file;
  activeChange = undefined;
  viewer.current(file);
  keepFileVisible();
  updateReview();
}

function updateBookmarkScope() {
  if (!hasBookmarks.value && files.value.length) bookmarksOnly.value = false;
}

function showFiles(prefer = selectedFile.value?.path, empty = "No changed files.") {
  updateBookmarkScope();
  const text = filter.value.trim().toLowerCase();
  const scope = bookmarks.value.scope(files.value, bookmarksOnly.value);
  visible.value = scope.filter(file => `${file.path} ${file.previousPath || ""}`.toLowerCase().includes(text));
  const totals = visible.value.reduce((counts, file) => [counts[0] + (file.additions || 0), counts[1] + (file.deletions || 0)], [0, 0]);
  heading.value = `${visible.value.length}${text ? ` of ${scope.length}` : ""} ${bookmarksOnly.value ? "bookmarked " : ""}${visible.value.length === 1 ? "file" : "files"} · +${totals[0]} −${totals[1]}`;
  const file = visible.value.find(file => file.path === prefer) || visible.value[0];
  const message = text && scope.length ? "No files match this filter." : empty;
  selectedFile.value = null;
  activeChange = undefined;
  emptyMessage.value = file ? "" : message;
  viewer.show(visible.value, file, options(), message);
  if (file) setCurrentFile(file);
  else updateReview();
}

function onListKey(event, which) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const list = event.currentTarget;
  const buttons = [...list.querySelectorAll(which === "files" ? ".changes-file" : "button")];
  const index = buttons.indexOf(event.target);
  if (index < 0 || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
    Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
  buttons[next].focus();
  clearTimeout(settleCommit);
  if (which === "files") buttons[next].click();
  // Each commit loads its own diff, so wait until a held arrow key stops.
  else settleCommit = setTimeout(() => { if (document.activeElement === buttons[next]) buttons[next].click(); }, 150);
}

const review = shallowRef(null);
function showResult(result, prefer) {
  review.value = { session, result, check: () => readChanges(session.id, workingRequest(showIgnored.value)) };
  canShowIgnored.value = source.value === "working" && !!result.supports_ignored;
  ignoredPaths.value = new Set(result.ignored_paths);
  files.value = patchFiles(result);
  lastResult = result;
  readContext = contextReader(session, result);
  const base = result.base_commit || result.commit;
  readImage = imageReader(f.call, session.id, { base: hashPattern.test(base || "") ? base : null,
    revision: hashPattern.test(result.revision || "") ? result.revision : null, root: worktreeRoot() });
  const empty = result.ok === false ? "No Git worktree." : result.truncated ? "The first file exceeds the patch limit." :
    source.value === "working" ? "No working-tree edits." : "No changes in this comparison.";
  setStatus([unavailableSources,
    result.truncated && files.value.length ? "Patch limit reached. More changes may be omitted." : ""].filter(Boolean).join(" "));
  showFiles(prefer, empty);
  if (!files.value.length && result.patch) {
    const raw = document.createElement("pre");
    raw.textContent = result.patch;
    diff.value.replaceChildren(raw);
  }
}

function contextReader(target, result) {
  const base = result.base_commit || result.commit;
  if (!hashPattern.test(base || "")) return null;
  const comparison = source.value === "comparison";
  return async file => {
    const path = file.path;
    const oldPath = file.previousPath || path;
    if (!safeCurrentPath(path) || !safeCurrentPath(oldPath)) throw Error("Context unavailable for this file.");
    if (!comparison) return readChanges(target.id, { kind: "context", base, revision: result.revision, path, old_path: oldPath });
    const root = target.worktree_path.replace(/\/+$/, "");
    const fullPath = `${root}/${path}`;
    const [before, after] = await Promise.all([
      readBaseText(f.call, target.id, oldPath, base),
      readWorktreeText(f.call, target.id, fullPath),
    ]);
    if (before === null) throw Error("Context unavailable.");
    return { before, after };
  };
}

// ---- Commit history
const resetHistory = graph => {
  showGraph.value = graph;
  commitRows.value = [];
  selectedCommit.value = null;
  compared.value = [];
  anchorCommit = null;
  commitMessage.value = "";
  const list = dialog.value.querySelector("[data-commits]");
  if (list) list.scrollTop = 0;
};
const addCommits = items => { commitRows.value = [...commitRows.value, ...items]; };
async function positionHistory(hash) {
  await nextTick();
  const list = dialog.value.querySelector("[data-commits]");
  list.scrollTop = 0;
  if (!hash) return;
  const row = list.querySelector(`[data-hash="${CSS.escape(hash)}"]`);
  if (!row) return;
  const bottom = row.getBoundingClientRect().bottom;
  const viewport = list.getBoundingClientRect().bottom;
  if (bottom > viewport) list.scrollTop = bottom - viewport;
}

async function showAllUnpushed(prefer) {
  allUnpushed.value = true;
  compared.value = [];
  selectedCommit.value = null;
  files.value = [];
  basis.value = "All unpushed changes";
  setStatus(unavailableSources);
  showFiles(undefined, "Loading unpushed changes…");
  const token = ++patchRequest;
  const generation = connection();
  const current = () => dialog.value.open && token === patchRequest;
  try {
    const result = await unpushedPatch(sourceData.get("unpushed"), { id: session.id, readChanges, call: f.call,
      current: () => current() && (readLocal || connection() === generation) });
    if (!current()) return;
    basis.value = unpushedSummary(result);
    showResult(result, prefer);
  } catch (error) {
    if (current()) showFiles(undefined, String(error));
  }
}

function toggleUnpushed() {
  filter.value = "";
  bookmarksOnly.value = false;
  if (!allUnpushed.value) return showAllUnpushed();
  allUnpushed.value = false;
  const commit = anchorCommit || commits[0];
  selectCommit(commit);
  positionHistory(commit.hash);
}

async function selectCommit(commit, prefer) {
  selectedCommit.value = anchorCommit = commit;
  compared.value = [];
  basis.value = sourceData.get(source.value)?.basis ?? "";
  commitMessage.value = "";
  nextTick(() => { const detail = dialog.value.querySelector("[data-commit-detail]"); if (detail) detail.scrollTop = 0; });
  files.value = [];
  setStatus(unavailableSources);
  showFiles(undefined, "Loading commit…");
  const token = ++patchRequest;
  try {
    const result = await readChanges(session.id, { kind: "commit", hash: commit.hash });
    if (dialog.value.open && token === patchRequest) {
      commitMessage.value = result.message || "";
      showResult(result, prefer);
    }
  } catch (error) {
    if (dialog.value.open && token === patchRequest) showFiles(undefined, String(error));
  }
}

// ⌘- or ⇧-click a second commit to see what changed between the two. The two hashes go
// unordered: the core decides which is older, and the labels come from its reply.
function chooseCommit(commit, event) {
  if (rangeUnsupported || !(event?.metaKey || event?.ctrlKey || event?.shiftKey) || !anchorCommit || commit.hash === anchorCommit.hash) {
    return selectCommit(commit);
  }
  return compareCommits(anchorCommit, commit);
}

async function compareCommits(first, second, prefer) {
  selectedCommit.value = null;
  compared.value = [first.hash, second.hash];
  commitMessage.value = "";
  files.value = [];
  setStatus(unavailableSources);
  basis.value = "Comparing two commits. Click a commit to go back.";
  showFiles(undefined, "Loading comparison…");
  const token = ++patchRequest;
  try {
    const result = await readChanges(session.id, { kind: "range", from: first.hash, to: second.hash });
    if (!dialog.value.open || token !== patchRequest) return;
    if (result.ok !== false) {
      const [older, newer] = confirmRange(result, compared.value);
      compared.value = [older, newer];
      basis.value = `Comparing ${older.slice(0, 10)} to ${newer.slice(0, 10)}, oldest first. Click a commit to go back.`;
    }
    showResult(result, prefer);
  } catch (error) {
    if (!dialog.value.open || token !== patchRequest) return;
    if (!readLocal && unknownChangesRequest(error)) {
      // A core older than the two-commit request: stop offering the gesture.
      rangeUnsupported = true;
      unavailableSources = [unavailableSources, rangeUnsupportedMessage].filter(Boolean).join(" ");
      compared.value = [];
      basis.value = sourceData.get(source.value)?.basis ?? "";
      setStatus(unavailableSources);
      showFiles(undefined, rangeUnsupportedMessage);
    } else showFiles(undefined, String(error));
  }
}

// Pages are added to the cached source, so switching sources or Refresh keeps them.
// One page read per source at a time: a second More click while one is loading
// shares it, so the same offset is never appended twice.
const olderReads = new WeakMap();
function readOlder(kind, data) {
  if (olderReads.has(data)) return olderReads.get(data);
  const read = readChanges(session.id, olderChangesRequest(kind, data)).then(result => {
    data.commits.push(...result.commits);
    data.more = result.more;
    return result;
  }).finally(() => olderReads.delete(data));
  olderReads.set(data, read);
  return read;
}

async function loadMore(event) {
  const token = request;
  const hadFocus = document.activeElement === event.currentTarget;
  moreDisabled.value = true;
  try {
    const result = await readOlder(source.value, sourceData.get(source.value));
    if (!dialog.value.open || token !== request) return;
    addCommits(result.commits);
    moreHidden.value = !result.more;
    const first = result.commits[0];
    if (first) {
      // The list scrolls and the button sits below it, so without this the new rows land off screen and the click looks dead.
      await nextTick();
      const row = dialog.value.querySelector(`[data-commits] [data-hash="${CSS.escape(first.hash)}"]`);
      row?.scrollIntoView({ block: "start" });
      if (hadFocus && moreHidden.value) row?.focus({ preventScroll: true });
    }
  } catch (error) {
    if (dialog.value.open && token === request) setStatus(String(error));
  } finally {
    if (token === request) moreDisabled.value = false;
  }
}

function showSource(next, { preferFile, preferCommit, preferCompare, preferAll, empty } = {}) {
  request++;
  patchRequest++;
  source.value = next;
  canShowIgnored.value = false;
  files.value = [];
  commits = [];
  selectedFile.value = selectedCommit.value = null;
  const commitList = next === "history" || next === "unpushed";
  allUnpushed.value = false;
  resetHistory(next === "history");
  moreHidden.value = true;
  moreDisabled.value = false;
  setStatus(unavailableSources);
  basis.value = "";
  const result = sourceData.get(next);
  if (!result) {
    showFiles(undefined, empty);
  } else if (commitList) {
    basis.value = result.basis;
    commits = result.commits;
    addCommits(commits);
    moreHidden.value = !result.more;
    const previous = commits.find(item => item.hash === preferCommit);
    const pair = preferCompare?.map(hash => commits.find(item => item.hash === hash));
    if (preferAll && next === "unpushed") {
      anchorCommit = previous || commits[0];
      showAllUnpushed(preferFile);
    } else if (previous && pair?.every(Boolean)) {
      // Refresh keeps a comparison when both of its commits are still listed.
      anchorCommit = previous;
      compareCommits(...pair, preferFile);
    } else selectCommit(previous || commits[0], preferFile);
    positionHistory(previous?.hash);
  } else {
    basis.value = next === "comparison"
      ? `Comparison provided by the connected computer${result.base ? ` · against ${result.base}` : ""}.`
      : showIgnored.value ? "Working tree including ignored files (!)." : "Staged, unstaged, and untracked edits compared with HEAD.";
    showResult(result, preferFile);
  }
}

async function loadSources(keepSelection) {
  const previous = keepSelection ? source.value : null;
  const preferFile = keepSelection ? selectedFile.value?.path : undefined;
  const preferCommit = keepSelection ? (selectedCommit.value ?? anchorCommit)?.hash : undefined;
  const preferAll = keepSelection && allUnpushed.value;
  const loaded = commits?.length ?? 0;
  const preferCompare = keepSelection && compared.value.length ? [...compared.value] : undefined;
  const dlg = dialog.value;
  refreshDisabled.value = true;
  unavailableSources = rangeUnsupported ? rangeUnsupportedMessage : "";
  showSource(null, { empty: "Loading changes…" });
  let token = request;
  const generation = connection();
  let showedWorking = false;
  const results = await Promise.allSettled(kinds.map(async kind => {
    const data = await readChanges(session.id, kind === "working" ? workingRequest(showIgnored.value) : { kind, offset: 0 });
    if (kind === "working" && (!previous || previous === kind) && dlg.open && token === request &&
        (readLocal || generation === connection()) && hasChangesContent(kind, data)) {
      sourceData.set(kind, data);
      if (!keepSelection) filter.value = "";
      showSource(kind, { preferFile });
      token = request;
      showedWorking = true;
    }
    return data;
  }));
  if (!dlg.open || token !== request) return;
  sourceData = new Map();
  const failures = [];
  const sameConnection = generation === connection();
  for (const [index, kind] of kinds.entries()) {
    const reply = results[index];
    if (reply.status === "rejected" || (!readLocal && !sameConnection)) {
      failures.push(sourceLabels[kind]);
      continue;
    }
    const data = reply.value;
    if (hasChangesContent(kind, data)) sourceData.set(kind, data);
  }
  // Preserve the single comparison for older cores and unreadable local worktrees.
  if (failures.length === kinds.length &&
      (readLocal || (sameConnection && results.some(reply => unknownChanges(reply.reason))))) {
    try {
      const comparison = await f.call("Diff", { id: session.id });
      if (!dlg.open || token !== request) return;
      if (!readLocal && generation !== connection()) throw Error("The connection changed.");
      sourceData.set("comparison", comparison);
      failures.length = 0;
    } catch {
      if (!readLocal) failures.splice(0, failures.length, "comparison");
    }
    if (!dlg.open || token !== request) return;
  }
  // Reload the older pages that were open, so a selection on them survives Refresh.
  const reloaded = sourceData.get(previous);
  try {
    // Both commits of a comparison must be listed again, not only its anchor.
    const wanted = [preferCommit, ...(preferCompare ?? [])].filter(Boolean);
    while (wanted.length && reloaded?.more && reloaded.commits.length < loaded &&
        !wanted.every(hash => reloaded.commits.some(commit => commit.hash === hash))) {
      await readOlder(previous, reloaded);
      if (!dlg.open || token !== request) return;
    }
  } catch {
    // Keep the pages that loaded; the selection falls back to the newest commit.
  }
  if (failures.length) unavailableSources = `Couldn’t check: ${failures.join(", ")}.`;
  sourceKinds.value = new Set(kinds.filter(kind => sourceData.has(kind)));
  navHidden.value = !sourceKinds.value.size;
  const next = sourceData.has(previous) ? previous : sourceData.keys().next().value;
  if (showedWorking && next === "working") {
    if (unavailableSources) setStatus(`${unavailableSources} ${status.value}`.trim());
  } else {
    if (!keepSelection || previous !== next) filter.value = "";
    const empty = failures.length ? "No changes available to show." : "No working-tree edits or commits.";
    showSource(next, previous === next ? { preferFile, preferCommit, preferCompare, preferAll, empty } : { empty });
  }
  refreshDisabled.value = false;
}

function pickSource(kind) {
  if (refreshDisabled.value || source.value === kind) return;
  filter.value = "";
  showSource(kind);
}

function onClose() {
  if (dialog.value.open) return;
  request++;
  patchRequest++;
  review.value = null;
  viewer.suspend();
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
}

function open(target) {
  if (document.querySelector("dialog[open]")) return;
  const { readLocal: local, computer } = f.desktopChanges;
  readLocal = local;
  showIgnored.value = false;
  rangeUnsupported = false;
  readChanges = readLocal || (reader ??= remoteChangeReader(f.call, connection));
  session = target;
  foldedDirectories.clear();
  bookmarks.value = loadBookmarks(computer, target.worktree_path);
  bookmarksOnly.value = false;
  const preferences = readDiffPreferences();
  codeSize.value = preferences.codeSize;
  highlightsSyntax = preferences.highlightsSyntax;
  hideSidebar.value = false;
  findOpen.value = false;
  findQuery.value = "";
  layout.value = preferences.layout;
  wrap.value = preferences.wrap;
  hideWhitespace.value = preferences.hideWhitespace;
  sessionLabel.value = [target.name, target.branch].filter(Boolean).join(" · ");
  navHidden.value = true;
  f.hideSurface(true);
  dialog.value.showModal();
  closeButton.value.focus();
  loadSources(false);
}

onMounted(() => {
  viewer = installDesktopDiffStream(diff.value, pinned.value, scrollbars.value,
    { select: setCurrentFile, didMount: paintDiff, toggleFile });
  installChangesResize(body.value, viewer.resize);
  registerDialogCommands(dialog.value, {
    "diff-file-previous": () => moveFile(-1), "diff-file-next": () => moveFile(1),
    "zoom-in": () => zoom(1), "zoom-out": () => zoom(-1), "zoom-reset": () => zoom(0),
  });
  document.addEventListener("keydown", onKeydown);
  f.desktopChangesSheet = { open };
});
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
<dialog id="desktop-changes" ref="dialog" aria-labelledby="desktop-changes-title" :data-hide-sidebar="hideSidebar ? '' : null"
  :style="{ '--changes-text-size': diffText }" @close="onClose">
  <header class="changes-header">
    <h2 id="desktop-changes-title">Changes</h2>
    <p id="desktop-changes-session">{{ sessionLabel }}</p>
    <ChangesNotes v-if="review && files.length" :key="request + '-' + patchRequest" v-bind="review" :current="selectedFile?.path"
      @finish="dialog.close()" />
    <div class="changes-controls"><button data-refresh v-bind="keys.refresh" :disabled="refreshDisabled" @click="loadSources(true)">Refresh</button><button ref="closeButton" data-close @click="dialog.close()">Close</button></div>
  </header>
  <div class="changes-scopes">
    <nav aria-label="Review source" :hidden="navHidden">
      <button v-for="kind in kinds" :key="kind" :data-source="kind" :hidden="!sourceShown(kind)"
        :aria-pressed="String(source === kind)" :autofocus="kind === 'working' ? true : null" @click="pickSource(kind)">{{ sourceLabels[kind] }}</button>
    </nav>
    <button v-if="source === 'unpushed'" type="button" data-all-unpushed @click="toggleUnpushed">{{ allUnpushed ? "Show commits" : "All changes" }}</button>
    <p data-basis aria-live="polite">{{ basis }}</p>
    <button data-clear-compare type="button" :hidden="!compared.length" @click="selectCommit(anchorCommit)">Clear comparison</button>
    <p data-status role="status">{{ status }}</p>
  </div>
  <div ref="body" class="changes-body">
    <section id="changes-commit-list" data-commit-section class="changes-history" aria-label="Commits" :hidden="!commitsShown">
      <CommitHistory :commits="commitRows" :graph="showGraph" :selected="selectedCommit?.hash" :compared="compared" :detail="selectedCommit" :message="commitMessage"
        @choose="chooseCommit" @keydown="onListKey($event, 'commits')">
        <button data-more :hidden="moreHidden" :disabled="moreDisabled" @click="loadMore">Load older commits</button>
      </CommitHistory>
    </section>
    <div data-history-divider class="changes-divider changes-history-divider" role="separator" aria-label="History height" aria-orientation="horizontal" aria-controls="changes-commit-list" tabindex="0" :hidden="!commitsShown"></div>
    <div id="changes-file-list" class="changes-sidebar">
      <section aria-label="Changed files">
        <div class="changes-file-list-heading">
          <h3 data-files-heading>{{ heading }}</h3>
          <button ref="fileOptions" data-file-options type="button" popovertarget="changes-file-options" aria-label="File list options" title="File list options" :hidden="!files.length && !canShowIgnored">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
              <circle cx="8" cy="8" r="6"/><path d="M5 6h6M6 8h4m-3 2h2"/>
            </svg>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d="m2 4 3 3 3-3"/></svg>
          </button>
          <div id="changes-file-options" ref="optionsMenu" class="changes-menu" popover aria-label="File list options" @toggle="onOptionsToggle" @keydown="onOptionsKey">
            <button data-all-files type="button" :hidden="!hasBookmarks" :aria-pressed="String(!bookmarksOnly)" @click="chooseFileScope(false)">All files</button>
            <button data-bookmark-filter type="button" :hidden="!hasBookmarks" :aria-pressed="String(bookmarksOnly)" @click="chooseFileScope(true)">Only bookmarked files</button>
            <hr data-bookmark-divider :hidden="!hasBookmarks">
            <button data-flat-files type="button" :aria-pressed="String(flatList)" @click="toggleFlat">Flat list</button>
            <button v-if="canShowIgnored" type="button" :disabled="refreshDisabled" :aria-pressed="String(showIgnored)" @click="toggleIgnored">Show ignored files</button>
            <button data-fold-folders type="button" :disabled="foldDisabled" @click="foldAll">{{ allFolded ? "Expand all folders" : "Collapse all folders" }}</button>
          </div>
        </div>
        <input ref="filterInput" data-file-filter type="search" aria-label="Filter files" placeholder="Filter path" :hidden="!files.length"
          :value="filter" @input="filter = $event.target.value; showFiles()">
        <div ref="filesList" data-files class="changes-list" @keydown="onListKey($event, 'files')">
          <div v-for="row in treeRows" :key="row.directory ? `dir:${row.directory}` : row.file.path" class="changes-tree-row" :style="{ '--tree-depth': row.depth }"
            @contextmenu="!row.directory && onContextMenu($event, row.file)">
            <button v-if="row.directory" class="changes-directory" :data-directory="row.directory" :title="row.directory"
              :aria-expanded="String(!row.collapsed)" :disabled="Boolean(filter.trim())" @click="toggleDirectory(row.directory)">
              <span class="changes-disclosure" aria-hidden="true">{{ row.collapsed ? "›" : "⌄" }}</span><span class="changes-folder-icon" aria-hidden="true"></span><span>{{ row.name }}</span>
            </button>
            <template v-else>
              <button class="changes-row-bookmark" :aria-label="`Bookmark ${row.file.path}`" :title="`Bookmark ${basename(row.file.path)}`"
                :aria-pressed="String(marked(row.file.path))" @click="toggleBookmark(row.file.path)"></button>
              <button class="changes-file" :title="row.file.path" :aria-current="String(row.file === selectedFile)" :data-kind="row.file.status || ''"
                @click="selectFile(row.file)" @keydown="onFileKey($event, row.file)">
                <span v-if="ignoredPaths.has(row.file.path)" class="changes-file-mark" aria-label="ignored">!</span>
                <span v-else class="changes-file-mark" :data-kind="row.file.status || ''" :aria-label="row.file.status || 'changed'">{{ statusMark[row.file.status] || "•" }}</span>
                <span class="changes-file-name">{{ flatList ? row.file.path : basename(row.file.path) }}</span>
                <span class="changes-counts"><span v-if="row.file.additions" class="changes-added">+{{ row.file.additions }}</span><span v-if="row.file.deletions" class="changes-removed">−{{ row.file.deletions }}</span></span>
                <small v-if="row.file.previousPath">was {{ row.file.previousPath }}</small>
              </button>
            </template>
          </div>
          <p v-if="emptyMessage" class="changes-empty">{{ emptyMessage }}</p>
        </div>
      </section>
    </div>
    <div data-files-divider class="changes-divider changes-files-divider" role="separator" aria-label="File list width" aria-orientation="vertical" aria-controls="changes-file-list" tabindex="0"></div>
    <section class="changes-review" aria-label="Selected diff">
      <div class="changes-review-heading">
        <output data-hunk-count>{{ hunkCount }}</output>
        <div class="changes-controls">
          <button data-prev-hunk aria-label="Previous change" v-bind="keys['prev-hunk']" :disabled="stepDisabled[0]" @click="stepChange(-1)">↑</button>
          <button data-next-hunk aria-label="Next change" v-bind="keys['next-hunk']" :disabled="stepDisabled[1]" @click="stepChange(1)">↓</button>
          <button data-preview-markdown :hidden="!previewable" @click="previewFile(selectedFile)">Preview Markdown</button>
          <button data-bookmark-current aria-label="Bookmark file" v-bind="keys['bookmark-current']" :aria-pressed="String(bookmarkedCurrent)" :disabled="noFile" @click="toggleBookmark(selectedFile.path)"></button>
          <button data-find-open aria-label="Find" v-bind="keys['find-open']" :disabled="!searchable" @click="openFind"></button>
          <label><input data-wrap-lines type="checkbox" :checked="wrap" :disabled="noFile" @change="onWrap"> Wrap lines</label>
          <label><input data-whitespace type="checkbox" :checked="hideWhitespace" :disabled="noFile" @change="onWhitespace"> Ignore whitespace</label>
          <select data-layout aria-label="Diff layout" v-bind="keys.layout" :value="layout" :disabled="noFile" @change="setLayout($event.target.value)"><option value="split">Side by side</option><option value="unified">Unified</option></select>
        </div>
      </div>
      <div class="changes-find changes-controls" data-find :hidden="!findOpen">
        <input ref="findInput" type="search" aria-label="Find in diff" placeholder="Find in diff…" :value="findQuery" @input="onFindInput">
        <output data-find-count aria-live="polite">{{ findCount }}</output>
        <button data-find-prev aria-label="Previous match" v-bind="keys['find-prev']" :disabled="findStepsDisabled" @click="findInPatch(-1)">↑</button>
        <button data-find-next aria-label="Next match" v-bind="keys['find-next']" :disabled="findStepsDisabled" @click="findInPatch(1)">↓</button>
        <button data-find-close aria-label="Close find" @click="closeFind">Done</button>
      </div>
      <div class="changes-diff-area">
        <div ref="pinned" data-pinned-file class="changes-pinned-file" hidden></div>
        <div ref="diff" data-diff class="changes-diff" role="region" aria-label="File diff" tabindex="0"></div>
        <div ref="scrollbars" data-split-scrollbars class="changes-split-scrollbars" hidden>
          <div data-scroll-side="LEFT" role="region" aria-label="Scroll left diff pane horizontally" tabindex="0"><div></div></div>
          <div data-scroll-side="RIGHT" role="region" aria-label="Scroll right diff pane horizontally" tabindex="0"><div></div></div>
        </div>
      </div>
    </section>
  </div>
  <div ref="fileMenu" data-file-menu class="changes-menu" popover aria-label="File actions">
    <button data-copy-file-path type="button" autofocus @click="copyPath">Copy path</button>
    <button data-open-file type="button" :hidden="!menuFile || menuFile.status === 'removed' || worktreeRoot() === null" @click="openWorkingFile">Open file</button>
    <button data-menu-preview-markdown type="button" :hidden="!menuFile || !isMarkdownPath(menuFile.path)" @click="previewFromMenu">Preview Markdown</button>
  </div>
  <MarkdownPreview v-if="preview" :key="preview.file.path" :file="preview.file" v-bind="preview.options" @close="preview = null" />
</dialog>
</template>
