// Setup scripts (the core's userscripts) in the project edit form, on every platform.
const events = { "worktree-create": "After create", "worktree-delete": "Before remove" };

export const oldCore = error => /unknown method/i.test(String(error));

const encode = text => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const decode = data => new TextDecoder().decode(Uint8Array.from(atob(data ?? ""), c => c.charCodeAt(0)));

export function installProjectScripts(call, form) {
  const $ = id => document.getElementById(id);
  const field = name => form.elements.namedItem(name);
  const section = $("project-scripts");
  const list = $("project-script-list");
  const editor = $("project-script-editor");
  const add = $("project-script-add");
  const status = $("project-script-status");
  let project, editing, generation = 0, busy = false;

  function closeEditor() {
    editing = null;
    editor.hidden = true;
    add.hidden = false;
  }
  function openEditor(script, body = "") {
    editing = script;
    field("script_name").value = script?.name ?? "";
    field("script_event").value = script?.event ?? "worktree-create";
    field("script_scope").value = script && !script.project ? "" : "project";
    for (const name of ["script_name", "script_event", "script_scope"]) field(name).disabled = !!script;
    field("script_body").value = body || (script ? "" : "#!/bin/sh\n");
    editor.hidden = false;
    add.hidden = true;
    (script ? field("script_body") : field("script_name")).focus();
  }
  function args(script) {
    return { project: script.project || "", event: script.event, name: script.name };
  }
  async function run(work, done) {
    if (busy) return;
    busy = true;
    for (const control of section.querySelectorAll("button, input, select, textarea")) control.disabled = true;
    const request = generation;
    status.textContent = "";
    try {
      await work();
      if (request === generation && done) status.textContent = done;
    } catch (error) {
      if (request === generation) status.textContent = String(error);
    } finally {
      busy = false;
      if (request === generation) await load(request);
    }
  }
  function row(script) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = script.name;
    const detail = document.createElement("small");
    detail.textContent = [events[script.event], script.project ? "" : "All projects",
      script.executable ? "" : "Not executable"].filter(Boolean).join(" · ");
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", `Edit ${script.name}`);
    edit.onclick = () => run(async () => {
      const { data } = await call("ReadUserscript", args(script));
      openEditor(script, decode(data));
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${script.name}`);
    // A second tap confirms, since a phone has no undo for this.
    remove.onclick = () => {
      if (remove.dataset.confirm !== "true") {
        remove.dataset.confirm = "true";
        remove.textContent = "Confirm Remove";
        remove.setAttribute("aria-label", `Confirm removing ${script.name}`);
        return;
      }
      run(() => call("DeleteUserscript", args(script)), `${script.name} removed.`);
    };
    item.append(label, detail, edit, remove);
    return item;
  }
  async function load(request = generation) {
    const scripts = (await call("ListUserscripts", { project }))?.userscripts || [];
    if (request !== generation) return;
    list.replaceChildren(...scripts.map(row));
    if (!scripts.length) {
      const empty = document.createElement("li");
      empty.className = "project-scripts-empty";
      empty.textContent = "No setup scripts.";
      list.append(empty);
    }
    for (const control of section.querySelectorAll("button, select, input, textarea")) control.disabled = false;
    if (editing) for (const name of ["script_name", "script_event", "script_scope"]) field(name).disabled = true;
  }

  add.onclick = () => openEditor(null);
  $("project-script-cancel").onclick = () => { closeEditor(); status.textContent = ""; };
  field("script_name").addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
  $("project-script-save").onclick = () => {
    const script = editing ?? {
      name: field("script_name").value.trim(),
      event: field("script_event").value,
      project: field("script_scope").value && project,
    };
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(script.name)) {
      status.textContent = "Name the script with letters, digits, '.', '_' or '-'.";
      return;
    }
    run(async () => {
      await call("WriteUserscript", { ...args(script), data: encode(field("script_body").value) });
      closeEditor();
    }, `${script.name} saved.`);
  };

  return {
    // Resolves whether this core has the script methods (and RenameProject with them).
    async open(name, show = true) {
      const request = ++generation;
      project = name;
      closeEditor();
      section.hidden = true;
      status.textContent = "";
      list.replaceChildren();
      try {
        await load(request);
      } catch (error) {
        if (request !== generation || oldCore(error)) return false;
        status.textContent = `Setup scripts unavailable: ${error}`;
      }
      if (request === generation) section.hidden = !show;
      return request === generation;
    },
    close() { generation++; closeEditor(); section.hidden = true; },
    get busy() { return busy; },
  };
}
