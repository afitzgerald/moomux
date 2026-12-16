// Both layouts arrive in display order. Filter their session IDs without
// moving pins or leaving behind headers whose members were all filtered out.
export function sessionGroups(projects, projectRows, folderRows, emptyFolders = [], showFolderProjects = false) {
  if (!folderRows) {
    return [...projects].map(([project, sessions]) => {
      const layout = projectRows?.[project];
      if (!Array.isArray(layout)) return { name: project, sessions, kind: "project" };
      const byId = new Map(sessions.map(session => [session.id, session]));
      const ordered = [];
      for (const row of layout) {
        const session = byId.get(row.id);
        if (session) ordered.push({ ...session, subgroup: row.folder || "" });
      }
      return { name: project, sessions: ordered, kind: "project" };
    });
  }

  const byId = new Map();
  for (const sessions of projects.values()) {
    for (const session of sessions) byId.set(session.id, session);
  }
  const groups = [];
  let previousFolder, previousHeading;
  for (const row of folderRows) {
    if (row.kind !== "session") continue;
    const session = byId.get(row.id);
    if (!session) continue;
    const folder = row.folder || "";
    const heading = folder || row.project;
    if (folder !== previousFolder || heading !== previousHeading) {
      groups.push({ name: heading, sessions: [], kind: folder ? "folder" : "project" });
      previousFolder = folder;
      previousHeading = heading;
    }
    groups.at(-1).sessions.push({ ...session, subgroup: folder && showFolderProjects ? row.project : "" });
  }
  const loose = groups.findIndex(group => group.kind === "project");
  groups.splice(loose < 0 ? groups.length : loose, 0, ...emptyFolders.map(name => ({ name, sessions: [], kind: "folder" })));
  return groups;
}
