// usage.css is imported by app.js so it keeps its place in the stylesheet order.
import { computed, ref } from "vue";
import { store } from "./store.js";

export const quotaWarningOptions = [["pace", "Pace exceeded"], ["threshold", "Fixed thresholds"]];
export const awaitingUpdateText = "Awaiting update";
// The summary shows this in place of a used-up window's percentage.
export const maxedMark = "\u26A0\uFE0E";

export const install = "brew install afitzgerald/agent-usage/agent-usage && brew services start agent-usage";
const setupAdvice = new Map([
  ["not_installed", ["Not set up. Claude usage comes from agent-usage, a separate tool — install it on the Mac running moomux serve and allow Keychain access when asked.", install]],
  ["unreadable", ["agent-usage's file can't be read. Its log is ~/Library/Logs/agent-usage.log."]],
  ["unsupported", ["agent-usage and moomux disagree on the file's format. Update both.", "brew upgrade agent-usage moomux"]],
  ["no_claude", ["agent-usage is running but has no Claude quota yet. Sign in to Claude Code on that Mac and give it five minutes."]],
]);

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function windowMinutes({ kind, name }) {
  if (kind === "session" || (kind === "codex_scoped" && name?.endsWith(" 5h"))) return 5 * 60;
  if (kind === "weekly_all" || kind === "weekly_scoped" ||
      (kind === "codex_scoped" && name?.endsWith(" weekly"))) return 7 * 24 * 60;
  return 0;
}

function quotaPace(window, end, now) {
  const length = windowMinutes(window);
  if (!length || window.percent == null || !(end > now)) return;
  const elapsed = length - (end - now) / 60000;
  // Wait for a tenth of the window before extrapolating, capped at 30 minutes.
  if (elapsed < Math.min(length / 10, 30)) return;
  const used = Math.max(0, Math.min(100, window.percent));
  const expected = elapsed / length * 100;
  const exceeded = used > expected;
  const early = exceeded ? Math.floor(length - elapsed * 100 / used) : 0;
  const text = used >= 100 ? "Limit reached" : exceeded
    ? `Runs out ${early > 0 ? `~${duration(early)} before` : "just before"} reset at this pace`
    : `On pace to use ${Math.round(used / elapsed * length)}% by reset`;
  return { expected, exceeded, text };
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

function reading(block, agent, free, now, warning) {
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
    const resetAt = Date.parse(w.resets_at);
    const awaitingUpdate = resetAt <= now;
    const reset = resetAt > now ? `resets in ${duration(Math.ceil((resetAt - now) / 60000))}` : "";
    const percent = awaitingUpdate ? null : free ? Math.max(0, 100 - (w.percent ?? 0)) : (w.percent ?? 0);
    const label = w.name ?? w.kind ?? "";
    const text = `${label} ${awaitingUpdate ? awaitingUpdateText : `${percent}%`}`;
    const current = block.status === "ok" && !awaitingUpdate;
    const pace = current ? quotaPace(w, resetAt, now) : undefined;
    let level = "ok";
    if (current) {
      if (warning === "threshold") level = ["warn", "critical"].includes(w.level) ? w.level : "ok";
      else if (w.percent >= 100) level = "critical";
      else if (pace?.exceeded) level = "warn";
    }
    const maxed = !awaitingUpdate && w.percent >= 100;
    // The summary has little room, so the account week is "W" there.
    const short = w.kind === "weekly_all" ? "W" : label;
    rows.push({ ...w, label, short, level, percent, resetAt, reset, pace, awaitingUpdate, maxed });
    if (!resets.has(reset)) resets.set(reset, []);
    resets.get(reset).push(text);
  }
  const lines = [...resets].map(([reset, values]) => values.join(", ") + (reset ? ` · ${reset}` : ""));
  const resetLines = !signedOut && block.status !== "idle" ? inventory?.lines ?? [] : [];
  lines.push(...resetLines);
  const problem = signedOut ? `${agent} is signed out — run ${agent.toLowerCase()} login` :
    block.status === "failed" ? "Last update failed — showing the previous numbers" :
    old ? "agent-usage isn't updating — these numbers are old" : "";
  const tokenSummary = validTokens ? `Local tokens (${tokens.window_days} days): ` +
    ["input", "output", "cache_read", "cache_write"].map(k => `${k.replace("_", " ")} ${tokens[k].toLocaleString()}`).join(", ") : "";
  // A used-up week blocks everything, so the summary drops the 5-hour windows.
  const weekMaxed = rows.some(w => w.kind === "weekly_all" && w.maxed);
  const inline = rows.filter(w => (w.headline || w.level !== "ok") && !(weekMaxed && windowMinutes(w) === 5 * 60));
  return { agent, signedOut, old, rows, inline,
    description: [...lines, problem].filter(Boolean).join("; "), problem, resetLines, tokenSummary, tokens: validTokens ? tokens : null,
    resetSummary: block.status === "ok" && inventory?.count > 0 ? inventory.summary : "" };
}

// AgentUsage.vue updates the clock for countdowns and window resets.
export const now = ref(Date.now());
export const readings = computed(() => {
  const { freeQuota, quotaWarning } = store, at = now.value;
  return { claude: reading(store.usage.usage, "Claude", freeQuota, at, quotaWarning),
    codex: reading(store.usage.codex_usage, "Codex", freeQuota, at, quotaWarning),
    antigravity: reading(store.usage.antigravity_usage, "Antigravity", freeQuota, at, quotaWarning) };
});
export const agents = computed(() => [readings.value.claude, readings.value.codex, readings.value.antigravity].filter(Boolean));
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

export function setQuotaWarning(value) {
  store.quotaWarning = value;
  localStorage.setItem("quotaWarning", value);
}

let signature;
export function updateUsage(snapshot) {
  if (!snapshot) return;
  const next = JSON.stringify([snapshot.usage, snapshot.codex_usage, snapshot.antigravity_usage, snapshot.usage_setup]);
  if (next === signature) return;
  signature = next;
  now.value = Date.now();
  store.usage = { usage: snapshot.usage, codex_usage: snapshot.codex_usage, antigravity_usage: snapshot.antigravity_usage, usage_setup: snapshot.usage_setup };
}
