// Watch has no project inventory. Only ask Config when an empty snapshot
// makes that distinction visible; ignore replies from an earlier connection.
// `addProject` is set on the Mac, which can open Settings; the phone cannot.
export function sessionListState(element, readConfig, redraw, addProject) {
  let lookup;
  let checkedAt = 0;
  let noProjects = false;

  function show(message, button = false) {
    element.hidden = !message;
    const key = `${message}\0${button}`;
    if (element.dataset.shown === key) return;
    element.dataset.shown = key;
    if (!button) {
      element.textContent = message;
      return;
    }
    // Swift's "No projects yet" empty state: one action that gets you out of it.
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Add a project…";
    add.onclick = addProject;
    element.replaceChildren(message, document.createElement("br"), add);
  }

  return ({ online, failed, sessionCount, hasRows, query, archived }) => {
    if (!online || sessionCount) {
      lookup = undefined;
      checkedAt = 0;
      noProjects = false;
    }
    if (!online) return show(failed && hasRows ? "Showing last known sessions." : "");
    if (hasRows) return show("");
    if (sessionCount && query) return show("No matching sessions.");
    if (sessionCount) return show(archived ? "No archived sessions." : "No active sessions.");
    if (!noProjects) show("No sessions.");
    else if (addProject) show("No projects yet. A project is a repo moomux cuts session worktrees from.", true);
    else show("No projects yet. Add a project in Moomux on your Mac.");
    if (lookup || Date.now() - checkedAt < 30000) return;
    checkedAt = Date.now();
    const pending = readConfig();
    lookup = pending;
    pending.then(reply => {
      if (lookup !== pending) return;
      const projects = reply?.cfg?.projects;
      noProjects = projects != null && typeof projects === "object" && !Array.isArray(projects) &&
        Object.keys(projects).length === 0;
      redraw();
    }).catch(() => {
      if (lookup !== pending) return;
      noProjects = false;
      redraw();
    }).finally(() => {
      if (lookup === pending) lookup = undefined;
    });
  };
}
