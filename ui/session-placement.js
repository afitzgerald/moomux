// Interpret the gap in the visible list before looking up the full project order.
function move(slots, from, to) {
  const dragged = slots[from];
  const rest = slots.slice();
  rest.splice(from, 1);
  const at = to > from ? to - 1 : to;
  const above = rest[at - 1], below = rest[at];
  const owner = rest.slice(0, at).findLast(row => row.projectHeader);
  if (owner && owner.project !== dragged.project) return;

  const source = dragged.folder || "";
  const member = (row, folder) => row?.project === dragged.project && (row.folder || "") === folder
    ? row.id : undefined;
  const after = member(above, source), before = member(below, source);
  let folder;
  if (above && !above.id) {
    // Immediately below a header is inside it, even if collapsed.
    folder = above.folder || "";
  } else if (source && after && !before) {
    if (below?.folder === source) return { after };
    const nextLoose = rest.slice(at).find(row => member(row, ""));
    return { folder: "", after, before: nextLoose?.id };
  } else if (!source && (after || before)) {
    return { after, before };
  } else {
    if (!above && !slots.every(row => row.project === dragged.project)) return;
    folder = above?.folder || "";
  }
  if (!folder && above && above.project !== dragged.project) return;
  if (folder !== source) return { folder, after: member(above, folder), before: member(below, folder) };
  if (before) return { before };
  if (!folder && below && !below.id && below.project === dragged.project) {
    const next = rest.slice(at).find(row => row.project === dragged.project && row.id);
    if (next) return { folder: "", before: next.id };
  }
}

// Only group members trade slots. For an unfile, the group is the whole project
// so the row can land on either side of a folder block.
function place(order, group, id, after, before) {
  const members = order.filter(item => group.has(item));
  const from = members.indexOf(id);
  if (from < 0) return;
  members.splice(from, 1);
  const preceding = members.indexOf(after);
  const at = preceding >= 0 ? preceding + 1 : members.indexOf(before);
  if (at < 0 || at === from) return;
  members.splice(at, 0, id);
  let index = 0;
  return order.map(item => group.has(item) ? members[index++] : item);
}

export function sessionPlacement(slots, from, to, snapshot, sortRecentFirst) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || !slots[from]?.id ||
      to < 0 || to > slots.length || to === from || to === from + 1) return;
  const dragged = slots[from];
  const members = snapshot.sessions.filter(s => s.project === dragged.project);
  const session = members.find(s => s.id === dragged.id);
  if (!session || (session.folder || "") !== (dragged.folder || "")) return;
  const gap = move(slots, from, to);
  if (!gap) return;
  const { folder, after, before } = gap;
  let ids;
  if (!sortRecentFirst && (after || before)) {
    const rows = snapshot.rows?.[session.project] ?? members;
    const order = rows.filter(row => row.id).map(row => row.id);
    const all = new Set(members.map(s => s.id));
    if (all.size === members.length && order.length === all.size &&
        new Set(order).size === all.size && order.every(id => all.has(id))) {
      const destination = folder ?? session.folder ?? "";
      const group = folder === "" ? all : new Set(members
        .filter(s => (s.folder || "") === destination).map(s => s.id));
      group.add(session.id);
      ids = place(order, group, session.id, after, before);
    }
  }
  if (folder !== undefined || ids) return { folder, ids };
}
