// usage.css is imported by app.js so it keeps its place in the stylesheet order.
import { computed, ref } from "vue";
import { store } from "./store.js";

export const install = "brew install afitzgerald/agent-usage/agent-usage && brew services start agent-usage";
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

// Minute tick for the reset countdowns; AgentUsage.vue schedules it while any agent shows.
export const now = ref(Date.now());
export const readings = computed(() => {
  const free = store.freeQuota, at = now.value;
  return { claude: reading(store.usage.usage, "Claude", free, at), codex: reading(store.usage.codex_usage, "Codex", free, at) };
});
export const agents = computed(() => [readings.value.claude, readings.value.codex].filter(Boolean));
// What the Mac's Settings and the phone's Usage Settings say about the Claude reading.
export const usageAdvice = computed(() => {
  const [status, command] = readings.value.claude ? ["Showing in the toolbar."] : (setupAdvice.get(store.usage.usage_setup) ??
    ["Not showing. Claude usage needs agent-usage running beside a current moomux.", install]);
  return { status, command: command || "" };
});

export function setFreeQuota(value) {
  store.freeQuota = value;
  localStorage.setItem("showFreeQuota", String(value));
}

let signature;
export function updateUsage(snapshot) {
  if (!snapshot) return;
  const next = JSON.stringify([snapshot.usage, snapshot.codex_usage, snapshot.usage_setup]);
  if (next === signature) return;
  signature = next;
  now.value = Date.now();
  store.usage = { usage: snapshot.usage, codex_usage: snapshot.codex_usage, usage_setup: snapshot.usage_setup };
}
