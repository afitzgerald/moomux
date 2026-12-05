import { fileOrder, patchLines, renderPatch } from "@afitzgerald/hunkwork-web";
import "@afitzgerald/hunkwork-web/patch.css";
import { patchPaths, safeCurrentPath, unifiedFiles } from "./changed-files.js";
import "./iphone-diff.css";
import { installHunkContext } from "./iphone-diff-context.js";
import { previewMarkdown } from "./iphone-markdown.js";

function element(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}

// Older hosts return only Git's raw patch. Validate it before hiding the raw
// text, then hand the same hunks-only contract to the Hunkwork renderer.
function legacyFile(file) {
  const start = file.patch.search(/^@@ /m);
  const { hunks, ...metadata } = file;
  return { ...metadata, status: file.status ?? (file.addedFile ? "added" : !file.currentPath ? "removed" : "modified"),
    additions: file.added, deletions: file.removed, patch: start < 0 ? "" : file.patch.slice(start),
    rawPatch: file.patch };
}

// The patch's code size, written by a pinch. Swift keeps it as diffCodeSize (default 12).
const codeSizeKey = "diffCodeSize";
const clampCode = size => Math.min(28, Math.max(8, Math.round(size)));
export function savedDiffCodeSize() {
  const value = localStorage.getItem(codeSizeKey);
  return value?.trim() && Number.isFinite(Number(value)) ? clampCode(Number(value)) : 12;
}
const pinchable = new WeakSet();
function installDiffPinch(container) {
  if (pinchable.has(container)) return;
  pinchable.add(container);
  let size = savedDiffCodeSize(), pinch;
  const apply = next => {
    size = clampCode(next);
    container.style.setProperty("--diff-code-size", `${size}px`);
  };
  apply(size);
  const distance = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const options = { passive: false };
  container.addEventListener("touchstart", event => {
    if (event.touches.length !== 2 || !distance(event.touches)) return;
    pinch = { start: distance(event.touches), scale: 1 };
    event.preventDefault();
  }, options);
  container.addEventListener("touchmove", event => {
    if (!pinch) return;
    event.preventDefault();
    if (event.touches.length !== 2) return;
    // One point per 0.1 of scale, like the terminal pinch.
    const steps = Math.trunc((distance(event.touches) / pinch.start - pinch.scale) * 10);
    if (!steps) return;
    pinch.scale += steps / 10;
    apply(size + steps);
  }, options);
  const finish = event => {
    if (!pinch || event.touches.length >= 2) return;
    pinch = null;
    try { localStorage.setItem(codeSizeKey, String(size)); } catch { /* Keep the live size. */ }
  };
  container.addEventListener("touchend", finish);
  container.addEventListener("touchcancel", finish);
}

