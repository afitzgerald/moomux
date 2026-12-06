import "./mac-projects.css";
import { orderedProjectNames } from "./mac-project-drag.js";
import { installProjectScripts } from "./project-scripts.js";

export function installProjectSettings(call, refresh, chooseFolder) {
  const $ = id => document.getElementById(id);
  const picker = $("settings-project");
  const dialog = $("project-sheet");
  const form = $("project-form");
  const field = name => form.elements.namedItem(name);
  const message = $("project-message");
  const fields = $("project-fields");
  const options = $("project-options");
  const choose = $("project-choose");
  const movers = [[ $("project-up"), -1 ], [ $("project-down"), 1 ]];
  choose.hidden = !chooseFolder;
  let opening, picking = false;
  let projects, names = [], mode, target, original, pending, busy = false, reselect;
  const scripts = installProjectScripts(call, form);
  const selectedName = () => picker.querySelector("input:checked")?.value;

  function buttons() {
    $("project-add").disabled = busy;
    $("project-edit").disabled = $("project-remove").disabled = busy || !selectedName();
    const index = names.indexOf(selectedName());
    for (const [button, delta] of movers) {
      button.disabled = busy || index < 0 || index + delta < 0 || index + delta >= names.length;
    }
  }
  picker.onchange = buttons;
  for (const [button, delta] of movers) button.onclick = async () => {
    const name = selectedName();
    const order = names;
    busy = true;
    buttons();
    const status = $("project-status");
    status.textContent = "";
    try {
      const { cfg } = await call("Config");
      if (!projects || JSON.stringify(orderedProjectNames(cfg)) !== JSON.stringify(order)) {
        throw Error("Project order changed. Review the current order before moving it.");
      }
      await call("MoveProject", { name, delta });
    } catch (error) {
      status.textContent = String(error);
    } finally {
      try { await refresh(); } finally { busy = false; buttons(); }
    }
  };
  function show(modeName, text = "") {
    mode = modeName;
    dialog.dataset.mode = mode;
    const editing = mode === "add" || mode === "edit";
    fields.hidden = fields.disabled = !editing;
    $("project-submit").hidden = !editing;
    $("project-submit").textContent = mode === "add" ? "Add" : "Save";
    $("project-confirm-remove").hidden = mode !== "remove";
    $("project-init").hidden = $("project-plain").hidden = mode !== "choose";
    $("project-title").textContent = { add: "Add project", edit: `Edit ${target}`,
      choose: "Path is not a git repository", remove: `Remove ${target}?` }[mode];
    message.textContent = text;
  }
  function open(modeName) {
    if (!projects || busy || dialog.open) return;
    target = modeName === "add" ? "" : selectedName();
    if (modeName !== "add" && !Object.hasOwn(projects, target)) return;
    original = target ? projects[target] : {};
    opening = {};
    pending = null;
    $("project-status").textContent = "";
    form.reset();
    options.open = false;
    field("name").value = target;
    field("name").disabled = modeName !== "add";
    for (const key of ["repo", "base_branch", "branch_prefix", "emoji"]) field(key).value = original[key] || "";
    for (const key of ["no_worktree", "dangerous"]) field(key).checked = !!original[key];
    fields.querySelectorAll("[data-git-project]").forEach(element => {
      element.hidden = original.kind === "plain";
    });
    scripts.close();
    // Renaming and setup scripts need a core with the userscript methods; older cores hide both.
    if (modeName === "edit") {
      const current = opening;
      scripts.open(target, original.kind !== "plain").then(supported => {
        if (supported && current === opening && dialog.open && mode === "edit" && !busy) field("name").disabled = false;
      });
    }
    show(modeName, modeName === "remove" ? `Remove “${target}” (${original.repo}) from the core configuration? Files stay on disk. Projects with sessions cannot be removed.` : "");
    dialog.showModal();
    if (modeName === "remove") $("project-cancel").focus();
  }
  $("project-add").onclick = () => open("add");
  $("project-edit").onclick = () => open("edit");
  $("project-remove").onclick = () => open("remove");
  $("project-cancel").onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener("cancel", event => { if (busy || scripts.busy) event.preventDefault(); });
  dialog.addEventListener("close", () => scripts.close());
  choose.onclick = async () => {
    if (!chooseFolder || picking || busy || !dialog.open) return;
    const current = opening;
    picking = choose.disabled = true;
    try {
      const path = await chooseFolder();
      if (path && dialog.open && current === opening) {
        field("repo").value = path;
        message.textContent = "";
      }
    } catch (error) {
      if (dialog.open && current === opening) message.textContent = String(error);
    } finally {
      picking = choose.disabled = false;
      if (dialog.open && current === opening) field("repo").focus();
    }
  };

  async function mutate(method, args, renameFrom) {
    if (busy || !dialog.open || !projects) return;
    busy = true;
    buttons();
    fields.disabled = true;
    const actions = form.querySelectorAll("button");
    for (const btn of actions) btn.disabled = true;
    try {
      // UpdateProject replaces the entire record. Don't overwrite edits made
      // since this sheet opened or confirm removal of a changed project.
      const { cfg } = await call("Config");
      if (!projects || !dialog.open) return;
      const latest = cfg?.projects || {};
      if (!cfg || (target ? JSON.stringify(latest[target]) !== JSON.stringify(original) :
          Object.hasOwn(latest, args.name))) throw Error("Project configuration changed. Reopen the project to review it.");
      if (renameFrom) {
        if (Object.hasOwn(latest, args.name)) throw Error("That project name already exists.");
        await call("RenameProject", { name: renameFrom, new_name: args.name });
        reselect = args.name;
      }
      const reply = await call(method, args);
      if (!dialog.open) return;
      if (method === "AddProject" && reply?.code === "not_git_repo") {
        pending = args;
        show("choose", `${args.proj.repo}: initialize Git here and create an empty first commit, or use the folder directly without branches or worktrees.`);
        return;
      }
      dialog.close();
      $("project-status").textContent = `${args.name}: ${method === "RemoveProject" ? "removed from configuration" : "saved"}.`;
      await refresh();
    } catch (error) {
      // A lost reply can follow a successful write. Refresh rather than
      // offering an immediate replay, especially for git initialization.
      if (!dialog.open) return;
      dialog.close();
      $("project-status").textContent = `${args.name}: ${error}`;
      await refresh();
    } finally {
      busy = false;
      for (const btn of actions) btn.disabled = false;
      fields.disabled = fields.hidden;
      buttons();
      if (dialog.open && mode === "choose") $("project-cancel").focus();
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (busy || picking || !dialog.open || !["add", "edit"].includes(mode)) return;
    const repo = field("repo").value.trim();
    const folder = repo.replace(/\/+$/, "").split("/").at(-1);
    const typed = field("name").value.trim();
    const name = target ? (field("name").disabled ? target : typed)
      : typed || ([".", "..", "~"].includes(folder) ? "" : folder.replace(/\s+/g, "-"));
    if (!repo || !name || /[\s/\\]/.test(name)) {
      message.textContent = "Enter a repo path and a project name without whitespace or slashes.";
      return;
    }
    if (name !== target && Object.hasOwn(projects, name)) {
      message.textContent = "That project name already exists.";
      return;
    }
    const proj = { ...original, repo };
    for (const key of ["emoji", "base_branch", "branch_prefix"]) {
      const value = field(key).value.trim();
      if (value) proj[key] = value;
      else delete proj[key];
    }
    for (const key of ["dangerous", "no_worktree"]) proj[key] = field(key).checked;
    mutate(target ? "UpdateProject" : "AddProject", { name, proj }, target && name !== target ? target : undefined);
  };
  $("project-confirm-remove").onclick = () => { if (mode === "remove") mutate("RemoveProject", { name: target }); };
  $("project-init").onclick = () => { if (mode === "choose") mutate("InitProjectAndAdd", pending); };
  $("project-plain").onclick = () => { if (mode === "choose") mutate("AddPlainProject", pending); };
  return (cfg, configuredEmoji = {}) => {
    projects = cfg ? cfg.projects || {} : null;
    $("project-settings").hidden = !projects;
    if (!projects && dialog.open) dialog.close();
    const previous = reselect ?? selectedName();
    reselect = undefined;
    names = orderedProjectNames(cfg);
    picker.replaceChildren(...names.map(name => {
      const project = projects[name];
      const row = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "settings-project-choice";
      radio.value = name;
      radio.checked = name === previous;
      radio.setAttribute("aria-label", name);
      const emoji = document.createElement("span");
      emoji.setAttribute("aria-hidden", "true");
      emoji.textContent = project.emoji || configuredEmoji[name] || "";
      const info = document.createElement("span");
      info.textContent = name;
      const flags = [project.kind === "plain" ? "plain" : project.no_worktree ? "no worktree" : "",
        project.dangerous ? "⚠ dangerous" : ""].filter(Boolean);
      if (flags.length) {
        const badge = document.createElement("small");
        badge.textContent = `  ${flags.join(" · ")}`;
        info.append(badge);
      }
      const repo = document.createElement("small");
      repo.className = "project-path";
      repo.textContent = project.repo || "";
      info.append(repo);
      row.append(radio, emoji, info);
      return row;
    }));
    buttons();
  };
}
