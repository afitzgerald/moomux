import { changeGroups, createDiffSearch, fileOrder, fileTreeRows, patchLines, walkChange } from "@afitzgerald/hunkwork-web";
import { patchPaths, safeCurrentPath, unifiedFiles } from "./changed-files.js";
import { loadBookmarks } from "./diff-bookmarks.js";
import { installDesktopDiffStream } from "./desktop-diff-stream.js";
import { defaultDiffTextSize, maxDiffTextSize, minDiffTextSize, readDiffPreferences, writeDiffPreference } from "./desktop-diff-preferences.js";
import { element, installCommitHistory } from "./desktop-commit-history.js";
import { installChangesResize } from "./desktop-changes-resize.js";
import { copyText } from "./clipboard.js";
import { viewedFiles } from "./viewed-files.js";
import { registerDialogCommands } from "./mac-session-commands.js";
import { isMarkdownPath, previewMarkdown, readBaseText, readWorktreeText } from "./iphone-markdown.js";
import { olderChangesRequest, remoteChangeReader, unknownChanges } from "./remote-changes.js";
import "./desktop-changes.css";

const statusMark = { added: "A", modified: "M", removed: "D", renamed: "R", copied: "C", changed: "M" };
const largeDiffLines = 1_500;

function defaultCollapseNote(file) {
  if (file.status === "removed") return "Deleted file";
  const count = (file.additions ?? 0) + (file.deletions ?? 0);
  if (count > largeDiffLines) return `Large diff — ${count.toLocaleString()} changed lines`;
}

function patchFiles(result) {
  if (result.hunkwork_files?.length) return fileOrder(result.hunkwork_files);
  const patch = result.patch || "";
  const unified = unifiedFiles(patch, { truncated: Boolean(result.truncated) });
  if (unified) return fileOrder(unified.map(file => ({
    ...file,
    status: file.status || (file.addedFile ? "added" : file.currentPath ? "modified" : "removed"),
    additions: file.added,
    deletions: file.removed,
    patch: file.hunks.length ? file.patch.slice(file.patch.search(/^@@ /m)) : "",
  })));
  return fileOrder(patchPaths(patch).map(file => {
    const lines = patchLines(file.patch);
    return {
      ...file,
      raw: true,
      status: file.currentPath ? undefined : "removed",
      additions: lines.filter(line => line.type === "added").length,
      deletions: lines.filter(line => line.type === "removed").length,
    };
  }));
}