export function showPhoneDiff(container, raw, summary, result, openFile, readText, readBase, { phoneList, changes, guard, inMenu } = {}) {
  installDiffPinch(container);
  const patch = result.patch || "";
  const headOnly = result.base === "HEAD";
  const base = !headOnly && result.base;
  const truncated = phoneList && result.truncated;
  const local = Array.isArray(result.uncommitted) && result.uncommitted.every(p => typeof p === "string")
    ? new Set(result.uncommitted) : null;
  if (!changes) summary.textContent = [headOnly ? "Uncommitted changes only" : base ? `Against ${base}` : "Comparison base unavailable",
    !headOnly && !local ? "Local classification unavailable" : "", !phoneList && result.truncated ? "truncated" : ""].filter(Boolean).join(" · ");
  const supplied = Array.isArray(result.hunkwork_files) && result.hunkwork_files.length > 0;
  const omitted = "Too large to send whole — the files after these were left out.";
  const incomplete = "The patch was truncated. The received text is shown below.";
  if (truncated && !patch) {
    raw.hidden = true;
    return { groups: [], truncation: "Too large to send — the first file alone is over the limit." };
  }
  if (!patch && !supplied) {
    raw.textContent = changes?.empty ?? (result.truncated ? "Too large to send — no files included." :
      headOnly ? "No uncommitted changes" : base ? `No differences returned against ${base}.` : "No patch returned.");
    if (changes) return { groups: [], empty: raw.textContent };
    return;
  }
  function fileLabel(path) {
    if ((inMenu && structured) || !openFile || !safeCurrentPath(path)) return element("span", path);
    const button = element("button", path);
    button.title = phoneList ? "Open working-tree file" : `Open current file: ${path}`;
    if (phoneList) button.setAttribute("aria-description", button.title);
    button.onclick = () => openFile(path);
    return button;
  }
  // Numbered rows aren't windowed. For large complete replies keep the existing
  // raw view; for a verified truncated reply keep its list and use raw per-file text.
  const large = patch.split("\n", 3001).length > 3000;
  let structured;
  if (truncated) {
    structured = unifiedFiles(patch, { truncated: true })?.map(legacyFile);
  } else if (!result.truncated && (!large || changes)) {
    if (supplied) {
      const originals = new Map(patchPaths(patch).map(file => [file.path, file.patch]));
      structured = result.hunkwork_files.map(file => {
        const original = originals.get(file.path);
        return { ...file, addedFile: file.status === "added", currentPath: file.status === "removed" ? null : file.path,
          similarity: file.status === "renamed" && original?.match(/^similarity index (\d+%)$/m)?.[1],
          rawPatch: original ?? JSON.stringify(file) };
      });
    } else {
      structured = (changes && unifiedFiles(patch, { truncated: true }) || unifiedFiles(patch))?.map(legacyFile);
      if (changes && !structured) structured = patchPaths(patch).map(file =>
        unifiedFiles(file.patch, { truncated: true })?.map(legacyFile)[0] ?? {
          ...file, rawPatch: file.patch, raw: true, additions: 0, deletions: 0,
          binary: /^Binary files /m.test(file.patch),
          addedFile: /^new file mode /m.test(file.patch),
        });
    }
  }
  const files = structured || patchPaths(patch);
  if (!files.length) return truncated ? { truncation: incomplete } : undefined;
  function fileHeader(file) {
    const label = file.currentPath ? fileLabel(file.path) : element("span", file.path);
    if (!structured) return label;
    const section = element("section");
    section.className = "phone-diff";
    const heading = element("h3");
    heading.append(label, element("small", `+${file.additions} −${file.deletions}`));
    section.append(heading);
    if (file.previousPath) section.append(element("small",
      `${file.status === "copied" ? "Copied" : "Renamed"} from ${file.previousPath}${file.similarity ? ` · ${file.similarity} similar` : ""}`));
    return section;
  }
  function fileContents(section, file, rawFile) {
    if (rawFile) {
      const pre = element("pre", file.rawPatch);
      pre.className = "diff-file-raw";
      pre.setAttribute("role", "region");
      pre.setAttribute("aria-label", `Changes in ${file.path}`);
      section.append(pre);
      return section;
    }
    const scroll = element("div");
    scroll.className = "diff-lines";
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", `Changes in ${file.path}`);
    scroll.diffFile = file;
    scroll.innerHTML = renderPatch(file);
    if (file.patch) {
      const legend = element("div");
      legend.className = "diff-row diff-columns";
      legend.append(element("span", "Old"), element("span", "New"), element("span"), element("span", "Line"));
      scroll.prepend(legend);
    }
    section.append(scroll);
    if (!file.patch) return section;
    const visible = new Set(patchLines(file.patch, true).map(line => line.id));
    for (const row of scroll.querySelectorAll("[data-stream-row]")) {
      if (!visible.has(Number(row.dataset.streamRow))) row.dataset.whitespaceOnly = "";
    }
    if (safeCurrentPath(file.currentPath)) installHunkContext(scroll, file,
      changes ? changes.readContext : (readText && (() => readText(file.currentPath))),
      { guard, fullContext: Boolean(changes), historical: changes?.historical });
    if (!visible.size) {
      scroll.dataset.whitespaceOnly = "";
      const placeholder = element("p", "Only whitespace changed");
      placeholder.dataset.whitespacePlaceholder = "";
      placeholder.hidden = true;
      section.append(placeholder);
    }
    return section;
  }
  raw.hidden = Boolean(structured);
  const review = [];
  const groups = [];
  function renderFile(file) {
    const row = element("div");
    row.dataset.reviewPath = file.path;
    const entry = { file, row };
    if (inMenu && openFile && safeCurrentPath(file.currentPath)) entry.openWorkingTree = () => openFile(file.currentPath);
    review.push(entry);
    const section = fileHeader(file);
    row.prepend(section);
    if (structured) {
      const rawFile = file.raw || (changes ? (file.patch || "").split("\n", 3001).length > 3000 : large && file.patch);
      const render = body => fileContents(body, file, rawFile);
      if (phoneList) {
        entry.renderPatch = render;
        if (!rawFile && file.patch) entry.searchFile = file;
      } else render(section);
    }
    if (structured && /\.(?:md|markdown|mdown|mkd)$/i.test(file.path)) {
      const preview = element("button", "Preview Markdown");
      preview.hidden = Boolean(inMenu);
      preview.onclick = () => previewMarkdown(file, changes?.markdown(file) ?? {
        base: result.commit, readBefore: readBase, readAfter: readText, current: guard?.(file),
      });
      entry.preview = preview;
      row.append(preview);
    }
    return row;
  }
  function group(title, members, empty) {
    const section = element("section");
    section.setAttribute("aria-label", title);
    const start = review.length;
    section.append(element("h3", title), ...(phoneList ? fileOrder(members) : members).map(renderFile));
    groups.push({title, entries:review.slice(start), empty});
    if (!members.length) section.append(element("p", empty));
    container.append(section);
  }
  if (changes) {
    group("Changed files", files);
  } else if (headOnly) {
    group("Uncommitted changes only", files);
  } else if (!local) {
    group("Changed files", files);
  } else {
    const worktree = [], other = [];
    for (const file of files) {
      (local.has(file.path) || local.has(file.previousPath) ? worktree : other).push(file);
    }
    if (worktree.length || base) group("Uncommitted", worktree,
      local.size ? "No uncommitted files in this patch." : "No uncommitted changes");
    if (other.length) group(base ? `Committed on this branch · against ${base}` : "Other changed files", other);
  }
  if ((supplied || truncated || changes) && structured && patch) {
    // The file model omits extended headers such as old/new mode and binary object IDs.
    const details = element("details");
    details.dataset.originalPatch = "";
    details.append(element("summary", "Original Git patch"), element("pre", patch));
    container.append(details);
  }
  return { groups: structured ? groups : null, truncation: truncated ? (structured ? omitted : incomplete) : "" };
}

export function installWhitespaceFilter(dialog, refreshFind) {
  const toggle = dialog.querySelector("#diff-whitespace");
  toggle.checked = localStorage.getItem("hidesWhitespaceChanges") === "true";
  function apply() {
    toggle.disabled = !dialog.querySelector(".diff-lines .diff-code");
    toggle.parentElement.hidden = toggle.disabled && !toggle.closest("[popover]");
    for (const el of dialog.querySelectorAll("[data-whitespace-only]")) el.hidden = toggle.checked;
    for (const el of dialog.querySelectorAll("[data-whitespace-placeholder]")) el.hidden = !toggle.checked;
    refreshFind();
  }
  toggle.onchange = () => {
    localStorage.setItem("hidesWhitespaceChanges", String(toggle.checked));
    apply();
  };
  apply();
  return apply;
}
