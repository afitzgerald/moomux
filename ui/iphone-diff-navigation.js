// The list and the continuous file page share the same review entries.
// Navigation does not fetch another patch.
export function reviewTop(dialog) {
  return dialog.dataset.diffRoute === "page" ? dialog.querySelector("#diff-heading").getBoundingClientRect().bottom
    : dialog.getBoundingClientRect().top;
}

export function installPhoneDiffNavigation(dialog, name, onPageReady) {
  const list = dialog.querySelector("#diff-list");
  const page = dialog.querySelector("#changed-files");
  const back = dialog.querySelector("#diff-back");
  const heading = dialog.querySelector("#diff-heading h2");
  const close = dialog.querySelector("[data-close]");
  const more = dialog.querySelector("#diff-reader-more");
  const menu = dialog.querySelector("#diff-reader-menu");
  const markdown = dialog.querySelector("#diff-reader-markdown");
  const whitespace = dialog.querySelector("#diff-whitespace").closest("label");
  const find = dialog.querySelector("#diff-find-open");
  let footer = dialog.querySelector(".diff-truncation");
  if (!footer) {
    footer = document.createElement("p");
    footer.className = "diff-truncation";
    page.after(footer);
  }
  let entries = [], selected, origin, listTop = 0;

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
    next.onclick = () => jump(entries[index + 1]);
    controls.append(previous, position, next);
    row.append(controls);
  }

  function finishMenuAction() {
    menu.hidePopover();
    more.focus({ preventScroll: true });
  }
  menu.onchange = finishMenuAction;

  function route(view) {
    dialog.dataset.diffRoute = view;
    list.hidden = view !== "list";
    page.hidden = view === "list";
    footer.hidden = view === "page" || !footer.textContent;
    back.hidden = !view;
    back.textContent = view === "list" ? "‹ Back" : "‹ Changes";
    back.setAttribute("aria-label", view === "list" ? "Back from changes" : "Back to changed files");
    close.textContent = view === "page" ? "Done" : "Close";
    heading.textContent = view === "list" ? name : "Changes";
    more.hidden = view !== "page";
    if (view === "page") {
      if (whitespace.parentElement !== menu) menu.append(whitespace);
    } else {
      if (menu.matches(":popover-open")) menu.hidePopover();
      if (whitespace.parentElement === menu) find.before(whitespace);
    }
  }
  function select(entry) {
    page.querySelector(".reader-current")?.classList.remove("reader-current");
    entry.row.classList.add("reader-current");
    selected = entry.file.path;
    heading.textContent = selected.split("/").at(-1);
    markdown.hidden = !entry.preview;
    markdown.onclick = entry.preview ? () => {
      finishMenuAction();
      entry.preview.click();
    } : null;
  }
  function jump(entry) {
    if (dialog.dataset.diffRoute === "list") {
      listTop = dialog.scrollTop;
      origin = entry.file.path;
    }
    route("page");
    if (entries[0]?.renderPatch) {
      entries.forEach((file, index) => {
        file.renderPatch();
        delete file.renderPatch;
        prepareReader(file, index);
      });
      onPageReady();
    }
    select(entry);
    back.focus({preventScroll:true});
    dialog.scrollTop += entry.row.getBoundingClientRect().top - reviewTop(dialog);
  }
  function showList() {
    route("list");
    dialog.scrollTop = listTop;
    (entries.find(e => e.file.path === origin) ?? entries[0])?.open.focus({preventScroll:true});
  }
  dialog.onscroll = () => {
    if (dialog.dataset.diffRoute !== "page") return;
    const top = reviewTop(dialog);
    const entry = entries.find(e => e.row.getBoundingClientRect().bottom > top + 1);
    if (entry && entry.file.path !== selected) select(entry);
  };
  back.onclick = () => dialog.dataset.diffRoute === "list" ? close.click() : showList();
  dialog.oncancel = event => {
    event.preventDefault();
    if (dialog.dataset.diffRoute === "page") showList();
    else close.click();
  };
  route("");
  return function update(result) {
    const reading = dialog.dataset.diffRoute === "page";
    list.replaceChildren();
    footer.textContent = result?.truncation ?? "";
    const groups = result?.groups ?? [];
    entries = groups.flatMap(group => group.entries);
    if (!entries.length) { route(result?.groups ? "list" : ""); return; }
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
        row.append(open);
        section.append(row);
      }
      if (!group.entries.length && group.empty) {
        const empty = document.createElement("p");
        empty.textContent = group.empty;
        section.append(empty);
      }
      list.append(section);
    }
    if (reading) jump(entries.find(e => e.file.path === selected) ?? entries[0]);
    else route("list");
  };
}
