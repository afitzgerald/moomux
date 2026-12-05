import { relativeAge } from "./mac-inspector.js";
const laneColors = ["#4484ed", "#6fbf82", "#d4aa54", "#ee796e", "#54b3c1", "#b087df"];
const rowHeight = 26;
const laneWidth = 11;

export function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function shape(tag, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

// The open lanes expect parent IDs. Keep them across pages so the first row
// of a new page continues the branches visible on the previous one.
function graphRow(commit, lanes) {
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
  const middle = rowHeight / 2;
  const x = lane => lane * laneWidth + laneWidth / 2;
  const ink = lane => laneColors[lane % laneColors.length];
  const svg = shape("svg", { width, height: rowHeight, viewBox: `0 0 ${width} ${rowHeight}`,
    "aria-hidden": "true", class: "changes-commit-graph" });
  const line = (from, y1, to, y2, color) => svg.append(shape("line", {
    x1: x(from), y1, x2: x(to), y2, stroke: color, "stroke-width": 1.5,
  }));
  incoming.forEach((hash, i) => {
    if (!hash) return;
    line(i, 0, hash === commit.hash ? column : i, middle, ink(i));
    if (hash === lanes[i]) line(i, middle, i, rowHeight, ink(i));
  });
  for (const to of parents) line(column, middle, to, rowHeight, ink(to));
  svg.append(shape("circle", { cx: x(column), cy: middle, r: 3, fill: ink(column) }));
  return svg;
}

function refChip(raw) {
  const head = raw === "HEAD" || raw.startsWith("HEAD -> ");
  const tag = raw.startsWith("tag: ");
  const name = raw.replace(/^(?:HEAD -> |tag: )/, "").replace(/^refs\/(?:heads|remotes|tags)\//, "");
  const chip = element("span", name, "changes-commit-ref");
  chip.title = name;
  chip.classList.toggle("commit-head", head);
  chip.classList.toggle("commit-tag", tag);
  return chip;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
function commitAge(date) {
  if (!Number.isFinite(+date)) return "";
  return Math.abs(+date - Date.now()) < 30 * 86400000 ? relativeAge(+date, "narrow") : shortDate.format(date);
}

export function installCommitHistory(section, choose) {
  const list = section.querySelector("[data-commits]");
  const detail = section.querySelector("[data-commit-detail]");
  const subject = detail.querySelector("[data-commit-subject]");
  const message = detail.querySelector("[data-commit-message]");
  const metadata = detail.querySelector("[data-commit-metadata]");
  let lanes = [], rows = new Map(), graph = false, current;

  return {
    reset(showGraph) {
      lanes = [];
      rows = new Map();
      graph = showGraph;
      current = undefined;
      list.replaceChildren();
      list.scrollTop = 0;
      detail.hidden = true;
    },
    add(commits) {
      for (const commit of commits) {
        const row = element("button", "", "changes-commit");
        row.dataset.hash = commit.hash;
        row.setAttribute("aria-current", "false");
        const description = element("span", "", "changes-commit-description");
        if (graph) description.append(graphRow(commit, lanes));
        const refs = commit.refs ?? [];
        if (refs.length) {
          const chips = element("span", "", "changes-commit-refs");
          chips.append(...refs.slice(0, 3).map(refChip));
          if (refs.length > 3) {
            const more = element("span", `+${refs.length - 3}`, "changes-commit-ref");
            more.title = refs.slice(3).join(", ");
            chips.append(more);
          }
          description.append(chips);
        }
        const title = element("span", commit.subject || "(No subject)", "changes-commit-title");
        title.title = commit.subject;
        description.append(title);
        const author = element("span", commit.author, "changes-commit-author");
        author.title = commit.author;
        const date = new Date(commit.timestamp ? Number(commit.timestamp) * 1000 : NaN);
        const time = element("span", commitAge(date), "changes-commit-age");
        if (Number.isFinite(+date)) time.title = dateFormat.format(date);
        row.append(description, author, time);
        row.onclick = () => choose(commit);
        rows.set(commit.hash, row);
        list.append(row);
      }
    },
    select(commit) {
      rows.get(current)?.setAttribute("aria-current", "false");
      current = commit.hash;
      rows.get(current)?.setAttribute("aria-current", "true");
      subject.textContent = commit.subject || "(No subject)";
      message.textContent = "";
      message.hidden = true;
      const date = new Date(commit.timestamp ? Number(commit.timestamp) * 1000 : NaN);
      metadata.textContent = [commit.hash.slice(0, 10), commit.author, commit.email,
        Number.isFinite(+date) ? dateFormat.format(date) : "", commit.parents?.length > 1 ? "Merge commit" : "",
      ].filter(Boolean).join(" · ");
      detail.hidden = false;
      detail.scrollTop = 0;
    },
    position(selected) {
      list.scrollTop = 0;
      if (!selected) return;
      const row = rows.get(selected);
      if (!row) return;
      const bottom = row.getBoundingClientRect().bottom;
      const viewport = list.getBoundingClientRect().bottom;
      if (bottom > viewport) list.scrollTop = bottom - viewport;
    },
    message(text) {
      message.textContent = text || "";
      message.hidden = !text;
    },
  };
}