export function installDesktopChanges($, readLocal, call, hideSurface, computer, connection, openFile) {
  const readChanges = readLocal || remoteChangeReader(call, connection);
  const dialog = $("desktop-changes");
  const part = name => dialog.querySelector(`[data-${name}]`);
  const diff = part("diff");
  const filter = part("file-filter");
  const fileOptions = part("file-options");
  const optionsMenu = $("changes-file-options");
  const bookmarkFilter = part("bookmark-filter");
  const allFiles = part("all-files");
  const flatFiles = part("flat-files");
  const foldFolders = part("fold-folders");
  const fileMenu = part("file-menu");
  const layout = part("layout");
  const wrap = part("wrap-lines");
  const whitespace = part("whitespace");
  const more = part("more");
  const refresh = part("refresh");
  const find = part("find");
  const query = find.querySelector("input");
  const search = createDiffSearch();
  const groupsByFile = new WeakMap();
  const collapseOverrides = new WeakSet();
  const foldedDirectories = new Set();
  const mac = /\bMacintosh\b/.test(navigator.userAgent);
  const command = mac ? "Meta" : "Control";
  const commandLabel = mac ? "⌘" : "Ctrl+";
  let session, source, files, commits, selectedFile, selectedCommit, fileButtons, readContext;
  let viewed = viewedFiles(""), request = 0, patchRequest = 0, activeChange, codeSize = defaultDiffTextSize, highlightsSyntax = true, bookmarks;
  let visible = [];
  let bookmarksOnly = false;
  let flatList = localStorage.getItem("desktopDiffFlatList") === "true";
  let menuFile, lastResult;
  const sources = [...dialog.querySelectorAll("[data-source]")];
  let sourceData = new Map();
  let unavailableSources = "";
  const viewer = installDesktopDiffStream(diff, part("pinned-file"), part("split-scrollbars"),
    { select: setCurrentFile, didMount: paintDiff, toggleFile });
  const history = installCommitHistory(part("commit-section"), selectCommit);
  installChangesResize(dialog.querySelector(".changes-body"), viewer.resize);

  function paintDiff() {
    const key = viewer.key(selectedFile);
    for (const item of diff.querySelectorAll("[data-stream-file]")) {
      const active = item.dataset.streamFile === key;
      search.paint(item, item.dataset.streamFile);
      for (const row of item.querySelectorAll("[data-diff-line], [data-change-line]")) {
        row.parentElement.classList.toggle("changes-active-edit", active &&
          activeChange?.ids.includes(Number(row.dataset.diffLine ?? row.dataset.changeLine)) === true);
      }
    }
  }

  function findInPatch(delta) {
    search.setQuery(find.hidden ? "" : query.value);
    const searchable = search.query ? visible.filter(file => file.patch && !file.raw) : [];
    search.update(searchable.map(file => ({ path: viewer.key(file), patch: file.patch })), whitespace.checked);
    const match = delta && selectedFile ? search.step(viewer.key(selectedFile), delta) : null;
    if (match) {
      const file = visible[Number(match.path)];
      const wasCollapsed = isCollapsed(file);
      if (wasCollapsed) {
        flipCollapse(file);
        viewer.update(options());
      }
      if (selectedFile !== file) setCurrentFile(file);
      else if (wasCollapsed) {
        updateReviewSearchControls();
        updateChanges();
      }
      viewer.jump(file, match.row);
    }
    paintDiff();
    const summary = search.summary();
    part("find-count").textContent = summary;
    part("find-prev").disabled = part("find-next").disabled = !summary || summary === "No results";
  }
  const openFind = () => {
    find.hidden = false;
    query.focus();
    query.select();
    findInPatch();
  };
  const closeFind = () => {
    find.hidden = true;
    findInPatch();
    (part("find-open").disabled ? filter : part("find-open")).focus();
  };
  part("find-open").onclick = openFind;
  part("find-close").onclick = closeFind;
  part("find-prev").onclick = () => findInPatch(-1);
  part("find-next").onclick = () => findInPatch(1);
  query.oninput = () => findInPatch();

  function groups(file) {
    if (!file?.patch || file.raw || isCollapsed(file)) return [];
    let cached = groupsByFile.get(file);
    if (cached?.whitespace !== whitespace.checked) {
      cached = { whitespace: whitespace.checked, groups: changeGroups(file.patch, whitespace.checked) };
      groupsByFile.set(file, cached);
    }
    return cached.groups;
  }

  function nextChange(direction) {
    if (!selectedFile) return;
    const next = walkChange(visible, selectedFile, direction, file => ({ groups: groups(file) }), { selected: activeChange });
    if (next?.ids && (next.path !== activeChange?.path || next.index !== activeChange.index)) return next;
  }

  function updateChanges() {
    const count = groups(selectedFile).length;
    part("prev-hunk").disabled = !nextChange(-1);
    part("next-hunk").disabled = !nextChange(1);
    part("hunk-count").textContent = activeChange ? `${activeChange.index + 1} of ${count}` :
      `${count} ${count === 1 ? "change" : "changes"}`;
  }

  function updateReview() {
    const file = selectedFile;
    layout.disabled = wrap.disabled = whitespace.disabled = !file;
    updateReviewSearchControls();
    part("bookmark-current").disabled = !file;
    part("preview-markdown").hidden = !(file && isMarkdownPath(file.path));
    paintViewed();
    const bookmarked = Boolean(file && bookmarks.has(file.path));
    part("bookmark-current").setAttribute("aria-pressed", String(bookmarked));
    updateChanges();
    findInPatch();
  }

  function updateReviewSearchControls() {
    part("find-open").disabled = !visible.some(file => file.patch && !file.raw);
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
  part("prev-hunk").onclick = () => stepChange(-1);
  part("next-hunk").onclick = () => stepChange(1);
  const options = () => ({
    split: layout.value === "split", hideWhitespace: whitespace.checked, wrap: wrap.checked, readContext,
    collapsed: isCollapsed, defaultCollapseNote, codeSize, highlightsSyntax,
  });
  layout.onchange = () => {
    writeDiffPreference("layout", layout.value);
    viewer.update(options());
    updateReview();
  };
  wrap.onchange = () => {
    writeDiffPreference("wrap", wrap.checked);
    viewer.update(options());
  };
  whitespace.onchange = () => {
    writeDiffPreference("hideWhitespace", whitespace.checked);
    activeChange = undefined;
    viewer.update(options());
    updateReview();
  };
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
  function paintViewed() {
    for (const [file, button] of fileButtons) {
      const on = viewed.has(file);
      button.toggleAttribute("data-viewed", on);
      button.parentElement.querySelector(".changes-row-viewed").checked = on;
    }
    const file = selectedFile;
    part("viewed-current").disabled = !file;
    part("viewed-current").setAttribute("aria-pressed", String(Boolean(file && viewed.has(file))));
  }
  part("viewed-current").onclick = () => {
    viewed.toggle(selectedFile);
    paintViewed();
  };
  function toggleBookmark(path) {
    const enabled = bookmarks.toggle(path);
    for (const [file, button] of fileButtons) {
      if (file.path === path) button.previousElementSibling.setAttribute("aria-pressed", String(enabled));
    }
    if (bookmarksOnly) {
      const index = visible.indexOf(selectedFile);
      const prefer = selectedFile?.path === path ? (visible[index + 1] ?? visible[index - 1])?.path : selectedFile?.path;
      const sidebarHadFocus = part("files").contains(document.activeElement);
      showFiles(prefer);
      const target = fileButtons.get(selectedFile) ?? fileOptions;
      if (sidebarHadFocus) target.focus({ preventScroll: true });
    } else updateReview();
  }
  part("bookmark-current").onclick = () => toggleBookmark(selectedFile.path);
  function positionMenu(menu, x, y, alignRight = false) {
    const { offsetWidth: width, offsetHeight: height } = menu;
    menu.style.left = `${Math.max(4, Math.min(x - (alignRight ? width : 0), window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
  }
  optionsMenu.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    flatFiles.setAttribute("aria-pressed", String(flatList));
    const directories = visibleDirectories();
    foldFolders.disabled = flatList || !!filter.value.trim() || !directories.length;
    foldFolders.textContent = directories.length && directories.every(directory => foldedDirectories.has(directory))
      ? "Expand all folders" : "Collapse all folders";
  });
  optionsMenu.addEventListener("toggle", event => {
    if (event.newState !== "open") return;
    const anchor = fileOptions.getBoundingClientRect();
    positionMenu(optionsMenu, anchor.right, anchor.bottom + 4, true);
    (bookmarksOnly ? bookmarkFilter : allFiles).focus({ preventScroll: true });
  });
  optionsMenu.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const items = [...optionsMenu.querySelectorAll("button:not(:disabled)")];
    const index = items.indexOf(document.activeElement);
    const step = event.key === "ArrowUp" ? -1 : 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
      (index + step + items.length) % items.length;
    event.preventDefault();
    items[next].focus({ preventScroll: true });
  });
  function chooseFileScope(onlyBookmarked) {
    optionsMenu.hidePopover();
    bookmarksOnly = onlyBookmarked;
    bookmarkFilter.setAttribute("aria-pressed", String(bookmarksOnly));
    allFiles.setAttribute("aria-pressed", String(!bookmarksOnly));
    showFiles();
  }
  allFiles.onclick = () => chooseFileScope(false);
  bookmarkFilter.onclick = () => chooseFileScope(true);
  flatFiles.onclick = () => {
    optionsMenu.hidePopover();
    flatList = !flatList;
    localStorage.setItem("desktopDiffFlatList", String(flatList));
    showFileTree();
    keepFileVisible();
  };
  function visibleDirectories() {
    return fileTreeRows(visible).map(row => row.directory).filter(Boolean);
  }
  foldFolders.onclick = () => {
    optionsMenu.hidePopover();
    const directories = visibleDirectories();
    if (directories.every(directory => foldedDirectories.has(directory))) {
      for (const directory of directories) foldedDirectories.delete(directory);
    } else {
      for (const directory of directories) foldedDirectories.add(directory);
    }
    showFileTree();
    keepFileVisible();
  };
  part("copy-file-path").onclick = async () => {
    const file = menuFile;
    fileMenu.hidePopover();
    try {
      await copyText(file.path);
    } catch (error) {
      part("status").textContent = `${unavailableSources} Could not copy the file path: ${error.message}`.trim();
    }
  };

  const worktreeRoot = () => session.worktree_path?.startsWith("/") ? session.worktree_path.replace(/\/+$/, "") : null;
  part("open-file").onclick = () => {
    const file = menuFile;
    fileMenu.hidePopover();
    openFile(session.id, `${worktreeRoot()}/${file.path}`, file.path, "‹ Changes", undefined, () => dialog.open);
  };
  // Same sides as the phones' Changes: pinned commits for a commit, the working file otherwise.
  function previewFile(source) {
    const file = { ...source, currentPath: source.currentPath ?? (source.status === "removed" ? "" : source.path),
      addedFile: source.addedFile ?? source.status === "added" };
    const { base_commit: base = lastResult.commit, revision } = lastResult;
    const root = worktreeRoot();
    const readPinned = (path, hash) => readBaseText(call, session.id, path, hash);
    const both = readContext && !file.addedFile && file.currentPath;
    const [token, patchToken] = [request, patchRequest];
    let sides;
    const readSides = () => sides ??= readContext(file);
    previewMarkdown(file, {
      base, revision,
      readBefore: both ? async () => (await readSides()).before : readPinned,
      readAfter: both ? async () => (await readSides()).after :
        revision ? path => readPinned(path, revision) : root && (path => readWorktreeText(call, session.id, `${root}/${path}`)),
      current: () => dialog.open && token === request && patchToken === patchRequest,
    });
  }
  part("preview-markdown").onclick = () => previewFile(selectedFile);
  part("menu-preview-markdown").onclick = () => {
    const file = menuFile;
    fileMenu.hidePopover();
    previewFile(file);
  };

  function moveFile(delta) {
    const next = visible[visible.indexOf(selectedFile) + delta];
    if (next) {
      setCurrentFile(next);
      viewer.jump(next);
    }
  }
  // Next marks the current file viewed and moves to the next unviewed file.
  function nextFile() {
    if (!selectedFile) return;
    viewed.set(selectedFile);
    const next = viewed.next(visible, selectedFile);
    if (!next) return paintViewed();
    setCurrentFile(next);
    viewer.jump(next);
  }
  function zoom(delta) {
    codeSize = delta ? Math.max(minDiffTextSize, Math.min(maxDiffTextSize, codeSize + delta)) : defaultDiffTextSize;
    dialog.style.setProperty("--changes-text-size", `${codeSize}px`);
    writeDiffPreference("codeSize", codeSize);
    viewer.update(options());
  }
  registerDialogCommands(dialog, {
    "diff-file-previous": () => moveFile(-1), "diff-file-next": nextFile,
    "zoom-in": () => zoom(1), "zoom-out": () => zoom(-1), "zoom-reset": () => zoom(0),
  });

  for (const [name, binding, label] of [
    ["find-open", "F", "Find"], ["find-next", "G", "Next match"], ["find-prev", "Shift+G", "Previous match"],
    ["prev-hunk", "J", "Previous change"], ["next-hunk", "K", "Next change"],
    ["bookmark-current", "Shift+B", "Bookmark file"],
    ["layout", "Shift+D", "Switch diff layout"], ["refresh", "R", "Refresh"],
  ]) {
    const control = part(name);
    control.setAttribute("aria-keyshortcuts", `${command}+${binding}`);
    control.title = `${label} (${binding.startsWith("Shift+") ? (mac ? "⇧" : "Shift+") : ""}${commandLabel}${binding.at(-1)})`;
  }
  document.addEventListener("keydown", event => {
    if (!dialog.open || event.isComposing || event.defaultPrevented ||
        (event.target !== document.body && !dialog.contains(event.target))) return;
    const key = event.key.toLowerCase();
    if (!find.hidden && key === "escape" && !dialog.querySelector(":popover-open")) {
      event.preventDefault();
      closeFind();
      return;
    }
    if (event.target === query && key === "enter") {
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
        if (dialog.toggleAttribute("data-hide-sidebar")) diff.focus({ preventScroll: true });
      }
      return;
    }
    const shortcuts = event.shiftKey
      ? { b: "bookmark-current", g: "find-prev" }
      : { f: "find-open", g: "find-next", j: "prev-hunk", k: "next-hunk", r: "refresh" };
    if (Object.hasOwn(shortcuts, key)) {
      if (key === "g" && find.hidden) return;
      event.preventDefault();
      part(shortcuts[key]).click();
    } else if (event.shiftKey && key === "d") {
      event.preventDefault();
      layout.value = layout.value === "split" ? "unified" : "split";
      layout.onchange();
    } else if (mac) {
      // The native menu owns ⌘H/⌘L and the zoom keys on macOS (mac-session-commands.js).
      return;
    } else if (!event.shiftKey && (key === "h" || key === "l")) {
      event.preventDefault();
      if (key === "h") moveFile(-1); else nextFile();
    } else if (["+", "=", "-", "0"].includes(key)) {
      event.preventDefault();
      zoom(key === "0" ? 0 : key === "-" ? -1 : 1);
    }
  });

  function setCurrentFile(file) {
    if (!file || selectedFile === file) return;
    fileButtons.get(selectedFile)?.setAttribute("aria-current", "false");
    selectedFile = file;
    activeChange = undefined;
    viewer.current(file);
    fileButtons.get(file)?.setAttribute("aria-current", "true");
    keepFileVisible();
    updateReview();
  }

  function keepFileVisible() {
    const button = fileButtons.get(selectedFile);
    if (!button) return;
    const list = part("files");
    const bounds = list.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }

  function showFileTree() {
    const list = part("files");
    list.replaceChildren();
    fileButtons = new Map();
    for (const { file, directory, name, depth, collapsed: folded } of fileTreeRows(visible, {
      flat: flatList,
      collapsed: filter.value.trim() ? new Set() : foldedDirectories,
    })) {
      const row = element("div", "", "changes-tree-row");
      row.style.setProperty("--tree-depth", depth);
      if (directory) {
        const folder = element("button", "", "changes-directory");
        folder.dataset.directory = directory;
        folder.title = directory;
        folder.setAttribute("aria-expanded", String(!folded));
        folder.disabled = Boolean(filter.value.trim());
        const disclosure = element("span", folded ? "›" : "⌄", "changes-disclosure");
        const icon = element("span", "", "changes-folder-icon");
        disclosure.setAttribute("aria-hidden", "true");
        icon.setAttribute("aria-hidden", "true");
        folder.append(disclosure, icon, element("span", name));
        folder.onclick = () => {
          const top = list.scrollTop;
          if (!foldedDirectories.delete(directory)) foldedDirectories.add(directory);
          showFileTree();
          list.scrollTop = top;
          list.querySelector(`[data-directory="${CSS.escape(directory)}"]`)?.focus({ preventScroll: true });
        };
        row.append(folder);
        list.append(row);
        continue;
      }
      const button = element("button", "", "changes-file");
      const basename = file.path.split("/").at(-1);
      const filename = element("span", flatList ? file.path : basename, "changes-file-name");
      button.title = file.path;
      button.setAttribute("aria-current", String(file === selectedFile));
      button.dataset.kind = file.status || "";
      fileButtons.set(file, button);
      const mark = element("input", "", "changes-row-viewed");
      mark.type = "checkbox";
      mark.checked = viewed.has(file);
      mark.setAttribute("aria-label", `Viewed ${file.path}`);
      mark.onchange = () => {
        viewed.set(file, mark.checked);
        paintViewed();
      };
      button.toggleAttribute("data-viewed", mark.checked);
      const bookmark = element("button", "", "changes-row-bookmark");
      bookmark.setAttribute("aria-label", `Bookmark ${file.path}`);
      bookmark.title = `Bookmark ${basename}`;
      bookmark.setAttribute("aria-pressed", String(bookmarks.has(file.path)));
      bookmark.onclick = () => toggleBookmark(file.path);
      const badge = element("span", statusMark[file.status] || "•", "changes-file-mark");
      badge.dataset.kind = file.status || "";
      badge.setAttribute("aria-label", file.status || "changed");
      const counts = element("span", "", "changes-counts");
      if (file.additions) counts.append(element("span", `+${file.additions}`, "changes-added"));
      if (file.deletions) counts.append(element("span", `−${file.deletions}`, "changes-removed"));
      button.append(badge, filename, counts);
      if (file.previousPath) button.append(element("small", `was ${file.previousPath}`));
      button.onclick = () => {
        setCurrentFile(file);
        viewer.jump(file);
      };
      function openFileMenu(x, y) {
        menuFile = file;
        part("open-file").hidden = file.status === "removed" || worktreeRoot() === null;
        part("menu-preview-markdown").hidden = !isMarkdownPath(file.path);
        fileMenu.style.left = `${x}px`;
        fileMenu.style.top = `${y}px`;
        fileMenu.showPopover();
        positionMenu(fileMenu, x, y);
      }
      row.oncontextmenu = event => {
        event.preventDefault();
        openFileMenu(event.clientX, event.clientY);
      };
      button.onkeydown = event => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        const bounds = button.getBoundingClientRect();
        openFileMenu(bounds.left, bounds.bottom);
      };
      row.append(mark, bookmark, button);
      list.append(row);
    }
  }

  function showFiles(prefer = selectedFile?.path, empty = "No changed files.") {
    const query = filter.value.trim().toLowerCase();
    const scope = bookmarks.scope(files, bookmarksOnly);
    visible = scope.filter(file => `${file.path} ${file.previousPath || ""}`.toLowerCase().includes(query));
    const list = part("files");
    const totals = visible.reduce((counts, file) => [counts[0] + (file.additions || 0), counts[1] + (file.deletions || 0)], [0, 0]);
    part("files-heading").textContent = `${visible.length}${query ? ` of ${scope.length}` : ""} ${bookmarksOnly ? "bookmarked " : ""}${visible.length === 1 ? "file" : "files"} · +${totals[0]} −${totals[1]}`;
    filter.disabled = !scope.length;
    fileOptions.disabled = !files.length && !bookmarksOnly;
    const file = visible.find(file => file.path === prefer) || visible[0];
    const message = query && scope.length ? "No files match this filter." :
      bookmarksOnly && files.length ? "No bookmarked files in this diff." : empty;
    selectedFile = undefined;
    activeChange = undefined;
    showFileTree();
    viewer.show(visible, file, options(), message);
    if (file) setCurrentFile(file);
    else {
      list.append(element("p", message, "changes-empty"));
      updateReview();
    }
  }
  filter.oninput = () => showFiles();

  let settleCommit;
  for (const list of [part("files"), part("commits")]) {
    list.addEventListener("keydown", event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const buttons = [...list.querySelectorAll(list === part("files") ? ".changes-file" : "button")];
      const index = buttons.indexOf(event.target);
      if (index < 0 || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
        Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
      buttons[next].focus();
      clearTimeout(settleCommit);
      if (list === part("files")) buttons[next].click();
      // Each commit loads its own diff, so wait until a held arrow key stops.
      else settleCommit = setTimeout(() => { if (document.activeElement === buttons[next]) buttons[next].click(); }, 150);
    });
  }

  function showResult(result, prefer) {
    files = patchFiles(result);
    lastResult = result;
    viewed = viewedFiles(JSON.stringify([computer, session.worktree_path, source, source === "working" ? "" : selectedCommit?.hash]));
    readContext = contextReader(session, result);
    const empty = result.ok === false ? "No Git worktree." : result.truncated ? "The first file exceeds the patch limit." :
      source === "working" ? "No working-tree edits." : "No changes in this comparison.";
    part("status").textContent = [unavailableSources,
      result.truncated && files.length ? "Patch limit reached. More changes may be omitted." : ""].filter(Boolean).join(" ");
    showFiles(prefer, empty);
    if (!files.length && result.patch) diff.replaceChildren(element("pre", result.patch));
  }

  function contextReader(target, result) {
    const base = result.base_commit || result.commit;
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(base || "")) return null;
    const comparison = source === "comparison";
    return async file => {
      const path = file.path;
      const oldPath = file.previousPath || path;
      if (!safeCurrentPath(path) || !safeCurrentPath(oldPath)) throw Error("Context unavailable for this file.");
      if (!comparison) return readChanges(target.id, { kind: "context", base, revision: result.revision, path, old_path: oldPath });
      const root = target.worktree_path.replace(/\/+$/, "");
      const fullPath = `${root}/${path}`;
      const [before, after] = await Promise.all([
        readBaseText(call, target.id, oldPath, base),
        readWorktreeText(call, target.id, fullPath),
      ]);
      if (before === null) throw Error("Context unavailable.");
      return { before, after };
    };
  }

  async function selectCommit(commit, prefer) {
    selectedCommit = commit;
    history.select(commit);
    files = [];
    part("status").textContent = unavailableSources;
    showFiles(undefined, "Loading commit…");
    const token = ++patchRequest;
    try {
      const result = await readChanges(session.id, { kind: "commit", hash: commit.hash });
      if (dialog.open && token === patchRequest) {
        history.message(result.message);
        showResult(result, prefer);
      }
    } catch (error) {
      if (dialog.open && token === patchRequest) showFiles(undefined, String(error));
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

  more.onclick = async () => {
    const token = request;
    const hadFocus = document.activeElement === more;
    more.disabled = true;
    try {
      const result = await readOlder(source, sourceData.get(source));
      if (!dialog.open || token !== request) return;
      history.add(result.commits);
      more.hidden = !result.more;
      const first = result.commits[0];
      if (hadFocus && more.hidden && first) {
        part("commits").querySelector(`[data-hash="${CSS.escape(first.hash)}"]`)?.focus({ preventScroll: true });
      }
    } catch (error) {
      if (dialog.open && token === request) part("status").textContent = String(error);
    } finally {
      if (token === request) more.disabled = false;
    }
  };

  function showSource(next, { preferFile, preferCommit, empty } = {}) {
    request++;
    patchRequest++;
    source = next;
    files = [];
    commits = [];
    selectedFile = selectedCommit = null;
    for (const button of sources) {
      button.setAttribute("aria-pressed", String(button.dataset.source === source));
    }
    const commitList = next === "history" || next === "unpushed";
    part("commit-section").hidden = !commitList;
    part("history-divider").hidden = !commitList;
    history.reset(next === "history");
    more.hidden = true;
    more.disabled = false;
    part("status").textContent = unavailableSources;
    part("basis").textContent = "";
    const result = sourceData.get(next);
    if (!result) {
      showFiles(undefined, empty);
    } else if (commitList) {
      part("basis").textContent = result.basis;
      commits = result.commits;
      history.add(commits);
      more.hidden = !result.more;
      const previous = commits.find(item => item.hash === preferCommit);
      selectCommit(previous || commits[0], preferFile);
      history.position(previous?.hash);
    } else {
      part("basis").textContent = next === "comparison"
        ? `Comparison provided by the connected computer${result.base ? ` · against ${result.base}` : ""}.`
        : "Staged, unstaged, and untracked edits compared with HEAD.";
      showResult(result, preferFile);
    }
  }

  async function loadSources(keepSelection) {
    const previous = keepSelection ? source : null;
    const preferFile = keepSelection ? selectedFile?.path : undefined;
    const preferCommit = keepSelection ? selectedCommit?.hash : undefined;
    const loaded = commits?.length ?? 0;
    refresh.disabled = true;
    unavailableSources = "";
    showSource(null, { empty: "Loading changes…" });
    const token = request;
    const generation = connection();
    const kinds = sources.map(button => button.dataset.source);
    const results = await Promise.allSettled(kinds.map(kind => readChanges(session.id,
      kind === "working" ? { kind } : { kind, offset: 0 })));
    if (!dialog.open || token !== request) return;
    sourceData = new Map();
    const failures = [];
    const sameConnection = generation === connection();
    for (const [index, kind] of kinds.entries()) {
      const reply = results[index];
      if (reply.status === "rejected" || (!readLocal && !sameConnection)) {
        failures.push(sources[index].textContent);
        continue;
      }
      const data = reply.value;
      const hasChanges = kind === "working" ? data?.ok !== false &&
        Boolean(data?.patch || data?.hunkwork_files?.length || data?.truncated) : Boolean(data?.commits?.length);
      if (hasChanges) sourceData.set(kind, data);
    }
    // Preserve the single comparison for older cores and unreadable local worktrees.
    if (failures.length === kinds.length &&
        (readLocal || (sameConnection && results.some(reply => unknownChanges(reply.reason))))) {
      try {
        const comparison = await call("Diff", { id: session.id });
        if (!dialog.open || token !== request) return;
        if (!readLocal && generation !== connection()) throw Error("The connection changed.");
        sourceData.set("comparison", comparison);
        failures.length = 0;
      } catch {
        if (!readLocal) failures.splice(0, failures.length, "comparison");
      }
      if (!dialog.open || token !== request) return;
    }
    // Reload the older pages that were open, so a selection on them survives Refresh.
    const reloaded = sourceData.get(previous);
    try {
      while (preferCommit && reloaded?.more && reloaded.commits.length < loaded &&
          !reloaded.commits.some(commit => commit.hash === preferCommit)) {
        await readOlder(previous, reloaded);
        if (!dialog.open || token !== request) return;
      }
    } catch {
      // Keep the pages that loaded; the selection falls back to the newest commit.
    }
    if (failures.length) unavailableSources = `Couldn’t check: ${failures.join(", ")}.`;
    for (const button of sources) button.hidden = !sourceData.has(button.dataset.source);
    dialog.querySelector("nav").hidden = !sources.some(button => !button.hidden);
    const next = sourceData.has(previous) ? previous : sourceData.keys().next().value;
    if (!keepSelection || previous !== next) filter.value = "";
    const empty = failures.length ? "No changes available to show." : "No working-tree edits or commits.";
    showSource(next, previous === next ? { preferFile, preferCommit, empty } : { empty });
    refresh.disabled = false;
  }

  for (const button of sources) {
    button.onclick = () => {
      if (refresh.disabled || source === button.dataset.source) return;
      filter.value = "";
      showSource(button.dataset.source);
    };
  }
  refresh.onclick = () => loadSources(true);
  part("close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    request++;
    patchRequest++;
    viewer.suspend();
    if (!document.querySelector("dialog[open]")) hideSurface(false);
  });

  return target => {
    if (document.querySelector("dialog[open]")) return;
    session = target;
    foldedDirectories.clear();
    bookmarks = loadBookmarks(computer, target.worktree_path);
    bookmarksOnly = false;
    bookmarkFilter.setAttribute("aria-pressed", "false");
    allFiles.setAttribute("aria-pressed", "true");
    const preferences = readDiffPreferences();
    codeSize = preferences.codeSize;
    highlightsSyntax = preferences.highlightsSyntax;
    dialog.style.setProperty("--changes-text-size", `${codeSize}px`);
    dialog.removeAttribute("data-hide-sidebar");
    find.hidden = true;
    query.value = "";
    layout.value = preferences.layout;
    wrap.checked = preferences.wrap;
    whitespace.checked = preferences.hideWhitespace;
    $("desktop-changes-session").textContent = [target.name, target.branch].filter(Boolean).join(" · ");
    dialog.querySelector("nav").hidden = true;
    hideSurface(true);
    dialog.showModal();
    part("close").focus();
    loadSources(false);
  };
}
