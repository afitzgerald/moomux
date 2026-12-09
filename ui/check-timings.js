import "./check-timings.css";

function duration(start, end) {
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

let tick;
// Tick the displayed clocks between Watch updates without fetching GitHub again.
function updateElapsedTimes() {
  tick = undefined;
  const running = document.querySelectorAll(".check-timings [data-started-at]");
  const now = Date.now();
  for (const time of running) {
    time.textContent = `${duration(Number(time.dataset.startedAt), now)} running`;
  }
  if (running.length) tick = setTimeout(updateElapsedTimes, 1000);
}

export function checkTimings(checks) {
  if (!Array.isArray(checks)) return null;
  const list = document.createElement("ul");
  list.className = "check-timings";
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", "Check times");
  const now = Date.now();
  for (const check of checks) {
    if (!check?.name) continue;
    const start = Date.parse(check.started_at);
    const running = check.completed_at == null;
    const end = running ? now : Date.parse(check.completed_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || (!running && end < start)) continue;
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = check.workflow ? `${check.workflow} / ${check.name}` : check.name;
    const elapsed = document.createElement("span");
    elapsed.className = "check-elapsed";
    elapsed.textContent = duration(start, end);
    if (running) {
      elapsed.dataset.startedAt = start;
      elapsed.append(" running");
      tick ??= setTimeout(updateElapsedTimes, 1000);
    }
    row.append(name, elapsed);
    list.append(row);
  }
  return list.childElementCount ? list : null;
}

// Reuse the list while the checks are unchanged, so a snapshot does not rebuild it or reset its clocks.
export function reuseCheckTimings() {
  let last;
  return checks => {
    if (!Array.isArray(checks)) { last = null; return null; }
    const key = JSON.stringify(checks);
    if (last?.key !== key) last = { key, node: checkTimings(checks) };
    return last.node;
  };
}
