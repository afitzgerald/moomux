// The in-app demo: sample sessions from a fake core in the page, for someone with no core yet.
// It never reaches a real core or the network, and it is never a saved computer, so the
// phones' background refresh never hears of it.
import { agents, config, git, sessions, stories, views } from "./demo-data.js";
import sampleImage from "../Resources/PeekabooPlate.png?inline";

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
const chatItem = (id, role, kind, fields) => ({ id, role, kind, ts: "2026-12-01T15:00:00Z", ...fields });

function questionPane(question) {
  return [`${"─".repeat(48)}`, `Ask · ${question.header}`, question.question, "",
    ...question.options.map(({ label }, i) => `${i ? "  " : "❯ "}${i + 1}. ${label}`), "", "Esc to cancel"].join("\n");
}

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
  const { prompt, steps, question } = story(id);
  const at = (n, role, kind, fields) => chatItem(`${kind}:${n}`, role, kind, fields);
  const items = [at(0, "user", "text", { text: prompt })];
  steps.forEach((step, n) => {
    if (!step.tool) return items.push(at(n + 1, "assistant", "text", { text: step.text }));
    items.push(at(n, "assistant", "tool_call", { tool: step.tool, summary: step.summary, tool_id: `t${n}`,
      ...(step.input && { text: JSON.stringify(step.input) }) }),
    at(n, "user", "tool_result", { tool_id: `t${n}`, text: step.result, patch: step.patch }));
  });
  if (question) items.push(chatItem("question", "assistant", "tool_call", { tool: "AskUserQuestion", tool_id: "question",
    text: JSON.stringify({ questions: [question] }) }));
  return items;
}

function action({ method, args = {} }) {
  const repo = git[args.id];
  const root = sessions.find(s => s.id === args.id)?.worktree_path + "/";
  const name = String(args.path ?? "").replace(root, "");
  switch (method) {
    case "Config": return structuredClone(config);
    case "AgentOptions": return structuredClone(agents);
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
  const frames = new Map();
  const replies = new Map();
  const answered = new Set();
  const uploads = new Map();
  let sequence = 0;

  function append(id, items) {
    replies.set(id, (replies.get(id) || []).concat(items));
    frames.get(id)?.onmessage({ reset: false, items });
  }

  function sessionAction(request) {
    const { method, args = {} } = request;
    // SaveFile is computer-scoped. In the demo, its files belong to the open chat.
    const id = args.id ?? (method === "SaveFile" ? frames.keys().next().value : undefined);
    const session = sessions.find(row => row.id === id);
    const { earlier, question } = story(id);
    if (method === "Capture") {
      const captured = action(request);
      for (const key of args.ids || []) {
        const { question, suggestion } = story(key);
        if (question && !answered.has(key)) captured.screens[key] = questionPane(question);
        else if (suggestion && captured.screens[key]) captured.screens[key] += `\n────\n❯ ${suggestion}\n────`;
      }
      return captured;
    }
    if (!session) return action(request);
    switch (method) {
      case "ReadFile": {
        const uploaded = uploads.get(args.path);
        if (uploaded?.id === id) return { path: args.path, data: uploaded.data };
        if (args.path === `${session.worktree_path}/sample.png`) return { path: args.path, data: sampleImage.split(",", 2)[1] };
        break;
      }
      case "SaveFile": {
        const name = args.name.replace(/[^\w.-]+/g, "-");
        const path = `/tmp/moomux-images/${++sequence}-${name}`;
        if (uploads.size >= 8) uploads.delete(uploads.keys().next().value);
        uploads.set(path, { id, data: args.data });
        return { path };
      }
      case "SendPrompt": {
        const sent = ++sequence;
        setTimeout(() => append(id, [
          chatItem(`sent:${sent}`, "user", "text", { text: args.prompt }),
          chatItem(`reply:${sent}`, "assistant", "text", { text: "This demo received your message. You can quote this reply or open the work log to draft a review." }),
        ]), 450);
        return { ok: true };
      }
      case "ConversationHistory":
        if (earlier && args.before === "earlier") return { more: false,
          items: earlier.map(({ role, text }, n) => chatItem(`earlier:${n}`, role, "text", { text })) };
        break;
      case "SendKeys": {
        const choice = question?.options[Number(args.keys?.[0]) - 1];
        if (!choice || answered.has(id)) break;
        answered.add(id);
        views[id].state = "done";
        views[id].quip = "Tax registration selected";
        append(id, [chatItem("question-result", "user", "tool_result", { tool_id: "question",
          text: `${JSON.stringify(question.question)}=${JSON.stringify(choice.label)}` }),
        chatItem("question-reply", "assistant", "text", { text: `I’ll use the **${choice.label}** in the footer.` })]);
        publish?.();
        return { ok: true };
      }
      case "CodexMessages":
        if (session.agent === "codex") return { thread: id, more: false, items: conversation(id).map(item =>
          item.tool ? { ...item, tool: { Bash: "shell", Edit: "apply_patch" }[item.tool] } : item) };
        break;
      case "Transcribe": return { text: "Please review the checkout total." };
    }
    return action(request);
  }

  async function invoke(command, args = {}) {
    switch (command) {
      case "watch":
        publish = () => {
          const snapshot = structuredClone({ sessions, views });
          for (const { id, agent, archived } of sessions) {
            const view = snapshot.views[id];
            if (!archived && view.state !== "parked") {
              if (agent === "codex") view.chat = "read-only";
              else if (!agent || agent === "claude") view.chat = "interactive";
            }
          }
          args.snapshots.onmessage(snapshot);
        };
        publish();
        return new Promise(() => {});
      case "refresh_watch": publish?.(); return;
      // Choosing a real computer leaves the demo: switchComputer reloads next. A restore is the demo's own start.
      case "switch_computer": if (!args.restoring) localStorage.removeItem("demo"); return;
      case "session_action": return sessionAction(args.action);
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
      case "resize": case "sweep_phone_browsers": return;
      case "conversation_stop": frames.clear(); return;
      case "conversation": {
        const { id } = args;
        const { earlier, recap } = story(id);
        frames.set(id, args.frames);
        args.frames.onmessage({ reset: true, more: !!earlier, ...(earlier && { before: "earlier" }), recap,
          items: conversation(id).concat(replies.get(id) || []) });
        return new Promise(() => {});
      }
    }
    if (refused.has(command)) return refuse();
    return core.invoke(command, args);
  }
  return { invoke, Channel: core.Channel };
}
