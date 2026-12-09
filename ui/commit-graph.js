const laneColors = ["#4484ed", "#6fbf82", "#d4aa54", "#ee796e", "#54b3c1", "#b087df"];
export const graphRowHeight = 26;
const laneWidth = 11;

// The open lanes expect parent IDs. They carry across the whole list, so the
// first row of a later page continues the branches visible on the previous one.
// Returns one drawing per commit: { width, lines: [{ x1, y1, x2, y2, color }], dot: { cx, cy, color } }.
export function graphRows(commits) {
  const lanes = [];
  return commits.map(commit => {
    const freeLane = () => {
      const index = lanes.indexOf(null);
      return index < 0 ? lanes.length : index;
    };
    const incoming = lanes.slice();
    const waiting = lanes.indexOf(commit.hash);
    const column = waiting < 0 ? freeLane() : waiting;
    lanes.forEach((hash, i) => { if (hash === commit.hash) lanes[i] = null; });
    const parents = (commit.parents || []).map((hash, i) => {
      const existing = lanes.indexOf(hash);
      if (existing >= 0) return existing;
      const destination = i === 0 ? column : freeLane();
      lanes[destination] = hash;
      return destination;
    });
    while (lanes.at(-1) === null) lanes.pop();
    const width = laneWidth * Math.max(column + 1, incoming.length, lanes.length);
    const middle = graphRowHeight / 2;
    const x = lane => lane * laneWidth + laneWidth / 2;
    const ink = lane => laneColors[lane % laneColors.length];
    const lines = [];
    const line = (from, y1, to, y2, color) => lines.push({ x1: x(from), y1, x2: x(to), y2, color });
    incoming.forEach((hash, i) => {
      if (!hash) return;
      line(i, 0, hash === commit.hash ? column : i, middle, ink(i));
      if (hash === lanes[i]) line(i, middle, i, graphRowHeight, ink(i));
    });
    for (const to of parents) line(column, middle, to, graphRowHeight, ink(to));
    return { width, lines, dot: { cx: x(column), cy: middle, color: ink(column) } };
  });
}

export function refName(raw) {
  return raw.replace(/^(?:HEAD -> |tag: )/, "").replace(/^refs\/(?:heads|remotes|tags)\//, "");
}
