import "./list-folds.css";

export function listFolds(call, draw, notice, refresh) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("folderProjectCollapsed")); } catch {}
  const subheaders = new Set(Array.isArray(saved) ? saved : []);
  let config = {};
  let folders = new Map();
  let pending = false;
  // A project fold shows at once. Its write and the Config read behind it
  // take a second over a relayed tailnet, so they go out in click order
  // behind the redraw, and Config takes over once the last one settles.
  const projectFolds = new Map();
  let projectWrites = Promise.resolve();

  function watch(snapshot) {
    folders = new Map();
    for (const rows of [...Object.values(snapshot.rows || {}), snapshot.folder_rows || []]) {
      for (const row of rows || []) {
        if (!row.folder) continue;
        if (row.kind === "folder" || (!row.kind && !row.id)) folders.set(row.folder, !!row.collapsed);
        else if (row.hidden) folders.set(row.folder, true);
      }
    }
  }

  function emptyFolders(sessions) {
    const used = new Set(sessions.map(s => s.folder));
    return Object.entries(config.folders || {}).filter(([name]) => !used.has(name))
      .sort(([a, x], [b, y]) => (x?.order || Infinity) - (y?.order || Infinity) || (a < b ? -1 : 1))
      .map(([name]) => name);
  }

  const key = (folder, project) => `${folder}\0${project}`;
  function collapsed(kind, name, parent) {
    if (kind === "subheader") return subheaders.has(key(parent, name));
    if (kind === "folder") return folders.get(name) ?? !!config.folders?.[name]?.collapsed;
    return projectFolds.get(name) ?? !!config.projects?.[name]?.collapsed;
  }

  function prepare(groups, folderFirst, enabled) {
    return groups.map(([name, sessions, kind]) => {
      const folded = enabled && collapsed(kind, name);
      const subkind = folderFirst ? "subheader" : "folder";
      const subgroups = Object.create(null);
      for (const { subgroup } of sessions) {
        if (!subgroup) continue;
        subgroups[subgroup] ??= { count: 0, folded: enabled && collapsed(subkind, subgroup, name) };
        subgroups[subgroup].count++;
      }
      return { name, sessions, kind, folded, subkind, subgroups };
    });
  }

  async function toggle(kind, name, parent, on) {
    if (kind === "subheader") {
      const id = key(parent, name);
      if (on) subheaders.add(id);
      else subheaders.delete(id);
      localStorage.setItem("folderProjectCollapsed", JSON.stringify([...subheaders]));
      draw();
      return;
    }
    if (kind === "project") {
      projectFolds.set(name, on);
      draw();
      const write = projectWrites = projectWrites
        .then(() => call("SetProjectCollapsed", { project: name, on }))
        .catch(error => notice(String(error)));
      await write;
      if (write !== projectWrites) return;
      await refresh();
      // A refused write leaves Config as it was, which reopens or refolds it.
      if (write === projectWrites) { projectFolds.clear(); draw(); }
      return;
    }
    if (pending) return;
    pending = true;
    draw();
    try {
      await call("SetFolderCollapsed", { name, on });
      // Config owns project flags. A Watch tick racing the write may have
      // started a pre-write read; follow it with a fresh one.
      await refresh();
    } catch (error) { notice(String(error)); }
    finally { pending = false; draw(); }
  }

  function disclosure(heading, kind, name, parent, folded, count, disabled) {
    const button = document.createElement("button");
    button.className = "list-disclosure";
    button.dataset.foldKey = JSON.stringify([kind, parent, name]);
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-expanded", String(!folded));
    if (folded) {
      button.dataset.count = count;
      button.setAttribute("aria-description", `${count} ${count === 1 ? "session" : "sessions"} hidden`);
    }
    button.disabled = disabled || (pending && kind !== "subheader");
    button.onclick = () => toggle(kind, name, parent, !folded);
    button.append(...heading.childNodes);
    heading.append(button);
  }
  return { watch, setConfig(value) { config = value; }, get config() { return config; }, emptyFolders, prepare, disclosure,
    get pending() { return pending; } };
}
