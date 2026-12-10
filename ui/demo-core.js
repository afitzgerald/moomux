// The in-app demo: sample sessions from a fake core in the page, for someone with no core yet.
// It never reaches a real core or the network, and it is never a saved computer, so the
// phones' background refresh never hears of it.
import { agents, config, git, sessions, stories, views } from "./demo-data.js";

export const demoMode = localStorage.getItem("demo") === "1";
// normalizeHost lowercases every saved address, so no saved computer can equal this one.
export const demoHost = "Demo";
export const demoRefusal = "This is the demo. Connect a computer to start real sessions.";

export function enterDemo() {
  localStorage.setItem("demo", "1");
  location.reload();
}
export function leaveDemo() {
  localStorage.removeItem("demo");
  location.reload();
}

function refuse() {
  // Imported late: refusals.js reads the store, and the store reads this module.
  import("./refusals.js").then(({ showAlert }) => showAlert(demoRefusal));
  return Promise.reject(demoRefusal);
}

const encode = text => new TextEncoder().encode(text);
const base64 = text => btoa(String.fromCharCode(...encode(text)));
const BASE_COMMIT = "5e1f0c2a".repeat(5);

// One hunk around the changed lines, with three lines of context.
function patch(path, before, after) {
  const a = before.replace(/\n$/, "").split("\n"), b = after.replace(/\n$/, "").split("\n");
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const from = Math.max(0, start - 3);
  const lead = a.slice(from, start), trail = a.slice(a.length - end, a.length - end + 3);
  const removed = a.slice(start, a.length - end), added = b.slice(start, b.length - end);
  const lines = [...lead.map(l => ` ${l}`), ...removed.map(l => `-${l}`), ...added.map(l => `+${l}`), ...trail.map(l => ` ${l}`)];
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n` +
    `@@ -${from + 1},${lead.length + removed.length + trail.length} +${from + 1},${lead.length + added.length + trail.length} @@\n` +
    `${lines.join("\n")}\n`;
}

const story = id => stories[id] ?? { prompt: "Pick up where we left off.", steps: [{ text: "Ready." }] };

function screen(id) {
  const session = sessions.find(s => s.id === id);
  const { prompt, steps } = story(id);
  const out = [`\x1b[38;5;173m✻\x1b[0m \x1b[1m${session?.name ?? "Demo"}\x1b[0m  \x1b[2m${session?.worktree_path ?? ""}\x1b[0m`, "",
    `\x1b[2m>\x1b[0m ${prompt}`, ""];
  for (const step of steps) {
    if (step.tool) out.push(`\x1b[32m⏺\x1b[0m \x1b[1m${step.tool}\x1b[0m(${step.summary})`, `  \x1b[2m⎿  ${step.result}\x1b[0m`);
    else out.push(`⏺ ${step.text.replace(/\*\*(.+?)\*\*/g, "\x1b[1m$1\x1b[0m")}`);
    out.push("");
  }
  out.push("\x1b[2m" + "─".repeat(48) + "\x1b[0m", "\x1b[2mThis is the demo: what you type is echoed, not sent.\x1b[0m", "", "> ");
  return out.join("\r\n");
}

function conversation(id) {
  const { prompt, steps } = story(id);
  const at = (n, role, kind, fields) => ({ id: `${kind}:${n}`, ts: "2026-12-01T10:00:00Z", role, kind, ...fields });
  const items = [at(0, "user", "text", { text: prompt })];
  steps.forEach((step, n) => {
    if (!step.tool) return items.push(at(n + 1, "assistant", "text", { text: step.text }));
    items.push(at(n, "assistant", "tool_call", { tool: step.tool, summary: step.summary, tool_id: `t${n}` }),
      at(n, "user", "tool_result", { tool_id: `t${n}`, text: step.result }));
  });
  return items;
}

function action({ method, args = {} }) {
  const repo = git[args.id];
  const root = sessions.find(s => s.id === args.id)?.worktree_path + "/";
  const name = String(args.path ?? "").replace(root, "");
  switch (method) {
    case "Config": return structuredClone(config);
    case "AgentOptions": return structuredClone(agents);
    case "GhosttyConfig": return {};
    case "Themes": return { themes: [] };
    case "ListUserscripts": return { userscripts: [] };
    case "SelectWindow": return {};
    // An older core's answer: the Changes views fall back to Diff.
    case "Changes": throw 'unknown method "Changes"';
    case "Capture": return { screens: Object.fromEntries((args.ids || []).filter(id => views[id]?.state !== "parked")
      .map(id => [id, screen(id).replace(/\x1b\[[\d;]*m/g, "")])) };
    case "SetProjectCollapsed":
      config.cfg.projects[args.project] = { ...config.cfg.projects[args.project], collapsed: !!args.on };
      return {};
  }
  if (!repo) return refuse();
  switch (method) {
    case "WorktreeStatus": return { ok: true, dirty: repo.local.length > 0, unpushed: repo.commits > 0 };
    case "ChangeSummary": return { ok: true, files: repo.local.length, commits: repo.commits };
    case "Diff": return { ok: true, base: "main", commit: BASE_COMMIT, uncommitted: repo.local,
      patch: Object.entries(repo.files).map(([path, [before, after]]) => patch(path, before, after)).join("") };
    case "ReadFile":
      if (!repo.files[name]) throw "This file is not in the demo.";
      return { ok: true, path: root + name, data: base64(repo.files[name][1]) };
    case "ReadBaseFile":
      return repo.files[name] ? { ok: true, path: root + name, commit: BASE_COMMIT, data: base64(repo.files[name][0]) } : { ok: false };
  }
  return refuse();
}

// Commands that would reach a core, a session's browser or the local computer's files.
const refused = new Set(["mac_browser", "phone_browser", "open_mac_terminal_binary", "reveal_mac_terminal_file",
  "local_changes", "open_local_diff_tool", "choose_project_folder"]);

// Wraps the Tauri bridge. In the demo, every command that would talk to a core is answered here;
// native-only commands (appearance, links, fonts, the clipboard) go to the real bridge.
export function demoBridge(core) {
  if (!demoMode) return core;
  let publish;
  const terminals = new Map();
  async function invoke(command, args = {}) {
    switch (command) {
      case "watch":
        publish = () => args.snapshots.onmessage(structuredClone({ sessions, views }));
        publish();
        return new Promise(() => {});
      case "refresh_watch": publish?.(); return;
      // Choosing a real computer leaves the demo: switchComputer reloads next. A restore is the demo's own start.
      case "switch_computer": if (!args.restoring) localStorage.removeItem("demo"); return;
      case "session_action": return action(args.action);
      case "attach": {
        const { id, instance } = args.request;
        return new Promise(end => {
          terminals.set(instance, { bytes: args.bytes, end });
          args.bytes.onmessage(encode(screen(id)));
        });
      }
      case "keys": {
        // Echo, as a shell would: Return starts a new prompt, Backspace rubs out.
        const text = new TextDecoder().decode(new Uint8Array(args.data)).replace(/\r/g, "\r\n> ").replace(/\x7f/g, "\b \b");
        terminals.get(args.instance)?.bytes.onmessage(encode(text));
        return;
      }
      case "detach": terminals.get(args.instance)?.end(); terminals.delete(args.instance); return;
      case "resize": case "conversation_stop": case "sweep_phone_browsers": return;
      case "conversation":
        args.frames.onmessage({ reset: true, more: false, items: conversation(args.id) });
        return new Promise(() => {});
    }
    if (refused.has(command)) return refuse();
    return core.invoke(command, args);
  }
  return { invoke, Channel: core.Channel };
}
