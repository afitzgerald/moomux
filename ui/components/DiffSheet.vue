<!-- The Changes sheet (#diff-sheet). On a phone it reads sources (working tree, unpushed, history) and shows a
  file list plus one continuous file page; on a desktop's Manage sheet it shows a plain patch. Hunkwork renders the
  patch rows as markup inside DiffPatch; Vue owns everything around them. forms.js and app.js reach it through
  store.forms.diffSheet. The desktop Changes window is DesktopChanges.vue. -->
<script setup>
import { computed, nextTick, onMounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { createDiffSearch } from "@afitzgerald/hunkwork-web";
import { store } from "../store.js";
import { desktop } from "../platform.js";
import { safeCurrentPath } from "../changed-files.js";
import { readDiffPreferences, writeDiffPreference } from "../desktop-diff-preferences.js";
import { loadBookmarks } from "../diff-bookmarks.js";
import { diffModel } from "../diff-model.js";
import { installDiffPinch } from "../diff-pinch.js";
import { normalizeHost } from "../host.js";
import { readBaseText, readWorktreeText } from "../markdown.js";
import { imageReader } from "../diff-image.js";
import { relativeAge } from "../mac-inspector.js";
import { confirmRange, hasChangesContent, olderChangesRequest, rangeUnsupportedMessage, remoteChangeReader, unknownChanges, unknownChangesRequest, workingRequest } from "../remote-changes.js";
import { unpushedPatch, unpushedSummary } from "../unpushed-changes.js";
import ChangesNotes from "./ChangesNotes.vue";
import DiffFile from "./DiffFile.vue";
import MarkdownPreview from "./MarkdownPreview.vue";

const f = store.forms;
const validHash = value => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value || "");
const isCommitList = source => source === "history" || source === "unpushed";
const sourceTitles = { unpushed: "Unpushed", history: "History", comparison: "Compare branch" };
const sourceLabels = { working: "Working tree", unpushed: "Unpushed", history: "History" };
const kinds = Object.keys(sourceLabels);
const errorMessage = error => error?.message ?? String(error);
const basename = path => path.split("/").at(-1);

function commitAge(timestamp) {
  // The core sends Git's %at as a decimal string in Unix seconds.
  if (typeof timestamp !== "string" || !/^-?\d+$/.test(timestamp)) return "";
  const time = +new Date(Number(timestamp) * 1000);
  return Number.isFinite(time) ? relativeAge(time, "short") : "";
}

const dialog = ref(null);
const back = ref(null);
const more = ref(null);
const menu = ref(null);
const findInput = ref(null);
const findOpenButton = ref(null);
const commitsEl = ref(null);
const allButton = ref(null);
const subjectEl = ref(null);

// ---- What the sheet shows
const phone = ref(false);          // false: the Manage sheet's plain patch
const route = ref(null);           // null without file navigation, "" before the list is ready, then "list" or "page"
const target = shallowRef(null);   // the session
const source = ref();              // "working" | "unpushed" | "history" | "comparison"
const commit = shallowRef();       // the commit open, with its files
const generation = shallowRef();   // the connection the sheet was opened on
const legacyConnection = shallowRef();
const statusText = ref("");
const statusError = ref(false);
const basis = ref("");
const commitRows = shallowRef([]);
const comparing = ref(false);      // History: tap two commits to see what changed between them
const rangeUnsupported = ref(false); // The connected core rejected a two-commit request; hide Compare commits
const picked = shallowRef(null);   // the first commit tapped while comparing
const commitMessage = ref("");
const olderHidden = ref(true);
const refreshDisabled = ref(false);
const olderDisabled = ref(false);
const sourceData = shallowReactive(new Map());
const showIgnored = ref(false);
const summaryText = ref("");
const rawText = ref("");
const rawVisible = ref(false);
const shown = shallowRef(null);    // the diff model on show
const shownSeq = ref(0);           // a new model means new files: their components must not be reused
const view = shallowRef({});       // how to open and read the shown files
const preview = shallowRef(null);
const wrap = ref(false);
const hideWhitespace = ref(false);
const hasCode = ref(false);
const bookmarks = shallowRef();
const marksVersion = ref(0);
const bookmarksOnly = ref(false);
const selected = ref(null);        // the path the page shows
const mountedPaths = shallowReactive(new Set());   // files whose patch rows are on the page
const collapsedPaths = shallowReactive(new Set());
const findOpen = ref(false);
const findQuery = ref("");
const findStatus = ref("");
const canStep = ref(false);
const findAvailable = ref(false);
let request = 0, opened = 0, pending = false, finishingSources = false, preferred, listPosition, restoreFocus, legacyComparison;
let listTop = 0, origin, landingTop, activity = 0, anchorPath, findInvoker = "open", hadMatch = false, paintedQuery;
let inlineToken = 0, reader;
const search = createDiffSearch();

const connection = () => f.phoneGit.connection();
const readChanges = (...args) => (reader ??= remoteChangeReader(f.call, connection))(...args);
const legacy = computed(() => legacyConnection.value === generation.value && generation.value !== undefined);
const modern = computed(() => phone.value && !legacy.value);
const reading = computed(() => route.value === "page");
const listing = computed(() => shown.value?.listing ?? []);
const entries = computed(() => listing.value.flatMap(group => group.entries));
const entryIndex = computed(() => new Map(entries.value.map((entry, i) => [entry, i])));
const selectedEntry = computed(() => entries.value.find(entry => entry.file.path === selected.value));
const filesVisible = computed(() => Boolean(shown.value && !shown.value.listing && shown.value.groups.length));
const marked = path => (marksVersion.value, bookmarks.value?.has(path) ?? false);
const hasBookmarks = computed(() => entries.value.some(entry => marked(entry.file.path)));
const inCommitList = computed(() => !reading.value && !commit.value && isCommitList(source.value));
const showSources = computed(() => !reading.value && !commit.value && !legacy.value);
const compareHidden = computed(() => !showSources.value || source.value === "comparison");
const title = computed(() => {
  if (!phone.value) return "Changes";
  if (reading.value && selected.value) return basename(selected.value);
  if (commit.value?.all) return "Changes";
  if (commit.value) return commit.value.range ? "Compare" : "Commit";
  if (source.value === "comparison" && legacy.value) return target.value.name;
  return source.value === "comparison" ? sourceTitles.comparison : "Changes";
});
const backText = computed(() => {
  if (commit.value && !reading.value) return [`‹ ${sourceTitles[source.value]}`, "Back to commits"];
  return route.value === "list" ? ["‹ Back", "Back from changes"] : ["‹ Changes", "Back to changed files"];
});
const basisText = computed(() => !comparing.value ? basis.value : picked.value ? "Choose the second commit." : "Choose two commits to compare.");
const commitLine = computed(() => commit.value?.all ? commit.value.summary :
  commit.value?.range ? commit.value.range.map(info => info.hash.slice(0, 12)).join(" to ") :
  commit.value ? [commit.value.hash.slice(0, 12), commit.value.author, commitAge(commit.value.timestamp)].filter(Boolean).join(" · ") : "");
const whitespaceHidden = computed(() => phone.value ? !reading.value : !hasCode.value);
const statusHidden = computed(() => !statusText.value || (reading.value && !statusError.value));
const reviewTop = () => reading.value || modern.value
  ? dialog.value.querySelector("#diff-heading").getBoundingClientRect().bottom
  : dialog.value.getBoundingClientRect().top;
const rowFor = path => dialog.value.querySelector(`[data-review-path="${CSS.escape(path)}"]`);
const fileLocation = file => file.previousPath ? `${file.status === "copied" ? "Copied" : "Renamed"} from ${file.previousPath}`
  : file.path.split("/").slice(0, -1).join("/");

const regionPath = region => region.closest("[data-review-path]").dataset.reviewPath;
const searchFiles = () => phone.value ? entries.value.flatMap(entry => entry.searchFile ? [entry.searchFile] : []) :
  (shown.value?.groups ?? []).flatMap(group => group.entries).filter(entry => entry.structured && !entry.rawFile).map(entry => entry.file);

watch(route, value => { if (value !== "page" && menu.value?.matches(":popover-open")) menu.value.hidePopover(); });
watch(hasBookmarks, has => { if (!has) bookmarksOnly.value = false; });

// ---- Status and sources
function setStatus(text, { error = false } = {}) {
  statusText.value = text;
  statusError.value = error;
}

function invalidate() {
  request++;
  pending = finishingSources = false;
  refreshDisabled.value = olderDisabled.value = connection() === null;
}

function dismiss() {
  invalidate();
  dialog.value.close();
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
  restoreFocus?.();
  restoreFocus = undefined;
}

function onClose() {
  if (dialog.value.open) return;
  if (phone.value) {
    invalidate();
    f.phoneGit.changesClosed?.();
  }
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
}

function resetFiles() {
  shown.value = null;
  summaryText.value = "";
  rawText.value = "";
  rawVisible.value = false;
}

async function run(operation, receive) {
  const token = ++request, link = connection();
  const current = () => dialog.value.open && request === token && connection() === link;
  pending = true;
  finishingSources = false;
  refreshDisabled.value = olderDisabled.value = true;
  try {
    if (link === null) throw Error("The computer is disconnected.");
    const result = await operation(current);
    if (current()) await receive(result);
  } catch (error) {
    if (current()) setStatus(errorMessage(error), { error: true });
  } finally {
    if (current()) {
      pending = finishingSources = false;
      refreshDisabled.value = olderDisabled.value = link === null;
    }
  }
}

// ---- The reader: the list of files and the page that scrolls through them
function setRoute(next) {
  if (route.value !== next) activity++;
  route.value = next;
}

function select(entry) {
  if (selected.value !== entry.file.path) activity++;
  selected.value = entry.file.path;
}

async function mount(entry) {
  if (mountedPaths.has(entry.file.path)) return;
  mountedPaths.add(entry.file.path);
  await nextTick();
}

async function mountViewport() {
  const top = reviewTop();
  const bottom = dialog.value.getBoundingClientRect().bottom;
  // Read each position after mounting the previous patch: its height
  // determines whether the next patch is still visible.
  for (const entry of entries.value) {
    if (mountedPaths.has(entry.file.path)) continue;
    const rect = rowFor(entry.file.path).getBoundingClientRect();
    if (rect.top >= bottom) break;
    if (rect.bottom > top) await mount(entry);
  }
}

function position(entry, offset = reviewTop()) {
  dialog.value.scrollTop += rowFor(entry.file.path).getBoundingClientRect().top - offset;
  landingTop = dialog.value.scrollTop;
}

async function jump(entry, focus = true, offset) {
  if (route.value === "list") {
    listTop = dialog.value.scrollTop;
    origin = entry.file.path;
  }
  setRoute("page");
  mountedPaths.add(entry.file.path);
  select(entry);
  await nextTick();
  if (focus) back.value.focus({ preventScroll: true });
  position(entry, offset);
  await mountViewport();
}

async function showList() {
  setRoute("list");
  await nextTick();
  dialog.value.scrollTop = listTop;
  const row = dialog.value.querySelector(`[data-list-path="${CSS.escape(origin ?? entries.value[0]?.file.path ?? "")}"]`) ??
    dialog.value.querySelector("[data-list-path]");
  row?.querySelector("[data-open-diff]").focus({ preventScroll: true });
}

function firstVisible() {
  const top = reviewTop();
  return entries.value.find(entry => rowFor(entry.file.path).getBoundingClientRect().bottom > top + 1);
}

function onScroll() {
  if (route.value !== "page") return;
  mountViewport();
  if (dialog.value.scrollTop === landingTop) return;
  const entry = firstVisible();
  if (entry && entry.file.path !== selected.value) select(entry);
}

function goBack() {
  if (route.value === "page") {
    if (!finishingSources) {
      if (pending) setStatus("");
      invalidate();
    }
    showList();
  } else leave();
}

function onCancel(event) {
  if (!phone.value) return;
  event.preventDefault();
  goBack();
}

function guard(file) {
  const token = activity;
  const sameFile = () => dialog.value.open && route.value === "page" && activity === token &&
    entries.value.some(entry => entry.file === file);
  const requestToken = request, openedOn = connection();
  return () => sameFile() && requestToken === request && openedOn === connection();
}

function anchor() {
  const row = reading.value ? (() => { const entry = firstVisible(); return entry && rowFor(entry.file.path); })() :
    [...dialog.value.querySelectorAll("[data-list-path]")].find(row => row.getBoundingClientRect().bottom > reviewTop());
  if (row) return { path: row.dataset.listPath ?? row.dataset.reviewPath, offset: row.getBoundingClientRect().top };
}

// Show a model (or none) and put the reader on the list, or keep it on the page.
async function update(result, { view: next, anchor: place } = {}) {
  const wasReading = reading.value;
  shown.value = result ?? null;
  shownSeq.value++;
  mountedPaths.clear();
  collapsedPaths.clear();
  if (!entries.value.length) {
    setRoute(next ?? (result?.listing ? "list" : ""));
    return;
  }
  if (wasReading) {
    const entry = entries.value.find(e => e.file.path === (place?.path ?? selected.value)) ?? entries.value[0];
    await jump(entry, false, entry.file.path === place?.path ? place.offset : undefined);
  } else setRoute("list");
}

function toggleMark(path) {
  bookmarks.value.toggle(path);
  marksVersion.value++;
}

function collapse(entry) {
  const path = entry.file.path;
  if (!collapsedPaths.delete(path)) collapsedPaths.add(path);
}

async function step(entry, delta) {
  await jump(entries.value[entryIndex.value.get(entry) + delta]);
}

function finishMenuAction() {
  menu.value.hidePopover();
  more.value.focus({ preventScroll: true });
}

function openPreview(entry) {
  const { file } = entry, { changes, result } = view.value;
  preview.value = { file, options: changes?.markdown(file) ?? {
    base: result.commit, readBefore: view.value.readBase, readAfter: view.value.readText, current: view.value.guard?.(file) } };
}

// ---- Find: Hunkwork searches the patch text and paints the rows; this holds the bar's state.
async function paint(scroll = false) {
  const summary = search.summary();
  findStatus.value = summary === "No results" ? "No matches" : summary;
  canStep.value = Boolean(summary) && summary !== "No results";
  if (search.query || paintedQuery) {
    for (const region of dialog.value.querySelectorAll(".diff-lines")) search.paint(region, regionPath(region));
    paintedQuery = search.query;
  }
  const active = dialog.value.querySelector(".current-match");
  hadMatch = Boolean(active);
  if (!active) return;
  anchorPath = regionPath(active);
  if (!scroll) return;
  if (active.closest("[data-diff-file-body][hidden]")) {
    collapsedPaths.delete(anchorPath);
    await nextTick();
  }
  active.scrollIntoView({ block: "center", inline: "nearest" });
}

function updateSearch() {
  search.setQuery(findQuery.value);
  search.update(searchFiles(), hideWhitespace.value);
}

async function findStep(delta) {
  const match = search.step(anchorPath, delta);
  if (match) {
    const entry = entries.value.find(e => e.file.path === match.path);
    if (phone.value && entry && (!mountedPaths.has(match.path) || match.path !== selected.value)) await jump(entry, false);
  }
  await paint(true);
  findInput.value.focus({ preventScroll: true });
}

async function showFind(invoker) {
  findInvoker = invoker;
  findOpen.value = true;
  await nextTick();
  findInput.value.focus({ preventScroll: true });
}

function findFromMenu() {
  menu.value.hidePopover();
  showFind("more");
}

async function closeFind() {
  findQuery.value = "";
  updateSearch();
  paint();
  findOpen.value = false;
  await nextTick();
  (findInvoker === "more" && !more.value.hidden ? more.value : findOpenButton.value).focus({ preventScroll: true });
}

function onFindInput(event) {
  findQuery.value = event.target.value;
  updateSearch();
  paint();
  const top = reviewTop();
  const file = [...dialog.value.querySelectorAll("[data-review-path]")].find(row => row.getBoundingClientRect().bottom > top);
  anchorPath = file?.dataset.reviewPath;
  if (file?.querySelector(".diff-match")) findStep(1);
}

function onFindKey(event) {
  if (event.isComposing) return;
  if (event.key === "Enter") { event.preventDefault(); findStep(event.shiftKey ? -1 : 1); }
  else if (event.key === "Escape") { event.preventDefault(); closeFind(); }
}

// Run after the rows change: whether there is code to search or filter, and the search over it.
async function refreshFilters(mountedRow) {
  await nextTick();
  if (!dialog.value) return;
  hasCode.value = Boolean(dialog.value.querySelector(".diff-lines .diff-code"));
  if (mountedRow) {
    const region = mountedRow.querySelector(".diff-lines");
    if (region && search.query) search.paint(region, regionPath(region));
    return;
  }
  const available = searchFiles().some(file => file.patch);
  findAvailable.value = available;
  if (!available) { findOpen.value = false; findQuery.value = ""; }
  const restoreMatch = hadMatch;
  updateSearch();
  if (restoreMatch && / matches?$/.test(search.summary())) search.step(anchorPath, 1);
  paint();
}

function onWrap(event) {
  wrap.value = event.target.checked;
  writeDiffPreference("wrap", wrap.value);
}

function onWhitespace(event) {
  hideWhitespace.value = event.target.checked;
  localStorage.setItem("hidesWhitespaceChanges", String(hideWhitespace.value));
  refreshFilters();
}

// ---- Phone: sources and commits
function comparisonOptions(session, result, opening, guarded) {
  const { base_commit: base, revision = null } = result;
  const id = session.id;
  const worktree = session.worktree_path;
  const root = worktree?.startsWith("/") ? worktree.replace(/\/+$/, "") : null;
  const readWorking = root === null ? null : path => readWorktreeText(f.call, id, `${root}/${path}`);
  const readPinned = (path, hash) => readBaseText(f.call, id, path, hash);
  const pinnedReads = new WeakMap();
  const readContext = validHash(base) && (!revision || validHash(revision)) ? async file => {
    const path = file.currentPath, old_path = file.previousPath || file.path;
    if (opening !== generation.value || !safeCurrentPath(path) || !safeCurrentPath(old_path)) throw Error("Context unavailable.");
    const cached = pinnedReads.get(file);
    if (cached) return cached;
    const read = readChanges(id, { kind: "context", base, revision, path, old_path });
    if (revision) pinnedReads.set(file, read);
    try { return await read; }
    catch (error) { pinnedReads.delete(file); throw error; }
  } : null;
  return {
    historical: Boolean(revision),
    readContext,
    markdown(file) {
      // Context needs two existing blobs. For an add or delete, read just
      // the existing side at its pinned object, or the working file on Working tree.
      const both = readContext && !file.addedFile && file.currentPath;
      let sides;
      const readSides = () => sides ??= readContext(file);
      return {
        base, revision,
        readBefore: both ? async () => (await readSides()).before : readPinned,
        readAfter: both ? async () => (await readSides()).after :
          revision ? path => readPinned(path, revision) : readWorking,
        current: guarded(file),
      };
    },
    empty: commit.value?.all ? "No net changes in these commits." :
      commit.value?.range ? "No changed files between these commits." :
      revision ? "No changed files in this commit." : "No working-tree edits.",
  };
}

async function showPatch(result) {
  if (typeof result?.ok !== "boolean") throw Error("The computer returned an invalid patch.");
  if (commit.value?.all && result.ok) {
    commit.value = { ...commit.value, hash: result.revision, summary: unpushedSummary(result) };
  } else if (commit.value?.range && result.ok) {
    const range = confirmRange(result, commit.value.range.map(info => info.hash));
    commit.value = { ...commit.value, hash: result.revision, range: range.map(hash => ({ hash })) };
  } else if (commit.value && result.ok && result.revision !== commit.value.hash)
    throw Error("The computer did not confirm the requested commit.");
  const place = anchor();
  const oldScroll = dialog.value.scrollTop;
  resetFiles();
  if (commit.value) commitMessage.value = result.message || "";
  const { id, worktree_path: worktree } = target.value;
  const root = worktree?.startsWith("/") ? worktree.replace(/\/+$/, "") : null;
  const openedOn = connection();
  const openWorkingFile = root === null ? null : path => {
    if (openedOn !== connection()) return;
    f.openFile(id, `${root}/${path}`, path, "Back to diff", undefined, () => dialog.value.open && openedOn === connection());
  };
  const guarded = file => {
    const sameFile = guard(file), token = request;
    return () => sameFile() && token === request && openedOn === connection();
  };
  const changes = source.value === "comparison" ? null : comparisonOptions(target.value, result, openedOn, guarded);
  summaryText.value = result.ok ? "" : "No Git worktree";
  rawText.value = result.patch || "";
  let model;
  if (result.ok) {
    model = diffModel(result, { phoneList: true, changes });
    if (model.summary !== undefined) summaryText.value = model.summary;
    rawText.value = model.raw;
    view.value = { result, openWorkingFile, changes, guard: guarded,
      readText: root === null ? null : path => readWorktreeText(f.call, id, `${root}/${path}`),
      readBase: (path, hash) => readBaseText(f.call, id, path, hash),
      readImage: imageReader(f.call, id, { base: validHash(result.base_commit) ? result.base_commit : null,
        revision: validHash(result.revision) ? result.revision : null, root }) };
    rawVisible.value = !model.rawHidden && !model.empty;
  }
  if (model?.empty) setStatus(model.empty);
  await update(model, { view: legacy.value ? undefined : "list", anchor: place });
  refreshFilters();
  if (route.value === "list" && place) {
    const row = dialog.value.querySelector(`[data-list-path="${CSS.escape(place.path)}"]`);
    if (row) dialog.value.scrollTop += row.getBoundingClientRect().top - place.offset;
    else dialog.value.scrollTop = oldScroll;
  }
}

function setCommitRows(data) {
  if (!Array.isArray(data?.commits)) throw Error("The computer returned an invalid commit list.");
  commitRows.value = [...data.commits];
  if (picked.value && !data.commits.some(row => row.hash === picked.value.hash)) picked.value = null;
  basis.value = data.basis;
  olderHidden.value = !data.more;
}

function showCommits(data) {
  setCommitRows(data);
  update(null, { view: "list" });
}

function chooseSource(next) {
  if (source.value !== next) stopComparing();
  const changed = source.value !== next || commit.value;
  source.value = next;
  if (next && next !== "comparison") {
    preferred = next;
    legacyComparison = false;
  }
  commit.value = undefined;
  setStatus("");
  if (changed) {
    resetFiles();
    update(null, { view: "list" });
    dialog.value.scrollTop = 0;
    refreshFilters();
  }
  if (isCommitList(next)) showCommits(sourceData.get(next));
  else if (next === "working") return showPatch(sourceData.get(next));
}

function loadComparison() {
  chooseSource("comparison");
  setStatus("Loading…");
  run(() => f.call("Diff", { id: target.value.id }), data => {
    setStatus("");
    return showPatch(data);
  });
}

// Put the read results in sourceData; return the sources that failed, worded for the status line.
function fillSources(results) {
  sourceData.clear();
  const failures = [];
  for (const [index, kind] of kinds.entries()) {
    const result = results[index];
    if (result.status === "rejected") failures.push(`${sourceLabels[kind]}: ${errorMessage(result.reason)}`);
    else if (hasChangesContent(kind, result.value)) sourceData.set(kind, result.value);
  }
  return failures;
}

function toggleIgnored() {
  // A refresh cancelled by switching sources may still repopulate the cache.
  opened++;
  const next = !showIgnored.value;
  run(() => readChanges(target.value.id, workingRequest(next)), result => {
    showIgnored.value = next;
    sourceData.set("working", result);
    return chooseSource("working");
  });
}

function loadSources(wanted) {
  if (legacy.value) {
    legacyComparison = true;
    loadComparison();
    return;
  }
  setStatus("Loading…");
  const id = target.value.id;
  // Check the preferred source first so it doubles as the protocol probe.
  const read = kind => readChanges(id, isCommitList(kind) ? { kind, offset: 0 } : workingRequest(showIgnored.value));
  const opening = ++opened;
  run(async current => {
    const first = read(wanted).then(async data => {
      if (current() && hasChangesContent(wanted, data)) {
        sourceData.set(wanted, data);
        await chooseSource(wanted);
        finishingSources = true;
      }
      return data;
    });
    const results = await Promise.allSettled(kinds.map(kind => kind === wanted ? first : read(kind)));
    // Compare branch chosen meanwhile cancels the request but not the reads: keep their data for the source buttons.
    if (opening === opened && dialog.value.open && connection() === generation.value && !current()) fillSources(results);
    return results;
  }, async results => {
    if (results.every(result => result.status === "rejected" && unknownChanges(result.reason))) {
      sourceData.clear();
      legacyConnection.value = generation.value;
      legacyComparison = true;
      loadComparison();
      return;
    }
    const failures = fillSources(results);
    if (!finishingSources) await chooseSource(sourceData.keys().next().value);
    if (failures.length) setStatus(failures.join(" · "), { error: !finishingSources });
    else if (!sourceData.size) {
      const working = results[kinds.indexOf("working")].value;
      setStatus(working?.ok === false ? "No Git worktree" : "No working-tree edits or commits.");
    }
  });
}

function stopComparing() {
  comparing.value = false;
  picked.value = null;
}

// The two hashes go unordered: the core decides which is older.
function tapCommit(info) {
  if (!comparing.value) return chooseCommit(info);
  if (!picked.value) picked.value = info;
  else if (picked.value.hash === info.hash) picked.value = null;
  else {
    const range = [picked.value, info];
    picked.value = null;
    chooseCommit({ hash: info.hash, subject: "Changes between two commits", range });
  }
}

function chooseCommit(info) {
  commit.value = info;
  listPosition = { scroll: dialog.value.scrollTop, hash: info.hash, all: info.all };
  commitMessage.value = "";
  resetFiles();
  update(null, { view: "list" });
  dialog.value.scrollTop = 0;
  nextTick(() => subjectEl.value.focus({ preventScroll: true }));
  refreshFilters();
  loadCommit();
}

function loadCommit(refreshAll = false) {
  if (commit.value.all) {
    setStatus("Loading unpushed changes…");
    const id = target.value.id;
    return run(async current => {
      const page = refreshAll ? await readChanges(id, { kind: "unpushed", offset: 0 }) : sourceData.get("unpushed");
      if (!current()) return;
      if (!page?.commits?.length) return null;
      const result = await unpushedPatch(page, { id, readChanges, call: f.call, current });
      return { page, result };
    }, data => {
      if (!data) return loadSources("unpushed");
      sourceData.set("unpushed", data.page);
      setCommitRows(data.page);
      setStatus("");
      return showPatch(data.result);
    });
  }
  setStatus("Loading commit…");
  const range = commit.value.range;
  run(() => readChanges(target.value.id, range ? { kind: "range", from: range[0].hash, to: range[1].hash } :
    { kind: "commit", hash: commit.value.hash }).catch(error => {
    if (range && unknownChangesRequest(error)) {
      rangeUnsupported.value = true;
      comparing.value = false;
      throw Error(rangeUnsupportedMessage);
    }
    throw error;
  }), data => {
    setStatus("");
    return showPatch(data);
  });
}

async function leave() {
  if (!commit.value && comparing.value) return stopComparing();
  if (!commit.value) return dismiss();
  invalidate();
  commit.value = undefined;
  resetFiles();
  setStatus("");
  update(null, { view: "list" });
  refreshFilters();
  await nextTick();
  if (listPosition) {
    dialog.value.scrollTop = listPosition.scroll;
    const button = listPosition.all ? allButton.value : commitsEl.value.querySelector(`[data-hash="${CSS.escape(listPosition.hash)}"]`);
    button?.focus({ preventScroll: true });
  }
}

function loadOlder() {
  const data = sourceData.get(source.value);
  if (pending || !data?.more) return;
  if (!validHash(data.head)) {
    setStatus("Refresh Changes before loading older commits.", { error: true });
    return;
  }
  const offset = data.commits.length;
  setStatus("Loading older commits…");
  run(() => readChanges(target.value.id, olderChangesRequest(source.value, data)), async page => {
    if (page?.head !== data.head || !Array.isArray(page.commits) || (page.more && !page.commits.length))
      throw Error("The computer returned an invalid commit page.");
    data.commits.push(...page.commits);
    data.more = page.more;
    commitRows.value = [...data.commits];
    setStatus("");
    olderHidden.value = !data.more;
    await nextTick();
    if (olderHidden.value && page.commits.length) commitsEl.value.children[offset].focus();
  });
}

function pickSource(kind) {
  if (source.value !== kind && sourceData.has(kind)) {
    invalidate();
    chooseSource(kind);
  }
}

function compare() {
  menu.value.hidePopover();
  if (source.value !== "comparison") {
    // A source still loading must not swallow the choice or replace the comparison later.
    invalidate();
    legacyComparison = false;
    loadComparison();
    back.value.focus({ preventScroll: true });
  } else more.value.focus({ preventScroll: true });
}

function refresh() {
  if (!phone.value) return inlineReload();
  if (commit.value) loadCommit(true);
  else if (source.value === "comparison" && !legacyComparison) loadComparison();
  else loadSources(preferred);
}

function backOne() {
  if (!dialog.value?.open) return false;
  const nested = document.querySelector("#file-sheet[open], .markdown-revisions[open], .review-notes[open]");
  if (nested) nested.close();
  else if (menu.value.matches(":popover-open")) {
    menu.value.hidePopover();
    more.value.focus({ preventScroll: true });
  } else goBack();
  return true;
}

function open(session, snapshot, focus) {
  if (document.querySelector("dialog[open]")) return;
  phone.value = true;
  showIgnored.value = false;
  target.value = session;
  bookmarks.value = loadBookmarks(normalizeHost(f.host) || f.host, session.worktree_path);
  bookmarksOnly.value = false;
  wrap.value = readDiffPreferences().wrap;
  hideWhitespace.value = localStorage.getItem("hidesWhitespaceChanges") === "true";
  source.value = commit.value = listPosition = undefined;
  rangeUnsupported.value = false;
  stopComparing();
  legacyComparison = false;
  generation.value = connection();
  opened++;
  sourceData.clear();
  resetFiles();
  selected.value = null;
  findOpen.value = false;
  findQuery.value = "";
  commitRows.value = [];
  basis.value = "";
  commitMessage.value = "";
  restoreFocus = focus;
  update(null, { view: "list" });
  f.show(dialog.value);
  f.phoneGit.changesOpened?.();
  // Watch omits false flags. A successful Git check makes omitted dirty mean clean.
  preferred = snapshot?.git_ok === true && !snapshot.dirty && snapshot.unpushed === true ? "unpushed" : "working";
  loadSources(preferred);
  dialog.value.scrollTop = 0;
  nextTick(() => {
    refreshFilters();
    back.value.focus({ preventScroll: true });
  });
}

function connectionChanged() {
  if (!dialog.value?.open || generation.value === connection()) return;
  generation.value = connection();
  invalidate();
  sourceData.clear();
  olderHidden.value = true;
  document.querySelector("#file-sheet[open], .markdown-revisions[open]")?.close();
  setStatus(generation.value === null ? "The computer is disconnected." :
    "Connection restored. Refresh Changes to read again.", { error: true });
}

// ---- Manage sheet (desktop, no phone navigation): one Diff reply as a plain patch
function showInline(session, result) {
  const { id, worktree_path: worktree } = session;
  const root = worktree?.startsWith("/") ? worktree.replace(/\/+$/, "") : null;
  summaryText.value = !result.ok ? "No Git worktree" : `Against ${result.base || "HEAD"}${result.truncated ? " · truncated" : ""}`;
  rawText.value = result.patch || "No changes";
  rawVisible.value = true;
  shown.value = null;
  if (!desktop) return;
  if (!result.ok) { rawVisible.value = false; return; }
  const model = diffModel(result);
  summaryText.value = model.summary;
  rawText.value = model.raw;
  rawVisible.value = !model.rawHidden;
  view.value = { result,
    openWorkingFile: root !== null ? path => f.openFile(id, `${root}/${path}`, path, "Back to diff") : null,
    readText: root !== null ? path => readWorktreeText(f.call, id, `${root}/${path}`) : null,
    readBase: (path, hash) => readBaseText(f.call, id, path, hash) };
  shown.value = model;
  shownSeq.value++;
}

async function openInline(session, result) {
  phone.value = false;
  route.value = null;
  target.value = session;
  bookmarks.value = undefined;
  hideWhitespace.value = localStorage.getItem("hidesWhitespaceChanges") === "true";
  findOpen.value = false;
  findQuery.value = "";
  inlineToken++;
  refreshDisabled.value = false;
  showInline(session, result);
  f.show(dialog.value);
  if (desktop) refreshFilters();
}

async function inlineReload() {
  const token = inlineToken, session = target.value;
  refreshDisabled.value = true;
  try {
    const updated = await f.call("Diff", { id: session.id });
    if (!dialog.value.open || token !== inlineToken) return;
    const top = dialog.value.getBoundingClientRect().top;
    const place = [...dialog.value.querySelectorAll("[data-review-path]")].find(row => row.getBoundingClientRect().bottom > top);
    const offset = place?.getBoundingClientRect().top;
    const scroll = dialog.value.scrollTop;
    showInline(session, updated);
    await refreshFilters();
    const same = place && rowFor(place.dataset.reviewPath);
    if (same?.getClientRects().length) dialog.value.scrollTop += same.getBoundingClientRect().top - offset;
    else dialog.value.scrollTop = scroll;
  } catch (error) {
    if (dialog.value.open && token === inlineToken) f.alert(`Could not refresh changes: ${error}`);
  } finally {
    if (token === inlineToken) refreshDisabled.value = false;
  }
}

onMounted(() => {
  installDiffPinch(dialog.value.querySelector("#changed-files"));
  f.diffSheet = { open, back: backOne, connectionChanged, openInline };
});
</script>

<template>
<dialog id="diff-sheet" ref="dialog" class="mac-compact-dialog" aria-label="Changes" :data-diff-route="route ?? undefined"
  :data-phone-modern="modern ? '' : null" :data-wrap="phone && wrap ? '' : null" @scroll="onScroll" @cancel="onCancel" @close="onClose">
  <header id="diff-heading">
    <button id="diff-back" ref="back" :aria-label="backText[1]" :hidden="!route" @click="goBack">{{ backText[0] }}</button>
    <h2 id="diff-title">{{ title }}</h2>
    <button id="diff-reader-more" ref="more" type="button" aria-label="More" popovertarget="diff-reader-menu"
      :hidden="phone ? !reading && compareHidden : true">⋯</button>
    <div id="diff-reader-menu" ref="menu" popover role="group" :aria-label="reading ? 'File review options' : 'Changes options'" @change="finishMenuAction">
      <button id="diff-reader-markdown" type="button" :hidden="!reading || !selectedEntry?.preview"
        @click="finishMenuAction(); openPreview(selectedEntry)">Show Rendered, Before and After</button>
      <button id="diff-reader-find" type="button" :hidden="!reading" :disabled="!findAvailable" @click="findFromMenu">Find</button>
      <button id="diff-open-working-file" type="button" :hidden="!reading || !(view.openWorkingFile && modern && selectedEntry && safeCurrentPath(selectedEntry.file.currentPath))"
        @click="finishMenuAction(); view.openWorkingFile(selectedEntry.file.currentPath)">Open working-tree file</button>
      <button id="diff-compare-branch" type="button" :hidden="phone ? compareHidden : true" @click="compare">Compare branch</button>
      <label :hidden="!reading"><input type="checkbox" id="diff-wrap" :checked="wrap" @change="onWrap"> Wrap lines</label>
      <label v-if="reading" :hidden="whitespaceHidden"><input type="checkbox" id="diff-whitespace" :checked="hideWhitespace" :disabled="!hasCode" @change="onWhitespace"> Hide Whitespace Changes</label>
    </div>
  </header>
  <ChangesNotes v-if="modern && view.result && entries.length" :key="shownSeq" :result="view.result"
    :session="target" :current="selected" :check="() => readChanges(target.id, workingRequest(showIgnored))" @finish="dismiss" />
  <nav id="phone-diff-sources" aria-label="Review source" :hidden="!showSources || !sourceData.size">
    <button v-for="kind in kinds" :key="kind" :data-phone-source="kind" :hidden="!sourceData.has(kind)"
      :aria-pressed="String(kind === source)" @click="pickSource(kind)">{{ sourceLabels[kind] }}</button>
  </nav>
  <section id="phone-diff-history" aria-label="Commits" :hidden="!inCommitList">
    <p id="phone-diff-basis">{{ basisText }}</p>
    <button v-if="source === 'unpushed' && !comparing" ref="allButton" id="phone-diff-all" type="button"
      @click="bookmarksOnly = false; chooseCommit({ all: true, subject: 'All unpushed changes' })">All changes</button>
    <button id="phone-diff-compare" type="button" :hidden="!commitRows.length || rangeUnsupported" @click="comparing ? stopComparing() : (comparing = true)">{{ comparing ? "Cancel compare" : "Compare commits" }}</button>
    <div id="phone-diff-commits" ref="commitsEl">
      <button v-for="info in commitRows" :key="info.hash" type="button" :data-hash="info.hash"
        :aria-pressed="comparing ? String(picked?.hash === info.hash) : null" @click="tapCommit(info)">
        <strong>{{ info.subject || "(No subject)" }}</strong>
        <small><span v-if="info.author" class="phone-commit-author">{{ info.author }}</span><span v-if="commitAge(info.timestamp)">{{ info.author ? ` · ${commitAge(info.timestamp)}` : commitAge(info.timestamp) }}</span></small>
      </button>
    </div>
    <button id="phone-diff-older" :hidden="olderHidden" :disabled="olderDisabled" @click="loadOlder">Load older commits</button>
  </section>
  <section id="phone-diff-commit" aria-labelledby="phone-diff-subject" :hidden="reading || !commit">
    <h3 id="phone-diff-subject" ref="subjectEl" tabindex="-1">{{ commit?.subject || "(No subject)" }}</h3>
    <p id="phone-diff-author">{{ commitLine }}</p>
    <p id="phone-diff-message">{{ commitMessage }}</p>
  </section>
  <p id="phone-diff-status" role="status" :data-reader-status="statusError ? '' : null" :hidden="statusHidden">{{ statusText }}</p>
  <p id="diff-summary" :hidden="phone ? reading || !summaryText : null">{{ summaryText }}</p>
  <div id="diff-list" :hidden="route !== 'list'">
    <button v-if="source === 'working' && sourceData.get('working')?.supports_ignored" data-show-ignored
      :aria-pressed="String(showIgnored)" :disabled="refreshDisabled" @click="toggleIgnored">Show ignored files</button>
    <template v-if="entries.length">
      <button v-if="bookmarks" data-bookmark-filter :hidden="!hasBookmarks" :aria-pressed="String(bookmarksOnly)" @click="bookmarksOnly = !bookmarksOnly">Bookmarked files</button>
      <section v-for="group in listing" :key="group.title" :aria-label="group.title">
        <h3>{{ group.title }}</h3>
        <div v-for="entry in group.entries" :key="entry.file.path" :data-list-path="entry.file.path" :hidden="bookmarksOnly && !marked(entry.file.path)">
          <button data-open-diff :aria-label="`Show diff for ${entry.file.path}`" @click="jump(entry)">
            <strong><template v-if="view.result?.ignored_paths?.includes(entry.file.path)">Ignored · </template>{{ basename(entry.file.path) }}</strong>
            <span class="diff-list-counts"><template v-if="entry.file.binary">binary</template><template v-else><span class="diff-list-added">+{{ entry.file.additions }}</span> <span class="diff-list-removed">−{{ entry.file.deletions }}</span></template></span>
            <small><bdi v-if="fileLocation(entry.file)">{{ fileLocation(entry.file) }}</bdi></small>
          </button>
          <button v-if="bookmarks" data-bookmark :aria-label="`Bookmark ${entry.file.path}`" :aria-pressed="String(marked(entry.file.path))" @click="toggleMark(entry.file.path)"></button>
        </div>
        <p v-if="!group.entries.length && group.empty">{{ group.empty }}</p>
      </section>
    </template>
  </div>
  <div id="changed-files" role="group" aria-label="Current files" :hidden="phone ? !reading && !filesVisible : null">
    <template v-if="shown">
      <section v-for="group in shown.groups" :key="`${shownSeq}:${group.title}`" :aria-label="group.title">
        <h3>{{ group.title }}</h3>
        <DiffFile v-for="entry in group.entries" :key="entry.file.path" :entry="entry" :reader="phone && entry.structured"
          :index="entryIndex.get(entry) ?? 0" :total="entries.length" :current="selected === entry.file.path"
          :mounted="!phone || mountedPaths.has(entry.file.path)" :collapsed="collapsedPaths.has(entry.file.path)"
          :phone-list="phone" :in-menu="modern" :open-file="view.openWorkingFile"
          :bookmarked="phone && bookmarks ? marked(entry.file.path) : null" :hide-whitespace="hideWhitespace"
          :read-context="view.changes ? view.changes.readContext : view.readText && (file => view.readText(file.currentPath))" :read-image="view.readImage"
          :guard="view.guard" :full-context="Boolean(view.changes)" :historical="Boolean(view.changes?.historical)"
          @show="jump(entry)" @collapse="collapse(entry)" @bookmark="toggleMark(entry.file.path)" @step="delta => step(entry, delta)"
          @preview="openPreview(entry)" @ready="refreshFilters(rowFor(entry.file.path))" />
        <p v-if="!group.entries.length">{{ group.empty }}</p>
      </section>
      <details v-if="shown.originalPatch" data-original-patch><summary>Original Git patch</summary><pre>{{ shown.originalPatch }}</pre></details>
    </template>
  </div>
  <p v-if="phone" class="diff-truncation" :hidden="reading || !shown?.truncation">{{ shown?.truncation ?? "" }}</p>
  <pre id="patch" :hidden="phone ? reading || !rawVisible : !rawVisible">{{ rawText }}</pre>
  <div class="diff-actions">
    <div class="diff-find" :hidden="!findOpen">
      <input ref="findInput" type="search" aria-label="Find in changes" placeholder="Find in changes" autocapitalize="none" spellcheck="false"
        :value="findQuery" @input="onFindInput" @keydown="onFindKey">
      <div class="diff-find-steps">
        <button aria-label="Previous Match" :disabled="!canStep" @click="findStep(-1)">↑</button><output aria-live="polite">{{ findStatus }}</output><button aria-label="Next Match" :disabled="!canStep" @click="findStep(1)">↓</button>
        <button aria-label="Close find" @click="closeFind">Done</button>
      </div>
    </div>
    <label v-if="!reading" :hidden="whitespaceHidden"><input type="checkbox" id="diff-whitespace" :checked="hideWhitespace" :disabled="!hasCode" @change="onWhitespace"> Hide Whitespace Changes</label>
    <button id="diff-find-open" ref="findOpenButton" aria-label="Find" :hidden="!findAvailable || findOpen" @click="showFind('open')">Find</button>
    <button id="diff-refresh" :hidden="phone ? false : !desktop" :disabled="refreshDisabled" @click="refresh">Refresh Changes</button>
    <button data-close @click="phone ? dismiss() : dialog.close()">{{ reading ? "Done" : "Close" }}</button>
  </div>
  <MarkdownPreview v-if="preview" :key="preview.file.path" :file="preview.file" v-bind="preview.options" @close="preview = null" />
</dialog>
</template>
