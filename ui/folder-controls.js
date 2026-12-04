import "./folder-controls.css";
import "./iphone-editing.css";

export function folderControls({ $, mac, state, call, refresh, hideSurface }) {
  const sheet = $("folder-controls"), form = $("folder-form"), input = $("folder-name");
  const close = $("folder-close"), remove = $("folder-confirm-delete"), save = $("folder-save");
  let target, pending = false;
  let completed = new Set();
  function updateSave() {
    if (mac) save.disabled = pending || !input.value.trim();
  }
  function members() {
    return (state().sessions || []).filter(s => s.folder === target.name &&
      (!target.project || s.project === target.project));
  }
  function edit(create) {
    $("folder-title").textContent = create ? "New Folder" : mac ? `Rename “${target.name}”` : `Rename ${target.name}`;
    $("folder-scope").textContent = mac ? "" : create ? "Folders are shared across projects." : "Renames this folder in every project.";
    sheet.toggleAttribute("data-folder-edit", mac);
    $("folder-commands").hidden = true;
    form.hidden = false;
    input.value = create ? "" : target.name;
    save.textContent = create ? "Create" : mac ? "Save" : "Rename folder";
    close.textContent = mac || create ? "Cancel" : "Close";
    updateSave();
    input.focus();
    input.select();
  }
  function open(kind, name, project) {
    if (!state().online || pending || sheet.open) return;
    target = { kind, name, project };
    completed = new Set();
    sheet.removeAttribute("data-folder-edit");
    remove.hidden = true;
    close.textContent = "Close";
    $("folder-error").textContent = "";
    hideSurface(true);
    sheet.showModal();
    if (kind === "project") return edit(true);
    form.hidden = true;
    $("folder-commands").hidden = false;
    $("folder-title").textContent = name;
    $("folder-scope").textContent = `${project ? `Archive actions apply to ${project}` : "Archive actions apply to all projects"}. Rename and delete apply to all projects. Deleting keeps the sessions.`;
    $("folder-rename").focus();
  }
  async function run(action) {
    if (pending || !sheet.open) return;
    if (!state().online) {
      $("folder-error").textContent = "Computer disconnected.";
      return;
    }
    pending = true;
    const controls = sheet.querySelectorAll("input, button");
    controls.forEach(c => { c.disabled = true; });
    $("folder-error").textContent = "";
    try {
      await action();
      sheet.close();
      refresh();
    } catch (error) { $("folder-error").textContent = String(error); }
    finally {
      pending = false;
      controls.forEach(c => { c.disabled = false; });
      updateSave();
    }
  }
  function archive(on) {
    return run(async () => {
      // Swift captures all eligible IDs (not just the rendered rows), then
      // writes serially. Recheck membership after each await, and remember
      // successful writes if a later member is refused before Watch catches up.
      const ids = members().filter(s => !!s.archived !== on).map(s => s.id);
      for (const id of ids) {
        if (!state().online) throw Error("Computer disconnected.");
        const key = JSON.stringify([id, on]);
        if (completed.has(key) || !members().some(s => s.id === id && !!s.archived !== on)) continue;
        await call("SetSessionArchived", { id, on });
        completed.add(key);
      }
    });
  }
  $("folder-rename").onclick = () => edit(false);
  $("folder-archive").onclick = () => archive(true);
  $("folder-unarchive").onclick = () => archive(false);
  const deleteFolder = () => run(() => call("DeleteFolder", { name: target.name }));
  $("folder-delete").onclick = () => {
    const n = (state().sessions || []).filter(s => s.folder === target.name).length;
    $("folder-commands").hidden = true;
    $("folder-title").textContent = `Delete folder “${target.name}”?`;
    $("folder-scope").textContent = `${n ? `${n} session${n === 1 ? "" : "s"} lose${n === 1 ? "s" : ""} this folder` : "No sessions are in it"}, across every project. They are filed back at the top level. No session, worktree or branch is removed.`;
    remove.hidden = false;
    close.textContent = "Cancel";
    close.focus();
  };
  remove.onclick = deleteFolder;
  input.oninput = updateSave;
  form.onsubmit = event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    run(() => target.kind === "project" ? call("CreateFolder", { name }) :
      name === target.name ? undefined : call("RenameFolder", { name: target.name, new_name: name }));
  };
  close.onclick = () => sheet.close();
  sheet.oncancel = event => { if (pending) event.preventDefault(); };
  sheet.addEventListener("close", () => { if (!document.querySelector("dialog[open]")) hideSurface(false); });

  return function header(heading, kind, name, project) {
    if (kind === "subheader") return heading;
    const group = document.createElement("div");
    group.className = "folder-action-header";
    if (mac) group.dataset.kind = kind;
    // Mac and iPhone draw the same folder row: chevron, folder icon, name.
    if (kind === "folder") {
      const disclosure = heading.querySelector(".list-disclosure");
      const icon = document.createElement("span");
      icon.classList.add("folder-icon");
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.append(...disclosure.childNodes);
      disclosure.append(icon, label);
    }
    const more = document.createElement("button");
    // A project header opens New Folder straight away, so it shows that, not a menu glyph.
    more.className = kind === "project" ? "folder-more folder-new" : "folder-more";
    more.textContent = kind === "project" ? "" : "⋯";
    more.setAttribute("aria-haspopup", "dialog");
    more.setAttribute("aria-label", kind === "project" ? "New Folder…" : `Folder actions for ${name}`);
    if (kind === "project") more.title = "New Folder…";
    more.disabled = !state().online;
    more.onclick = () => open(kind, name, project);
    group.oncontextmenu = event => { event.preventDefault(); more.click(); };
    group.append(heading, more);
    return group;
  };
}
