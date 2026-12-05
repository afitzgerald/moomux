import { safeCurrentPath } from "./changed-files.js";
import { readDiffPreferences, writeDiffPreference } from "./desktop-diff-preferences.js";
import { loadBookmarks } from "./diff-bookmarks.js";
import { installDiffFind } from "./iphone-diff-find.js";
import { installPhoneDiffNavigation } from "./iphone-diff-navigation.js";
import { installWhitespaceFilter, showPhoneDiff } from "./iphone-diff.js";
import { readBaseText, readWorktreeText } from "./iphone-markdown.js";
import { relativeAge } from "./mac-inspector.js";
import { olderChangesRequest, remoteChangeReader, unknownChanges } from "./remote-changes.js";
import "./phone-changes.css";

const validHash = value => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value || "");
const isCommitList = source => source === "history" || source === "unpushed";
const sourceTitles = { unpushed: "Unpushed", history: "History", comparison: "Compare branch" };
const errorMessage = error => error?.message ?? String(error);

function commitAge(timestamp) {
  // The core sends Git's %at as a decimal string in Unix seconds.
  if (typeof timestamp !== "string" || !/^-?\d+$/.test(timestamp)) return "";
  const time = +new Date(Number(timestamp) * 1000);
  return Number.isFinite(time) ? relativeAge(time, "short") : "";
}

