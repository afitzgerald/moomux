// Charts that chart tools draw in the terminal, drawn here from the call's
// own data: easel's CSV as lines, Datadog's tables as bars.
const NS = "http://www.w3.org/2000/svg";
const colors = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#b07aa1"];

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}
function svg(tag, attrs, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}
const number = v => typeof v === "number" ? v : Number(v);
const format = v => Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1);

function box(title) {
  const d = el("div", "chat-chart");
  if (title) d.append(el("p", "chat-chart-title", title));
  return d;
}

function bars(title, items) {
  const d = box(title);
  const max = Math.max(...items.map(i => i.value), 0) || 1;
  for (const { label, value } of items) {
    const row = el("div", "chat-bar");
    const fill = el("span", "chat-bar-fill");
    fill.style.width = `${Math.max(0, value) / max * 100}%`;
    row.append(el("span", "chat-bar-label", label), fill, el("span", "chat-bar-value", format(value)));
    d.append(row);
  }
  return d;
}

// easel: { title, data: CSV, x, y: [cols], by: [cols], unit, marks: [{ at, label }] }.
// ponytail: CSV split on commas, no quoted fields.
function easel(a) {
  if (typeof a?.data !== "string") return null;
  const [head, ...rows] = a.data.trim().split("\n").map(line => line.split(","));
  const col = name => head.indexOf(name);
  const list = v => (Array.isArray(v) ? v : v ? [v] : []).map(col).filter(i => i >= 0);
  const xi = col(a.x ?? head[0]);
  const ys = list(a.y).length ? list(a.y) : [head.length - 1];
  const by = list(a.by);
  if (xi < 0 || !rows.length) return null;
  const time = rows.every(r => !Number.isNaN(Date.parse(r[xi])) && Number.isNaN(Number(r[xi])));
  const xv = r => time ? Date.parse(r[xi]) : Number(r[xi]);
  if (!time && rows.some(r => Number.isNaN(xv(r))))
    return bars(a.title, rows.map(r => ({ label: r[xi], value: number(r[ys[0]]) })));
  const series = new Map();
  for (const r of rows) for (const yi of ys) {
    const key = [...by.map(i => r[i]), ys.length > 1 ? head[yi] : ""].filter(Boolean).join(" · ") || head[yi];
    if (!series.has(key)) series.set(key, []);
    series.get(key).push([xv(r), number(r[yi])]);
  }
  const points = [...series.values()].flat();
  const [x0, x1] = [Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[0]))];
  const [y0, y1] = [Math.min(0, ...points.map(p => p[1])), Math.max(...points.map(p => p[1]))];
  const W = 600, H = 200, L = 48, B = 20;
  const px = x => L + (x - x0) / ((x1 - x0) || 1) * (W - L - 8);
  const py = y => 8 + (1 - (y - y0) / ((y1 - y0) || 1)) * (H - B - 8);
  const xLabel = x => time ? new Date(x).toISOString().slice(5, 16).replace("T", " ") : format(x);
  const unit = a.unit ? ` ${a.unit}` : "";
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": a.title || "Chart" });
  chart.append(
    svg("line", { x1: L, y1: H - B, x2: W - 8, y2: H - B, class: "chat-axis" }),
    svg("text", { x: L - 6, y: py(y1) + 4, "text-anchor": "end" }, format(y1) + unit),
    svg("text", { x: L - 6, y: py(y0) + 4, "text-anchor": "end" }, format(y0) + unit),
    svg("text", { x: L, y: H - 4 }, xLabel(x0)),
    svg("text", { x: W - 8, y: H - 4, "text-anchor": "end" }, xLabel(x1)));
  for (const m of Array.isArray(a.marks) ? a.marks : []) {
    const x = time ? Date.parse(m?.at) : Number(m?.at);
    if (Number.isNaN(x)) continue;
    chart.append(svg("line", { x1: px(x), y1: 8, x2: px(x), y2: H - B, class: "chat-mark" }),
      svg("text", { x: px(x) + 4, y: 18 }, m.label || ""));
  }
  const legend = el("p", "chat-chart-legend");
  [...series].forEach(([name, pts], i) => {
    pts.sort((p, q) => p[0] - q[0]);
    const color = colors[i % colors.length];
    chart.append(svg("polyline", { fill: "none", stroke: color, "stroke-width": 2, points: pts.map(([x, y]) => `${px(x)},${py(y)}`).join(" ") }));
    const key = el("span", "", name);
    key.style.setProperty("--key", color);
    legend.append(key);
  });
  const d = box(a.title);
  d.append(chart, legend);
  return d;
}

// Datadog visualize_tabular_data: { title, tabular_data: { headers, rows } }.
// Every kind (toplist, treemap, pie) draws as bars of its last number column.
function table(a) {
  const rows = a?.tabular_data?.rows;
  if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0])) return null;
  const vi = rows[0].findLastIndex(v => typeof v === "number");
  if (vi < 0) return null;
  const items = rows.map(r => ({ label: r.filter((_, i) => i !== vi).join(" · "), value: number(r[vi]) }));
  return bars(a.title, items.sort((p, q) => q.value - p.value).slice(0, 12));
}

export function chartFor(tool, args) {
  if (tool === "mcp__easel__chart") return easel(args);
  if (/__visualize_tabular_data$/.test(tool || "")) return table(args);
  return null;
}
