import "./list-folds.css";

export function listFolds(call, draw, notice, refresh) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("folderProjectCollapsed")); } catch {}
  const subheaders = new Set(Array.isArray(saved) ? saved : []);
  let config = {};
  let folders = new Map();
  // A folder can appear under several projects. All its headings share one
  // choice, independent of a project with the same name.
  const changes = { project: new Map(), folder: new Map() };
  let writes = Promise.resolve();
  let settled = writes;

  function watch(snapshot) {
    folders = new Map();
    for (const rows of [...Object.values(snapshot.rows || {}), snapshot.folder_rows || []]) {
      for (const row of rows || []) {
        if (!row.folder) continue;
        if (row.kind === "folder" || (!row.kind && !row.id)) folders.set(row.folder, !!row.collapsed);
        else if (row.hidden) folders.set(row.folder, true);
      }
    }
    if (settled === writes) {
      for (const [name, { on }] of changes.folder) {
        if (folders.get(name) === on) changes.folder.delete(name);
      }
    }
  }

  // Config can start before a click or while its write is in flight. Only
  // a read that started after the last save can retire the local choices.
  function beginConfigRead() {
    const after = settled;
    return value => {
      config = value;
      if (after !== writes) return;
      // Watch can trail Config. Keep masking stale rows until Watch catches
      // up or a later Config shows another device changed the folder.
      for (const [name, { on }] of changes.folder) {
        if (folders.has(name) && folders.get(name) !== on && !!config.folders?.[name]?.collapsed === on) continue;
        changes.folder.delete(name);
      }
      changes.project.clear();
    };
  }

  function emptyFolders(sessions) {
    const used = new Set(sessions.map(s => s.folder));
    return Object.entries(config.folders || {}).filter(([name]) => !used.has(name))
      .sort(([a, x], [b, y]) => (x?.order || Infinity) - (y?.order || Infinity) || (a < b ? -1 : 1))
      .map(([name]) => name);
  }

  const subheaderKey = (folder, project) => `${folder}\0${project}`;
  function collapsed(kind, name, parent) {
    if (kind === "subheader") return subheaders.has(subheaderKey(parent, name));
    const change = changes[kind].get(name);
    if (change) return change.on;
    if (kind === "folder") return folders.get(name) ?? !!config.folders?.[name]?.collapsed;
    return !!config.projects?.[name]?.collapsed;
  }

  function prepare(groups, folderFirst, enabled) {
    return groups.map(({ name, sessions, kind }) => {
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

  function toggle(kind, name, parent) {
    const on = !collapsed(kind, name, parent);
    if (kind === "subheader") {
      const id = subheaderKey(parent, name);
      if (on) subheaders.add(id);
      else subheaders.delete(id);
      localStorage.setItem("folderProjectCollapsed", JSON.stringify([...subheaders]));
      draw();
      return;
    }
    const change = changes[kind].get(name) ?? {};
    change.on = on;
    changes[kind].set(name, change);
    draw();

    // Save in click order, without holding up the list or the Session menu.
    // A refusal only rolls back the latest click on this heading.
    const write = writes = writes.then(async () => {
      try {
        if (kind === "folder") await call("SetFolderCollapsed", { name, on });
        else await call("SetProjectCollapsed", { project: name, on });
        change.saved = on;
      } catch (error) {
        if (change.write === write) {
          if (change.saved === undefined) changes[kind].delete(name);
          else change.on = change.saved;
          draw();
        }
        notice(String(error));
      }
      if (write === writes) {
        settled = write;
        refresh();
      }
    });
    change.write = write;
  }

  return { watch, beginConfigRead, get config() { return config; }, emptyFolders, prepare, toggle };
}
