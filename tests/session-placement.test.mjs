import assert from "node:assert/strict";
import test from "node:test";
import { sessionPlacement } from "../ui/session-placement.js";

const row = (id, folder = "", project = "p") => ({ id, folder, project });
const project = name => ({ project: name, projectHeader: true, folder: "" });
const folder = (name, owner = "p") => row(undefined, name, owner);
const a = row("a"), b = row("b"), c = row("c");
const x = row("x", "F"), y = row("y", "F"), z = row("z", "F");
const snap = (...rows) => ({ sessions: rows.filter(r => r.id), rows: { p: rows.filter(r => r.project === "p") } });

test("visible loose siblings trade full-project slots; prefer the anchor above the gap", () => {
  const hidden = { ...row("hidden"), archived: true };
  const slots = [project("p"), a, b, c];
  const snapshot = snap(a, folder("F"), x, hidden, b, c);
  snapshot.sessions.reverse(); // Layout order comes from rows, not the store.
  assert.deepEqual(sessionPlacement(slots, 3, 2, snapshot, false),
    { folder: undefined, ids: ["a", "x", "c", "hidden", "b"] });
  assert.deepEqual(snapshot.rows.p.map(r => r.id), ["a", undefined, "x", "hidden", "b", "c"]);
  assert.equal(slots[3], c);
});

test("inside a folder, place before the same-project sibling below", () => {
  const slots = [folder("F", ""), x, y, z];
  assert.deepEqual(sessionPlacement(slots, 1, 3, snap(x, y, z)),
    { folder: undefined, ids: ["y", "x", "z"] });
});

test("filing between members orders only the destination group", () => {
  const slots = [project("p"), a, folder("F"), x, y];
  const snapshot = snap(a, b, x, y);
  assert.deepEqual(sessionPlacement(slots, 1, 4, snapshot),
    { folder: "F", ids: ["x", "b", "a", "y"] });
  assert.deepEqual(sessionPlacement(slots, 1, 4, snapshot, true), { folder: "F", ids: undefined });
  assert.equal(sessionPlacement([a, b, c], 0, 3, snap(a, b, c), true), undefined);
});

test("a collapsed folder above the gap wins over a loose sibling below", () => {
  assert.deepEqual(sessionPlacement([a, folder("F"), b], 0, 2, snap(a, x, b)),
    { folder: "F", ids: undefined });
});

test("after the final visible folder member, unfile using full-project insertion", () => {
  const slots = [project("p"), folder("F"), x, y, a];
  assert.deepEqual(sessionPlacement(slots, 2, 4, snap(x, y, z, a)),
    { folder: "", ids: ["y", "x", "z", "a"] });
});

test("the gap before a leading folder uses its first session as the anchor", () => {
  assert.deepEqual(sessionPlacement([project("p"), folder("F"), x, a], 3, 1, snap(x, a)),
    { folder: "", ids: ["a", "x"] });
});

test("the next project subheader in the same folder ends the group without unfiling", () => {
  const slots = [folder("F", ""), folder("F"), x, y, folder("F", "q"), row("other", "F", "q")];
  assert.deepEqual(sessionPlacement(slots, 2, 4, snap(x, y, slots[5])),
    { folder: undefined, ids: ["y", "x"] });
});

test("foreign project sections and the top of the folder-first list refuse the drop", () => {
  const other = row("other", "F", "q");
  assert.equal(sessionPlacement([a, project("q"), folder("F", "q"), other], 0, 3, snap(a, other)), undefined);
  assert.equal(sessionPlacement([folder("F", ""), other, x], 2, 0, snap(other, x)), undefined);
  assert.deepEqual(sessionPlacement([a, folder("F", ""), other], 0, 3, snap(a, other)),
    { folder: "F", ids: undefined });
});

test("never send partial orders, duplicates or foreign ids", () => {
  const slots = [a, b, c];
  for (const layout of [[a, b], [a, b, b], [a, b, row("foreign")]]) {
    assert.equal(sessionPlacement(slots, 0, 3, { sessions: slots, rows: { p: layout } }), undefined);
  }
  assert.deepEqual(sessionPlacement(slots, 0, 3, { sessions: slots }),
    { folder: undefined, ids: ["b", "c", "a"] });
});

test("invalid anchors never become splice indexes; use a surviving second anchor", () => {
  const slots = [a, b, c, row("d")];
  assert.equal(sessionPlacement(slots, 0, 4, snap(a, b, c)), undefined);
  assert.deepEqual(sessionPlacement(slots, 0, 3, snap(a, b, slots[3])),
    { folder: undefined, ids: ["b", "a", "d"] });
});

test("invalid indices, headers, missing sources and unchanged gaps do nothing", () => {
  const slots = [project("p"), a, b];
  for (const [from, to] of [[0, 3], [1, 1], [1, 2], [-1, 2], [3, 0], [1, -1], [1, 4], [1, 0.5]]) {
    assert.equal(sessionPlacement(slots, from, to, snap(a, b)), undefined);
  }
  assert.equal(sessionPlacement(slots, 1, 3, snap(b)), undefined);
  assert.equal(sessionPlacement(slots, 1, 3, snap(row("a", "F"), b)), undefined);
});
