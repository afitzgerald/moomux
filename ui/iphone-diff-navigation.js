// The list and the continuous file page share the same review entries.
// Navigation does not fetch another patch.
export function reviewTop(dialog) {
  return dialog.dataset.diffRoute === "page" || dialog.hasAttribute("data-phone-modern")
    ? dialog.querySelector("#diff-heading").getBoundingClientRect().bottom
    : dialog.getBoundingClientRect().top;
}

import { viewedFiles } from "./viewed-files.js";

export function installPhoneDiffNavigation(dialog, { title, scope, onBack, onReaderBack, onRoute, onMount, bookmarks }) {
  const list = dialog.querySelector("#diff-list");
  const page = dialog.querySelector("#changed-files");
  const back = dialog.querySelector("#diff-back");
  const heading = dialog.querySelector("#diff-heading h2");
  const close = dialog.querySelector("[data-close]");
  const more = dialog.querySelector("#diff-reader-more");
  const menu = dialog.querySelector("#diff-reader-menu");
  const markdown = dialog.querySelector("#diff-reader-markdown");
  const workingFile = dialog.querySelector("#diff-open-working-file");
  const menuFind = dialog.querySelector("#diff-reader-find");
  const whitespace = dialog.querySelector("#diff-whitespace").closest("label");
  const find = dialog.querySelector("#diff-find-open");
  let footer = dialog.querySelector(".diff-truncation");
  if (!footer) {
    footer = document.createElement("p");
    footer.className = "diff-truncation";
    page.after(footer);
  }
  let viewed = viewedFiles(""), entries = [], selected, origin, listTop = 0, landingTop, activity = 0;
  let bookmarkOwner, bookmarksOnly = false;
  const noBookmarks = document.createElement("p");
  noBookmarks.textContent = "No bookmarked files.";

  // One star per place a file shows: its list row and its page header.
  function bookmarkButton(entry) {
    const star = document.createElement("button");
    star.dataset.bookmark = "";
    star.setAttribute("aria-label", `Bookmark ${entry.file.path}`);
    star.onclick = () => {
      bookmarks().toggle(entry.file.path);
      paintBookmarks();
    };
    (entry.stars ??= []).push(star);
    return star;
  }
  function paintBookmarks() {
    const marks = bookmarks?.();
    if (!marks) return;
    for (const entry of entries) {
      const on = marks.has(entry.file.path);
      for (const star of entry.stars) {
        star.setAttribute("aria-pressed", String(on));
        star.textContent = on ? "★" : "☆";
      }
      entry.listRow.hidden = bookmarksOnly && !on;
    }
    noBookmarks.hidden = !bookmarksOnly || entries.some(entry => !entry.listRow.hidden);
  }

  function isolatedPath(text) {
    const path = document.createElement("bdi");
    path.textContent = text;
    return path;
  }

  function prepareReader(entry, index) {
    const { row, file } = entry;
    const heading = row.querySelector(".phone-diff h3");
    const fileLabel = heading.firstElementChild;
    // Keep punctuation in order inside the left-truncating header.
    fileLabel.replaceChildren(isolatedPath(fileLabel.textContent));
    const controls = document.createElement("div");
    controls.className = "reader-stepper";
    const header = document.createElement("div");
    header.className = "reader-file-header";
    heading.before(header);
    header.append(heading);
    const body = document.createElement("div");
    body.id = `diff-file-body-${index}`;
    body.dataset.diffFileBody = "";
    while (header.nextSibling) body.append(header.nextSibling);
    header.after(body);
    const placeholder = document.createElement("button");
    placeholder.className = "reader-mount";
    placeholder.textContent = "Show patch";
    placeholder.onclick = () => {
      jump(entry);
    };
    body.append(placeholder);
    entry.mount = () => {
      placeholder.remove();
      entry.renderPatch(body);
    };
    const collapse = document.createElement("button");
    collapse.className = "reader-collapse";
    collapse.setAttribute("aria-controls", body.id);
    collapse.setAttribute("aria-expanded", "true");
    collapse.setAttribute("aria-label", `Collapse ${file.path}`);
    collapse.onclick = () => {
      body.hidden = !body.hidden;
      collapse.setAttribute("aria-expanded", String(!body.hidden));
      collapse.setAttribute("aria-label", `${body.hidden ? "Expand" : "Collapse"} ${file.path}`);
    };
    if (bookmarks?.()) header.append(bookmarkButton(entry));
    header.append(collapse);
    const counts = heading.querySelector("small");
    const additions = document.createElement("span");
    const deletions = document.createElement("span");
    additions.textContent = `+${file.additions}`;
    deletions.textContent = `−${file.deletions}`;
    counts.replaceChildren(additions, " ", deletions);
    counts.hidden = Boolean(file.binary);
    const position = document.createElement("span");
    position.textContent = `${index + 1} of ${entries.length}`;
    const previous = document.createElement("button");
    previous.className = "reader-previous";
    previous.setAttribute("aria-label", "Previous file");
    previous.disabled = index === 0;
    previous.onclick = () => jump(entries[index - 1]);
    const next = document.createElement("button");
    next.className = "reader-next";
    next.setAttribute("aria-label", "Next file");
    next.disabled = index === entries.length - 1;
    // Next marks this file viewed and moves to the next unviewed file.
    next.onclick = () => {
      viewed.set(file);
      paintViewed();
      const target = viewed.next(entries.map(e => e.file), file);
      if (target) jump(entries.find(e => e.file === target));
    };
    controls.append(previous, position, next);
    row.append(controls);
  }

  function paintViewed() {
    for (const { file, viewToggle } of entries) {
      const on = viewed.has(file);
      viewToggle.setAttribute("aria-pressed", String(on));
      viewToggle.parentElement.toggleAttribute("data-viewed", on);
    }
  }

  function finishMenuAction() {
    menu.hidePopover();
    more.focus({ preventScroll: true });
  }
  menu.onchange = finishMenuAction;

  function route(view) {
    if (dialog.dataset.diffRoute !== view) activity++;
    dialog.dataset.diffRoute = view;
    list.hidden = view !== "list";
    page.hidden = view === "list";
    footer.hidden = view === "page" || !footer.textContent;
    back.hidden = !view;
    back.textContent = view === "list" ? "‹ Back" : "‹ Changes";
    back.setAttribute("aria-label", view === "list" ? "Back from changes" : "Back to changed files");
    close.textContent = view === "page" ? "Done" : "Close";
    heading.textContent = title();
    more.hidden = view !== "page";
    menuFind.hidden = view !== "page";
    workingFile.hidden = view !== "page";
    markdown.hidden = true;
    if (view === "page") {
      if (whitespace.parentElement !== menu) menu.append(whitespace);
    } else {
      if (menu.matches(":popover-open")) menu.hidePopover();
      if (whitespace.parentElement === menu) find.before(whitespace);
    }
    onRoute(view);
  }
  function select(entry) {
    if (selected !== entry.file.path) activity++;
    page.querySelector(".reader-current")?.classList.remove("reader-current");
    entry.row.classList.add("reader-current");
    selected = entry.file.path;
    heading.textContent = selected.split("/").at(-1);
    markdown.hidden = !entry.preview;
    markdown.onclick = entry.preview ? () => {
      finishMenuAction();
      entry.preview.click();
    } : null;
    workingFile.hidden = !entry.openWorkingTree;
    workingFile.onclick = entry.openWorkingTree ? () => {
      finishMenuAction();
      entry.openWorkingTree();
    } : null;
  }
  function mount(entry) {
    if (!entry?.mount) return;
    entry.mount();
    delete entry.mount;
    delete entry.renderPatch;
    onMount();
  }
  function position(entry, offset = reviewTop(dialog)) {
    dialog.scrollTop += entry.row.getBoundingClientRect().top - offset;
    landingTop = dialog.scrollTop;
  }
  function jump(entry, focus = true) {
    if (dialog.dataset.diffRoute === "list") {
      listTop = dialog.scrollTop;
      origin = entry.file.path;
    }
    route("page");
    mount(entry);
    select(entry);
    if (focus) back.focus({preventScroll:true});
    position(entry);
  }
  function showList() {
    route("list");
    dialog.scrollTop = listTop;
    (entries.find(e => e.file.path === origin) ?? entries[0])?.open.focus({preventScroll:true});
  }
  const firstVisible = () => {
    const top = reviewTop(dialog);
    return entries.find(e => e.row.getBoundingClientRect().bottom > top + 1);
  };
  dialog.onscroll = () => {
    if (dialog.dataset.diffRoute !== "page" || dialog.scrollTop === landingTop) return;
    const entry = firstVisible();
    if (!entry) return;
    // Keep a lightweight file header in the continuous stream. Build its
    // patch when it becomes the current file, or when a Find match jumps to it.
    const offset = entry.row.getBoundingClientRect().top;
    if (entry.mount) {
      mount(entry);
      position(entry, offset);
    }
    if (entry.file.path !== selected) select(entry);
  };
  function goBack() {
    if (dialog.dataset.diffRoute === "page") {
      onReaderBack();
      showList();
    }
    else onBack();
  }
  back.onclick = goBack;
  dialog.oncancel = event => {
    event.preventDefault();
    goBack();
  };
  function update(result, { view, anchor } = {}) {
    const reading = dialog.dataset.diffRoute === "page";
    list.replaceChildren();
    footer.textContent = result?.truncation ?? "";
    const groups = result?.groups ?? [];
    entries = groups.flatMap(group => group.entries);
    viewed = viewedFiles(scope());
    if (!entries.length) { route(view ?? (result?.groups ? "list" : "")); return; }
    entries.forEach(prepareReader);
    const marks = bookmarks?.();
    if (marks !== bookmarkOwner) { bookmarkOwner = marks; bookmarksOnly = false; }
    if (marks) {
      const filter = document.createElement("button");
      filter.dataset.bookmarkFilter = "";
      filter.textContent = "Bookmarked files";
      filter.setAttribute("aria-pressed", String(bookmarksOnly));
      filter.onclick = () => {
        bookmarksOnly = !bookmarksOnly;
        filter.setAttribute("aria-pressed", String(bookmarksOnly));
        paintBookmarks();
      };
      list.append(filter, noBookmarks);
    }
    for (const group of groups) {
      const section = document.createElement("section");
      section.setAttribute("aria-label", group.title);
      const header = document.createElement("h3");
      header.textContent = group.title;
      section.append(header);
      for (const entry of group.entries) {
        const {file} = entry;
        const row = document.createElement("div");
        row.dataset.listPath = file.path;
        const open = document.createElement("button");
        open.dataset.openDiff = "";
        open.setAttribute("aria-label", `Show diff for ${file.path}`);
        const parts = file.path.split("/");
        const filename = document.createElement("strong");
        filename.textContent = parts.pop();
        const sub = document.createElement("small");
        const location = file.previousPath ? `${file.status === "copied" ? "Copied" : "Renamed"} from ${file.previousPath}` : parts.join("/");
        if (location) sub.append(isolatedPath(location));
        const stats = document.createElement("span");
        stats.className = "diff-list-counts";
        if (file.binary) {
          stats.textContent = "binary";
        } else {
          const added = document.createElement("span");
          added.className = "diff-list-added";
          added.textContent = `+${file.additions}`;
          const removed = document.createElement("span");
          removed.className = "diff-list-removed";
          removed.textContent = `−${file.deletions}`;
          stats.append(added, " ", removed);
        }
        open.append(filename, stats, sub);
        entry.open = open;
        open.onclick = () => jump(entry);
        const viewToggle = document.createElement("button");
        viewToggle.dataset.viewedToggle = "";
        viewToggle.setAttribute("aria-label", `Viewed ${file.path}`);
        viewToggle.onclick = () => {
          viewed.toggle(file);
          paintViewed();
        };
        entry.viewToggle = viewToggle;
        row.append(open, viewToggle);
        if (marks) row.append(bookmarkButton(entry));
        entry.listRow = row;
        section.append(row);
      }
      if (!group.entries.length && group.empty) {
        const empty = document.createElement("p");
        empty.textContent = group.empty;
        section.append(empty);
      }
      list.append(section);
    }
    paintBookmarks();
    paintViewed();
    if (reading) {
      const entry = entries.find(e => e.file.path === (anchor?.path ?? selected)) ?? entries[0];
      jump(entry, false);
      if (entry.file.path === anchor?.path) position(entry, anchor.offset);
    }
    else route("list");
  }
  return {
    update, goBack,
    files: () => entries.flatMap(entry => entry.searchFile ? [entry.searchFile] : []),
    findFile(path) {
      const entry = entries.find(e => e.file.path === path);
      if (entry && (entry.mount || path !== selected)) jump(entry, false);
    },
    guard(file) {
      const token = activity;
      return () => dialog.open && dialog.dataset.diffRoute === "page" && activity === token &&
        entries.some(entry => entry.file === file);
    },
    anchor() {
      const entry = firstVisible();
      const row = dialog.dataset.diffRoute === "page" ? entry?.row :
        [...list.querySelectorAll("[data-list-path]")].find(row => row.getBoundingClientRect().bottom > reviewTop(dialog));
      if (row) return { path: row.dataset.listPath ?? row.dataset.reviewPath, offset: row.getBoundingClientRect().top };
    },
  };
}