export function installPhoneChanges($, { call, computer, connection, openFile, show, hideSurface, opened, closed }) {
  const dialog = $("diff-sheet");
  const sources = $("phone-diff-sources");
  const buttons = [...sources.querySelectorAll("button")];
  const commitList = $("phone-diff-history");
  const commits = $("phone-diff-commits");
  const detail = $("phone-diff-commit");
  const subject = $("phone-diff-subject");
  const message = $("phone-diff-message");
  const status = $("phone-diff-status");
  const older = $("phone-diff-older");
  const compare = $("diff-compare-branch");
  const more = $("diff-reader-more");
  const menu = $("diff-reader-menu");
  const back = $("diff-back");
  const refresh = $("diff-refresh");
  const summary = $("diff-summary");
  const files = $("changed-files");
  const raw = $("patch");
  const readChanges = remoteChangeReader(call, connection);
  const pages = new Map();
  let target, source, preferred, commit, listPosition, restoreFocus, legacyComparison;
  let legacyConnection, generation, request = 0, pending, updateFilters;
  let rawVisible = false, filesVisible = false, bookmarks;
  const wrap = $("diff-wrap");
  wrap.onchange = () => {
    writeDiffPreference("wrap", wrap.checked);
    dialog.toggleAttribute("data-wrap", wrap.checked);
  };

  function setStatus(text, { error = false } = {}) {
    status.textContent = text;
    status.toggleAttribute("data-reader-status", error);
    status.hidden = !text || (!error && dialog.dataset.diffRoute === "page");
  }

  function chooseTitle() {
    if (commit) return "Commit";
    if (source === "comparison" && legacyConnection === generation) return target.name;
    return source === "comparison" ? sourceTitles.comparison : "Changes";
  }

  function paintRoute(view) {
    const reading = view === "page";
    const list = !reading && !commit && isCommitList(source);
    const legacy = legacyConnection === generation && generation !== undefined;
    const showSources = !reading && !commit && !legacy;
    sources.hidden = !showSources;
    commitList.hidden = !list;
    detail.hidden = reading || !commit;
    status.hidden = (reading && !status.hasAttribute("data-reader-status")) || !status.textContent;
    summary.hidden = reading || !summary.textContent;
    raw.hidden = reading || !rawVisible;
    if (!reading) files.hidden = !filesVisible;
    dialog.toggleAttribute("data-phone-modern", !legacy);
    compare.hidden = !showSources;
    more.hidden = !reading && !showSources;
    menu.setAttribute("aria-label", reading ? "File review options" : "Changes options");
    if (commit && !reading) {
      back.textContent = "‹ " + sourceTitles[source];
      back.setAttribute("aria-label", "Back to commits");
    }
    if (!reading) $("diff-whitespace").closest("label").hidden = true;
    wrap.closest("label").hidden = !reading;
  }

  const navigation = installPhoneDiffNavigation(dialog, {
    title: chooseTitle, scope: () => JSON.stringify([computer, target?.worktree_path, source, commit?.hash]), onBack: leave, onReaderBack: () => {
      if (pending) setStatus("");
      invalidate();
    },
    onRoute: paintRoute, onMount: () => updateFilters(), bookmarks: () => bookmarks,
  });

  function invalidate() {
    request++;
    pending = false;
    refresh.disabled = connection() === null;
    older.disabled = refresh.disabled;
  }

  function dismiss() {
    invalidate();
    dialog.close();
    if (!document.querySelector("dialog[open]")) hideSurface(false);
    restoreFocus?.();
    restoreFocus = undefined;
  }
  dialog.querySelector("[data-close]").onclick = dismiss;
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    invalidate();
    closed?.();
  });

  function leave() {
    if (!commit) return dismiss();
    invalidate();
    commit = undefined;
    resetFiles();
    setStatus("");
    navigation.update(null, { view: "list" });
    updateFilters();
    if (listPosition) {
      dialog.scrollTop = listPosition.scroll;
      commits.querySelector(`[data-hash="${CSS.escape(listPosition.hash)}"]`)?.focus({ preventScroll: true });
    }
  }

  function backOne() {
    if (!dialog.open) return false;
    const nested = document.querySelector("#file-sheet[open], .markdown-revisions[open]");
    if (nested) nested.close();
    else if (menu.matches(":popover-open")) {
      menu.hidePopover();
      more.focus({ preventScroll: true });
    }
    else navigation.goBack();
    return true;
  }

  function resetFiles() {
    files.replaceChildren();
    raw.replaceChildren();
    summary.textContent = "";
    rawVisible = filesVisible = false;
  }

  async function run(operation, receive) {
    const token = ++request, link = connection();
    const current = () => dialog.open && request === token && connection() === link;
    pending = true;
    refresh.disabled = older.disabled = true;
    try {
      if (link === null) throw Error("The computer is disconnected.");
      const result = await operation(current);
      if (current()) receive(result);
    } catch (error) {
      if (current()) setStatus(errorMessage(error), { error: true });
    } finally {
      if (current()) {
        pending = false;
        refresh.disabled = older.disabled = link === null;
      }
    }
  }

  function readSource(current) {
    const request = isCommitList(source) ? { kind: source, offset: 0 } : { kind: source };
    const id = target.id;
    if (source === "comparison") return call("Diff", { id });
    return readChanges(id, request).catch(error => {
      if (!unknownChanges(error) || !current()) throw error;
      legacyConnection = generation;
      legacyComparison = true;
      source = "comparison";
      paintRoute(dialog.dataset.diffRoute);
      return call("Diff", { id });
    });
  }

  function appendCommitRows(items) {
    const rows = document.createDocumentFragment();
    for (const info of items) {
      const row = document.createElement("button");
      row.type = "button";
      row.dataset.hash = info.hash;
      const label = document.createElement("strong");
      label.textContent = info.subject || "(No subject)";
      const byline = document.createElement("small");
      if (info.author) {
        const author = document.createElement("span");
        author.className = "phone-commit-author";
        author.textContent = info.author;
        byline.append(author);
      }
      const age = commitAge(info.timestamp);
      if (age) {
        const time = document.createElement("span");
        time.textContent = info.author ? ` · ${age}` : age;
        byline.append(time);
      }
      row.append(label, byline);
      row.onclick = () => chooseCommit(info);
      rows.append(row);
    }
    commits.append(rows);
  }

  function showCommits(data) {
    if (!Array.isArray(data?.commits)) throw Error("The computer returned an invalid commit list.");
    commits.replaceChildren();
    $("phone-diff-basis").textContent = data.basis;
    appendCommitRows(data.commits);
    older.hidden = !data.more;
    navigation.update(null, { view: "list" });
    if (!data.commits.length) setStatus(data.basis === "No commits yet." ? "" :
      source === "unpushed" ? "No unpushed commits." : "No commits to show.");
  }

  function comparisonOptions(session, result, opening, guard) {
    const { base_commit: base, revision = null } = result;
    const id = session.id;
    const worktree = session.worktree_path;
    const root = worktree?.startsWith("/") ? worktree.replace(/\/+$/, "") : null;
    const readWorking = root === null ? null : path => readWorktreeText(call, id, `${root}/${path}`);
    const readPinned = (path, hash) => readBaseText(call, id, path, hash);
    const pinnedReads = new WeakMap();
    const readContext = validHash(base) && (!revision || validHash(revision)) ? async file => {
      const path = file.currentPath, old_path = file.previousPath || file.path;
      if (opening !== generation || !safeCurrentPath(path) || !safeCurrentPath(old_path)) throw Error("Context unavailable.");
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
          current: guard(file),
        };
      },
      empty: revision ? "No changed files in this commit." : "No working-tree edits.",
    };
  }

  function showPatch(result) {
    if (typeof result?.ok !== "boolean") throw Error("The computer returned an invalid patch.");
    if (commit && result.ok && result.revision !== commit.hash) throw Error("The computer did not confirm the requested commit.");
    const anchor = navigation.anchor();
    const oldScroll = dialog.scrollTop;
    resetFiles();
    if (commit) message.textContent = result.message || "";
    const { id, worktree_path: worktree } = target;
    const root = worktree?.startsWith("/") ? worktree.replace(/\/+$/, "") : null;
    const openedOn = connection();
    const openWorkingFile = root === null ? null : path => {
      if (openedOn !== connection()) return;
      openFile(id, `${root}/${path}`, path, "‹ Changes", undefined, () => dialog.open && openedOn === connection());
    };
    const guard = file => {
      const sameFile = navigation.guard(file), token = request;
      return () => sameFile() && token === request && openedOn === connection();
    };
    const changes = source === "comparison" ? null : comparisonOptions(target, result, openedOn, guard);
    summary.textContent = result.ok ? "" : "No Git worktree";
    raw.textContent = result.patch || "";
    raw.hidden = true;
    let model;
    if (result.ok) {
      raw.hidden = false;
      model = showPhoneDiff(files, raw, summary, result, openWorkingFile,
        root === null ? null : path => readWorktreeText(call, id, `${root}/${path}`), (path, hash) => readBaseText(call, id, path, hash),
        { phoneList: true, changes, guard, inMenu: legacyConnection !== generation });
    }
    if (model?.empty) setStatus(model.empty);
    rawVisible = !raw.hidden && !model?.empty;
    filesVisible = !model?.groups && files.hasChildNodes();
    navigation.update(model, { view: legacyConnection === generation ? undefined : "list", anchor });
    updateFilters();
    if (dialog.dataset.diffRoute === "list" && anchor) {
      const row = dialog.querySelector(`[data-list-path="${CSS.escape(anchor.path)}"]`);
      if (row) dialog.scrollTop += row.getBoundingClientRect().top - anchor.offset;
      else dialog.scrollTop = oldScroll;
    }
  }

  function chooseSource(next, { force = false } = {}) {
    const changed = source !== next || commit;
    source = next;
    if (next !== "comparison") {
      preferred = next;
      legacyComparison = false;
    }
    commit = undefined;
    if (changed) {
      resetFiles();
      setStatus("");
      navigation.update(null, { view: "list" });
      dialog.scrollTop = 0;
      updateFilters();
    }
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.phoneSource === source));
    const cached = pages.get(source);
    if (!force && cached?.generation === generation) {
      invalidate();
      setStatus("");
      showCommits(cached.data);
      return;
    }
    if (changed) {
      commits.replaceChildren();
      $("phone-diff-basis").textContent = "";
      older.hidden = true;
    }
    setStatus("Loading…");
    run(readSource, data => {
      setStatus("");
      if (isCommitList(source)) {
        showCommits(data);
        pages.set(source, { generation, data });
      } else showPatch(data);
    });
  }

  function chooseCommit(info) {
    commit = info;
    listPosition = { scroll: dialog.scrollTop, hash: info.hash };
    subject.textContent = info.subject || "(No subject)";
    $("phone-diff-author").textContent =
      [info.hash.slice(0, 12), info.author, commitAge(info.timestamp)].filter(Boolean).join(" · ");
    message.textContent = "";
    resetFiles();
    navigation.update(null, { view: "list" });
    dialog.scrollTop = 0;
    subject.focus({ preventScroll: true });
    updateFilters();
    loadCommit();
  }

  function loadCommit() {
    setStatus("Loading commit…");
    run(() => readChanges(target.id, { kind: "commit", hash: commit.hash }), data => {
      setStatus("");
      showPatch(data);
    });
  }

  older.onclick = () => {
    const stored = pages.get(source);
    const data = stored?.data;
    if (pending || !data?.more) return;
    if (stored.generation !== generation || !validHash(data.head)) {
      setStatus("Refresh Changes before loading older commits.", { error: true });
      return;
    }
    const offset = data.commits.length;
    setStatus("Loading older commits…");
    run(() => readChanges(target.id, olderChangesRequest(source, data)), page => {
      if (page?.head !== data.head || !Array.isArray(page.commits) || (page.more && !page.commits.length))
        throw Error("The computer returned an invalid commit page.");
      data.commits.push(...page.commits);
      data.more = page.more;
      appendCommitRows(page.commits);
      setStatus("");
      older.hidden = !data.more;
      if (older.hidden && page.commits.length) commits.children[offset].focus();
    });
  };
  for (const button of buttons) button.onclick = () => {
    if (source !== button.dataset.phoneSource) chooseSource(button.dataset.phoneSource);
  };
  compare.onclick = () => {
    menu.hidePopover();
    if (source !== "comparison") chooseSource("comparison");
    more.focus({ preventScroll: true });
  };
  refresh.hidden = false;
  refresh.onclick = () => {
    if (commit) loadCommit();
    else chooseSource(legacyComparison && legacyConnection !== generation
      ? preferred : source, { force: true });
  };

  return {
    open(session, view, focus) {
      if (document.querySelector("dialog[open]")) return;
      target = session;
      bookmarks = loadBookmarks(computer, session.worktree_path);
      wrap.checked = readDiffPreferences().wrap;
      dialog.toggleAttribute("data-wrap", wrap.checked);
      source = commit = listPosition = undefined;
      generation = connection();
      pages.clear();
      resetFiles();
      restoreFocus = focus;
      updateFilters = installWhitespaceFilter(dialog, installDiffFind(dialog, navigation));
      navigation.update(null, { view: "list" });
      show(dialog);
      opened?.();
      // Watch omits false flags. A successful Git check makes omitted dirty mean clean.
      chooseSource(view?.git_ok === true && !view.dirty && view.unpushed === true ? "unpushed" : "working");
      dialog.scrollTop = 0;
      back.focus({ preventScroll: true });
    },
    back: backOne,
    connectionChanged() {
      if (!dialog.open || generation === connection()) return;
      generation = connection();
      invalidate();
      document.querySelector("#file-sheet[open], .markdown-revisions[open]")?.close();
      setStatus(generation === null ? "The computer is disconnected." :
        "Connection restored. Refresh Changes to read again.", { error: true });
    },
  };
}
