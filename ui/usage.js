import "./usage.css";

const install = "brew install afitzgerald/agent-usage/agent-usage && brew services start agent-usage";
const setupAdvice = new Map([
  ["not_installed", ["Not set up. Claude usage comes from agent-usage, a separate tool — install it on the Mac running moomux serve and allow Keychain access when asked.", install]],
  ["unreadable", ["agent-usage's file can't be read. Its log is ~/Library/Logs/agent-usage.log."]],
  ["unsupported", ["agent-usage and moomux disagree on the file's format. Update both.", "brew upgrade agent-usage moomux"]],
  ["no_claude", ["agent-usage is running but has no Claude quota yet. Sign in to Claude Code on that Mac and give it five minutes."]],
]);

function countdown(end, now) {
  if (!(end > now)) return "";
  const minutes = Math.ceil((end - now) / 60000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `resets in ${hours}h ${minutes % 60}m` : `resets in ${minutes}m`;
}

function bankedResets(r) {
  if (!r || !Number.isInteger(r.available_count) ||
      (r.redeemable_count != null && !Number.isInteger(r.redeemable_count)) ||
      (r.cooldown_until != null && typeof r.cooldown_until !== "string")) return;
  const grants = r.grants ?? [];
  if (!Array.isArray(grants) || grants.some(g => !g || typeof g.name !== "string" || !Number.isInteger(g.count) ||
      (g.is_redeemable != null && typeof g.is_redeemable !== "boolean") ||
      (g.expires_at != null && typeof g.expires_at !== "string") ||
      (g.windows != null && (!Array.isArray(g.windows) || g.windows.some(w => typeof w !== "string"))))) return;
  const date = stamp => Number.isFinite(Date.parse(stamp))
    ? new Date(stamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : stamp;
  const count = r.available_count;
  const summary = `${count} ${count === 1 ? "reset" : "resets"}` +
    (r.redeemable_count == null ? "" : ` (${r.redeemable_count} ready)`);
  const lines = [`Banked resets · ${summary}`];
  if (r.cooldown_until) lines.push(`Cooldown until ${date(r.cooldown_until)}`);
  for (const g of grants) {
    const parts = [`${g.name} × ${g.count}`];
    if (g.is_redeemable != null) parts.push(g.is_redeemable ? "ready" : "unavailable");
    if (g.expires_at) parts.push(`expires ${date(g.expires_at)}`);
    if (g.windows?.length) parts.push(g.windows.map(w => w === "five_hour" ? "5-hour" : w === "seven_day" ? "Weekly" : w).join(", "));
    lines.push(parts.join(" · "));
  }
  return { count, summary, lines };
}

function reading(block, agent, free, now) {
  if (!block || (block.status != null && typeof block.status !== "string")) return;
  const windows = block.windows ?? [];
  if (!Array.isArray(windows) || windows.some(w => !w || typeof w !== "object" || Array.isArray(w) ||
      (w.percent != null && !Number.isInteger(w.percent)) || (w.headline != null && typeof w.headline !== "boolean") ||
      [w.kind, w.name, w.level, w.resets_at].some(x => x != null && typeof x !== "string"))) return;
  const tokens = block.tokens;
  const validTokens = tokens && ["window_days", "input", "output", "cache_read", "cache_write"].every(k => Number.isInteger(tokens[k]));
  const signedOut = block.status === "signed_out";
  const inventory = bankedResets(block.limit_resets);
  if (!signedOut && !validTokens && !windows.some(w => w.headline) && !(block.status !== "idle" && inventory?.count > 0)) return;
  const old = block.status !== "ok" && block.status !== "idle";
  const rows = [];
  const resets = new Map();
  for (const w of windows) {
    const end = Date.parse(w.resets_at);
    const reset = countdown(end, now);
    const percent = free ? Math.max(0, 100 - (w.percent ?? 0)) : (w.percent ?? 0);
    const label = w.name ?? w.kind ?? "";
    const text = `${label} ${percent}%`;
    const level = block.status === "ok" && !(end <= now) && ["warn", "critical"].includes(w.level) ? w.level : "ok";
    rows.push({ ...w, label, text, level, percent, reset });
    if (!resets.has(reset)) resets.set(reset, []);
    resets.get(reset).push(text);
  }
  const lines = [...resets].map(([reset, values]) => values.join(", ") + (reset ? ` · ${reset}` : ""));
  const resetLines = !signedOut && block.status !== "idle" ? inventory?.lines ?? [] : [];
  lines.push(...resetLines);
  const problem = signedOut ? `${agent} is signed out — run ${agent.toLowerCase()} login` :
    block.status === "failed" ? "Last update failed — showing the previous numbers" :
    old ? "agent-usage isn't updating — these numbers are old" : "";
  const description = [...lines, problem].filter(Boolean).join("; ");
  if (validTokens) {
    const counts = ["input", "output", "cache_read", "cache_write"].map(k => `${k.replace("_", " ")} ${tokens[k].toLocaleString()}`);
    lines.push(`Local tokens (${tokens.window_days} days): ${counts.join(", ")}`);
  }
  if (problem) lines.push(problem);
  return { agent, signedOut, old, rows, inline: rows.filter(w => w.headline || w.level !== "ok"), lines,
    description, problem, resetLines, tokens: validTokens ? tokens : null,
    resetSummary: block.status === "ok" && inventory?.count > 0 ? inventory.summary : "" };
}

export function installUsage($, mac, connection) {
  let latest = {}, signature, timer;
  let free = localStorage.getItem("showFreeQuota") === "true";
  const root = $("agent-usage"), summary = root.querySelector("summary");
  const expanded = new Set();
  function element(tag, text, parent) {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function agentMark(agent) {
    const mark = document.createElement("span");
    mark.className = `agent-brand brand-${agent.toLowerCase()}`;
    mark.setAttribute("aria-hidden", "true");
    return mark;
  }
  function phoneAgent(a) {
    const group = element("span", "", $("usage-line"));
    group.className = "quota-agent";
    group.append(agentMark(a.agent));
    const session = a.rows.find(w => w.headline && w.kind === "session");
    const window = session && session.level !== "ok" ? session :
      a.rows.find(w => w.headline && w.kind === "weekly_all") ?? session ?? a.rows.find(w => w.headline);
    if (a.signedOut) element("span", "⚠", group).title = "Signed out";
    else if (window) {
      element("span", `${window.kind === "session" ? "5h " : ""}${window.percent}%`, group).className = `quota-${a.old ? "old" : window.level}`;
      if (a.old) element("small", "◷", group).title = "Last known";
      else if (a.inline.some(w => !w.headline)) element("small", "!", group).className = "quota-warn";
    } else if (!a.resetSummary) element("span", a.tokens ? "#" : "!", group).title = a.tokens ? "Tokens" : "Last known";
    if (a.resetSummary) element("small", a.resetSummary, group).className = window ? "wide-reset" : "";

    const section = element("section", "", $("usage-detail"));
    const title = element("h3", "", section);
    let tokenButton;
    if (a.tokens) {
      tokenButton = element("button", a.agent, title);
      tokenButton.type = "button";
    } else title.textContent = a.agent;
    (tokenButton ?? title).prepend(agentMark(a.agent));
    const weekly = a.rows.find(w => w.kind === "weekly_all");
    function quotaRow(w, parent) {
      const row = element("div", "", parent);
      row.className = "quota-row";
      element("span", w.kind === "weekly_all" ? "Weekly" : w.kind === "session" ? "5-hour" : w.name ?? w.kind, row);
      element("span", `${w.percent}% ${free ? "free" : "used"}`, row);
    }
    function resetText(w, parent) {
      if (w.reset) element("small", w.reset.replace(/^r/, "R"), parent);
    }
    for (const w of a.rows) {
      if (weekly && w.kind === "weekly_scoped") continue;
      const block = element("div", "", section);
      block.className = "quota-block";
      quotaRow(w, block);
      if (w === weekly) for (const model of a.rows.filter(row => row.kind === "weekly_scoped")) {
        const scoped = element("div", "", block);
        scoped.className = "quota-scoped";
        quotaRow(model, scoped);
        if (model.reset !== w.reset) resetText(model, scoped);
      }
      resetText(w, block);
    }
    for (const line of a.resetLines) element("p", line, section);
    if (a.problem) element("p", a.problem, section);
    if (tokenButton) {
      const totals = element("div", "", section);
      element("p", `Local tokens (${a.tokens.window_days} days)`, totals);
      for (const [key, label] of [["input", "Input"], ["output", "Output"], ["cache_read", "Cache read"], ["cache_write", "Cache write"]]) {
        const row = element("div", "", totals);
        row.className = "quota-row";
        element("span", label, row);
        element("span", a.tokens[key].toLocaleString(), row);
      }
      function disclose() {
        totals.hidden = !expanded.has(a.agent);
        tokenButton.setAttribute("aria-expanded", String(!totals.hidden));
      }
      tokenButton.onclick = () => {
        if (expanded.has(a.agent)) expanded.delete(a.agent); else expanded.add(a.agent);
        disclose();
      };
      disclose();
    }
  }
  function render() {
    const now = Date.now();
    const claude = reading(latest.usage, "Claude", free, now);
    const agents = [claude, reading(latest.codex_usage, "Codex", free, now)].filter(Boolean);
    root.hidden = !agents.length;
    if (!agents.length) root.open = false;
    if (!agents.length && $("phone-usage-sheet").open) $("phone-usage-sheet").close();
    $("usage-line").replaceChildren();
    const detail = $("usage-detail");
    const focusedAgent = detail.contains(document.activeElement) ? document.activeElement.textContent : null;
    detail.replaceChildren();
    for (const a of agents) {
      if (!mac) { phoneAgent(a); continue; }
      const { agent, signedOut, old, inline, lines } = a;
      const group = element("span", "", $("usage-line"));
      group.className = "mac-quota-agent";
      group.title = agent;
      group.append(agentMark(agent));
      if (signedOut || !inline.length) element("span", signedOut ? "Signed out" : "Tokens", group);
      if (!signedOut) for (const { label, level, percent } of inline) {
        const el = element("span", "", group);
        el.className = `quota-window quota-${old ? "old" : level}`;
        element("span", label, el).className = "quota-label";
        el.append(" ");
        element("span", `${percent}%`, el).className = "quota-value";
        el.style.setProperty("--quota", `${Math.max(0, Math.min(100, percent))}%`);
      }
      if (old && !signedOut) element("small", "Last known", group);
      element("h3", `${agent} · ${free ? "free" : "used"}`, $("usage-detail"));
      for (const line of lines) element("p", line, $("usage-detail"));
    }
    if (focusedAgent) Array.from(detail.querySelectorAll("h3 button")).find(b => b.textContent === focusedAgent)?.focus();
    summary.setAttribute("aria-description", agents.map(a => `${a.agent} (${free ? "free" : "used"}): ${mac ? a.lines.join("; ") : a.description}`).join(". "));
    if (mac || $("phone-usage-settings").open) {
      const [status, command] = claude ? ["Showing in the toolbar."] : (setupAdvice.get(latest.usage_setup) ??
        ["Not showing. Claude usage needs agent-usage running beside a current moomux.", install]);
      if (mac) {
        $("usage-advice").textContent = status;
        $("usage-install").hidden = !command;
        $("usage-command").textContent = command || "";
      } else {
        const { name, online } = connection();
        $("phone-usage-host").textContent = `Claude Usage on ${name}`;
        $("phone-usage-advice").textContent = online ? status : `Connect to ${name} to check usage setup.`;
        $("phone-usage-command").textContent = online ? command || "" : "";
      }
    }
    clearTimeout(timer);
    if (agents.length) timer = setTimeout(render, 60000 - now % 60000);
  }
  function preference(value) {
    free = value;
    localStorage.setItem("showFreeQuota", String(value));
    $("phone-free-quota").checked = $("settings-free-quota").checked = value;
    render();
  }
  $("phone-quota-pref").hidden = mac;
  $("phone-free-quota").checked = free;
  $("phone-free-quota").onchange = e => preference(e.target.checked);
  if (!mac) {
    $("settings-free-quota").checked = free;
    $("settings-free-quota").onchange = e => preference(e.target.checked);
    for (const id of ["open-usage-settings", "list-usage-settings"]) $(id).onclick = () => {
      $("phone-usage-settings").showModal();
      render();
    };
    const sheet = $("phone-usage-sheet");
    sheet.querySelector("header").after($("usage-detail"), $("phone-quota-pref"));
    summary.setAttribute("aria-haspopup", "dialog");
    summary.onclick = e => { e.preventDefault(); sheet.showModal(); };
    sheet.onclose = () => { expanded.clear(); render(); };
  }
  if (mac) {
    $("usage-settings").hidden = false;
    $("quota-display").value = free ? "free" : "used";
    $("quota-display").onchange = e => preference(e.target.value === "free");
    $("copy-usage-command").onclick = async () => {
      try { await navigator.clipboard.writeText($("usage-command").textContent); }
      catch {
        const range = document.createRange();
        range.selectNodeContents($("usage-command"));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }
    };
  }
  render();
  return snapshot => {
    if (!snapshot) { if ($("phone-usage-settings").open) render(); return; }
    const next = JSON.stringify([snapshot.usage, snapshot.codex_usage, snapshot.usage_setup]);
    if (next === signature && !$("phone-usage-settings").open) return;
    signature = next;
    latest = { usage: snapshot.usage, codex_usage: snapshot.codex_usage, usage_setup: snapshot.usage_setup };
    render();
  };
}
