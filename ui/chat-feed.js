import { markRaw, reactive } from "vue";
import { renderSafeMarkdown } from "./markdown.js";
import { chatImagePaths } from "./chat-images.js";
import { deliveries, PASTE, savedPrompt, shellPrompt, tagText } from "./chat-delivery.js";
import { chartFor } from "./chat-chart.js";

// The conversation feed: turns the core's chat items into the nodes ChatView draws.
// No DOM here. Each node is reactive, so a late result that joins its call, a call that
// leaves its fold, or a link that follows a call updates what ChatItem.vue shows.
//
// Node shapes (every node has a unique `key`):
//   user      { parts, tail }                       a user message; pastes fold
//   assistant { html, cut }                         Claude's Markdown, as safe markup
//   card      { cls, summary | (tool, name, label), body, tail, toolId }  a closed <details>
//   ask       { plan, questions | html, tail, toolId }   a question or plan Claude waits on
//   change    { call, diff, chart, patches, cut }   a call that changed files, with its diff
//   steps     { cards }                             the work between two things the agent said: its calls and thinking
//   agent     { kind, title, prompt, status, running, failed, html, start, tail, toolId }  a subagent and its report
//   agents    { agents }                            subagents started together, in one block
//   link      { prefix, label, url }                a link a call made
//   cut       { text }                              a one-line note about omitted content
//   shell     { cmd, out, err, running, tail }      a `!` command and what it printed, drawn as a small terminal
// feed.sent holds the messages sent from here that the transcript hasn't brought back yet: user nodes, faded
// while they wait (`pending`), marked once the send failed (`failed`).
// An assistant node also has `text` (as Claude wrote it), `meta` ("Replied in 1m 12s · 10:01" or a time)
// and `narration` (more work followed, so it isn't the reply). feed.activity says what Claude runs now:
// `call` (the latest call's label), `agents` (toolId -> title of each subagent still running) and
// `pr` (the pull request link a `gh pr` command printed, see prFrom).
// A card, ask or user node has a `tail`: what follows its input, in order. An entry is
//   { k: "result", error, text } | { k: "approved" } | { k: "answer", at, text } | { k: "cut" } | { k: "terminal" }

export const parse = text => { try { const v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; } };
// A call's input as plain text: a Bash command as typed, other tools as key: value lines.
function inputText(item, args) {
  if (!args) return item.text;
  if (item.tool === "Bash" && typeof args.command === "string") return args.command;
  return Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
}
// Tool output without terminal color codes: stripped, not drawn in color.
const plain = text => text.replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
const noteTitle = item => item.summary === "compacted" ? "Conversation compacted"
  : item.summary === "task-notification" ? /<summary>([^<]*)<\/summary>/.exec(item.text || "")?.[1] || "Background task update"
  // A prompt Claude Code sent on its own: another session's message, a scheduled wakeup.
  : item.summary === "prompt" ? (from => from ? `Message from ${from}` : "Automatic prompt")(/from-name="([^"]*)"/.exec(item.text || "")?.[1])
  : item.summary;
// mcp__claude_ai_Claude_Docs__update -> "Claude Docs: update"
export const toolName = tool => {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool || "");
  if (!m) return tool;
  const words = text => text.replace(/_/g, " ");
  return `${words(m[1].replace(/^claude_ai_|^plugin_[^_]+_/, ""))}: ${words(m[2])}`;
};

// A user's message as parts. Pasted text drops its tags; a long paste folds.
export function userParts(text) {
  const parts = text.trim().split(PASTE);
  const folds = i => i % 2 === 1 && i < parts.length && parts[i].split("\n").length > 8; // odd parts are pastes
  const out = [];
  parts.forEach((part, i) => {
    if (folds(i)) {
      out.push({ fold: true, summary: `Pasted text · ${part.split("\n").length} lines`, text: part });
      return;
    }
    if (i % 2 === 0 && folds(i - 1)) part = part.replace(/^\n/, "");
    if (i % 2 === 0 && folds(i + 1)) part = part.replace(/\n$/, "");
    if (part) out.push({ fold: false, text: part });
  });
  return out;
}

// An Edit, MultiEdit or Write input as diff lines. Lines both sides share at
// the start and end are context; the rest show removed, then added.
// This is a trim, not a line diff, and has no line numbers; the core's
// toolUseResult.structuredPatch would give both.
function editDiff(item) {
  let input;
  try { input = JSON.parse(item.text); } catch { return null; }
  const edits = item.tool === "Write" ? [{ old_string: "", new_string: input?.content }]
    : item.tool === "MultiEdit" ? input?.edits : item.tool === "Edit" ? [input] : null;
  if (!Array.isArray(edits) || !edits.every(e => typeof e?.old_string === "string" && typeof e?.new_string === "string")) return null;
  const lines = [];
  const add = (cls, mark, list) => { for (const l of list) lines.push({ cls, text: `${mark} ${l}` }); };
  for (const { old_string, new_string } of edits) {
    const a = old_string ? old_string.split("\n") : [], b = new_string ? new_string.split("\n") : [];
    let head = 0, tail = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    add("chat-same", " ", a.slice(0, head));
    add("chat-del", "-", a.slice(head, a.length - tail));
    add("chat-add", "+", b.slice(head, b.length - tail));
    add("chat-same", " ", a.slice(a.length - tail));
  }
  return lines;
}

// What a run of work did, in words: "Edited 2 files · ran 1 command", and the calls that failed.
const WORK = [["edit", /^((multi|notebook)?edit|write)$/i], ["run", /^(bash|powershell)$/i], ["read", /^(notebook)?read$/i],
  ["search", /^(grep|glob|ls|toolsearch|web ?search)$/i], ["fetch", /^web ?fetch$/i]];
export function stepsSummary(group) {
  const cards = group.cards.flatMap(c => c.t === "agents" ? c.agents : [c]).map(c => c.t === "change" ? c.call : c)
    .filter(c => c.cls === "chat-tool" || c.cls === "chat-tool chat-server" || c.t === "agent");
  const failed = cards.reduce((sum, c) => sum + (c.t === "agent" ? Number(c.failed) : c.tail.filter(e => e.k === "result" && e.error).length), 0);
  const files = new Set(), reads = new Set(), count = { run: 0, search: 0, fetch: 0, agent: 0, other: 0 };
  for (const c of cards) {
    const kind = c.t === "agent" ? "agent" : WORK.find(([, names]) => names.test(c.name))?.[0] || "other";
    // A patch names the files a call changed, a command's too. An edit without one goes by its label.
    const changed = (c.box?.patches || []).flatMap(patch => patch.files.map(file => file.path));
    for (const path of changed) files.add(path);
    if (kind === "read") reads.add(c.label);
    else if (kind !== "edit") count[kind]++;
    else if (!changed.length && !c.tail.some(e => e.k === "result" && e.error)) files.add(c.label);
  }
  const did = [files.size && `edited ${plural(files.size, "file")}`, count.run && `ran ${plural(count.run, "command")}`,
    reads.size && `read ${plural(reads.size, "file")}`, count.search && (count.search === 1 ? "searched once" : `searched ${count.search} times`),
    count.fetch && `opened ${plural(count.fetch, "page")}`, count.agent && `started ${plural(count.agent, "agent")}`,
    count.other && `used ${plural(count.other, "other tool")}`].filter(Boolean).join(" · ") || group.cards.findLast(c => c.cls === "chat-event")?.summary || "thought it through";
  return { did: did[0].toUpperCase() + did.slice(1), failed };
}

// A tool the API runs for Claude (web search, web fetch) has no tool name of its own in the transcript.
const serverTools = { web_search: "Web search", web_fetch: "Web fetch", code_execution: "Code execution" };
const isAgent = tool => tool === "Agent" || tool === "Task";
const duration = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// "2 agents · 1 running"
export const agentsSummary = group => {
  const running = group.agents.filter(a => a.running).length;
  return `${plural(group.agents.length, "agent")}${running ? ` · ${running} running` : ""}`;
};

// root: the session's folder, so its paths show from it; others stay whole.
// The pull request a `gh pr` command printed (create, view, checks...): its last link, as Claude
// Code's own footer shows the branch's PR. A link Claude only mentions doesn't count.
const PR_URL = /https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/pull|gitlab\.com\/[\w./-]+\/-\/merge_requests)\/\d+/g;
export function prFrom(input, item) {
  if (input?.tool !== "Bash" || item.error || !/\b(?:gh\s+pr|glab\s+mr)\b/.test(input.args?.command || "")) return null;
  return (item.text || "").match(PR_URL)?.at(-1) ?? null;
}

// A pending message belongs to one transcript. Remember it while switching
// chats without saving sent text on disk or asking the core to resend it.
const pendingChats = new Map();
export function createFeed(root, host, id) {
  const list = reactive([]);
  // Background shells still running, as the terminal's footer shows them: id -> label.
  const shells = reactive(new Map());
  const calls = new Map();
  const inputs = new Map();
  const linked = new Set();
  // The last plan Claude wrote to its plans folder; ExitPlanMode's input no longer carries it.
  let planText = null;
  // Messages sent from here that the transcript hasn't brought back yet, oldest first.
  const sent = reactive([]);
  const delivery = deliveries(host, id);
  const echoedImages = new Map();
  let latestId, thread, opened = false;
  function leave() {
    if (!thread) return;
    const pending = sent.filter(node => node.pending);
    if (pending.length) pendingChats.set(thread, { pending, latestId });
    else pendingChats.delete(thread);
  }
  function switchThread(transcript) {
    const key = transcript ? JSON.stringify([host, id, transcript]) : undefined;
    if (thread === key) return;
    if (opened) {
      leave();
      sent.splice(0);
      latestId = matchedId = undefined;
      echoedImages.clear();
    }
    thread = key;
    const saved = pendingChats.get(key);
    delivery.open(transcript, saved?.pending || sent);
    if (!saved) return;
    pendingChats.delete(key);
    latestId = saved.latestId;
    for (const node of saved.pending) {
      node.key = ++serial;
      node.returned = true;
      sent.push(node);
    }
  }
  let matchedId, waitingForReply;
  let replayed;
  let serial = 0;
  // What Claude is running now, for the busy line; and when the last message was sent, for each reply's time.
  const activity = reactive({ call: null, agents: new Map(), pr: null });
  let askedAt = null;
  // Keep the original blocks only while older pages can still arrive.
  // A page can contain the call for a result already in the feed.
  let loaded = null;

  const make = fields => reactive({ key: ++serial, ...fields });
  const short = path => root && path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  const card = (cls, summary, body) => make({ t: "card", cls, summary, tool: false, name: "", label: undefined, body: body || null, tail: [], open: false, toolId: null, group: null, box: null });

  // A question Claude waits on: each option and its preview. The menu above
  // the message box answers it.
  function question(args) {
    if (!Array.isArray(args?.questions)) return null;
    return make({ t: "ask", plan: false, tail: [], toolId: null, group: null, box: null,
      questions: args.questions.map(q => ({ q: q?.question || "", header: q?.header || "", multiSelect: !!q?.multiSelect,
        options: (Array.isArray(q?.options) ? q.options : []).map(o => ({ label: o?.label || "", description: o?.description, preview: o?.preview })) })) });
  }
  // A plan Claude waits on approval for, drawn as markdown.
  function plan(args) {
    const text = typeof args?.plan === "string" ? args.plan : planText;
    if (typeof text !== "string") return null;
    return make({ t: "ask", plan: true, html: renderSafeMarkdown(text, { links: true, imageLinks: true }), tail: [], toolId: null, group: null, box: null });
  }

  // An answered question or plan: each answer under its question, or
  // "Approved". False when the result has another shape; it then shows as is.
  function answers(call, item) {
    const tool = inputs.get(item.tool_id)?.tool;
    if (tool === "ExitPlanMode" && /approved your plan/.test(item.text || "")) {
      call.tail.push({ k: "approved" });
      return true;
    }
    if (tool !== "AskUserQuestion") return false;
    const pairs = [...(item.text || "").matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)];
    for (const [, q, a] of pairs) call.tail.push({ k: "answer", at: call.questions?.findIndex(x => x.q === q) ?? -1, text: `Answer: ${a}` });
    return pairs.length > 0;
  }

  // A link a call made (an artifact, a pull request), shown below its call or run.
  function link(call, prefix, label, url) {
    if (linked.has(url)) return;
    linked.add(url);
    const at = (call.box || call).group || call.box || call;
    const i = list.indexOf(at);
    list.splice(i < 0 ? list.length : i + 1, 0, make({ t: "link", prefix, label, url }));
  }
  function links(call, item) {
    const input = inputs.get(item.tool_id);
    // The result is JSON, sometimes with prose after it, so find the URL by its shape.
    const artifact = /^mcp__.*artifacts__(publish|edit)/.test(input?.tool || "")
      && /https:\/\/claude\.ai\/artifact\/[\w-]+/.exec(item.text || "")?.[0];
    if (artifact) link(call, "Artifact: ", /"title":"([^"]+)"/.exec(item.text)?.[1] || input.args?.title || artifact, artifact);
    const pr = input?.tool === "Bash" && /\bgh pr create\b/.test(input.args?.command || "")
      && /https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/(\d+)/.exec(item.text || "");
    if (pr) link(call, "", `Pull request #${pr[1]}`, pr[0]);
  }

  // A call that changed files: the call stays closed and its diff shows
  // below it, so the command and output only show when opened. `place` swaps
  // an already placed call for its box.
  function change(call, place) {
    if (call.box) return call.box;
    const box = make({ t: "change", call, diff: null, chart: null, patches: [], cut: false, group: call.group });
    if (place) {
      const home = call.group ? call.group.cards : list;
      home[home.indexOf(call)] = box;
    }
    call.box = box;
    call.group = null;
    return box;
  }

  // The files a call changed, as the terminal shows them: each line numbered
  // in the file it is from (removed: old, otherwise new).
  function patchDiff(item, named) {
    if (!Array.isArray(item.patch) || !item.patch.length) return null;
    const files = item.patch.map(file => {
      const lines = [];
      for (const [i, hunk] of (file.hunks || []).entries()) {
        if (i) lines.push({ cls: "chat-gap", text: "⋯" });
        let old = hunk.old_start, now = hunk.new_start;
        for (const line of hunk.lines || []) {
          const sign = line[0];
          const number = sign === "-" ? old++ : sign === "+" ? now++ : (old++, now++);
          lines.push({ cls: sign === "-" ? "chat-del" : sign === "+" ? "chat-add" : "chat-same",
            number, line, text: `${number} ${line}` });
        }
      }
      const path = short(file.file);
      return { path, name: path !== named ? path || "" : null, lines };
    });
    return { files, more: item.more_files };
  }

  // A call joins the work the list ends with. What the agent said before more work
  // stays in the conversation, but it isn't the reply: it loses the time, Copy and Quote.
  function work(narrates) {
    let group = list.at(-1);
    if (group?.t === "steps") return group;
    if (narrates) for (let i = list.length; i-- && list[i].t === "assistant";) list[i].narration = true;
    list.push(group = make({ t: "steps", cards: [] }));
    return list.at(-1);
  }

  // On reconnect, only messages after our last known item can confirm a send.
  // If the new window no longer includes that item, leave the prompt pending.
  function startFrame(frame) {
    const items = frame.items || [];
    if (frame.reset && !frame.older) {
      switchThread(frame.transcript);
      waitingForReply = undefined;
      opened = true;
    }
    replayed = null;
    if (frame.reset && sent.length) {
      const last = latestId ? items.findLastIndex(item => item.id === latestId) : -1;
      replayed = new WeakSet(last < 0 ? items : items.slice(0, last + 1));
    }
    if (frame.reset || items.length) latestId = items.at(-1)?.id;
  }

  // Claude can replace an image path with a numbered placeholder. Keep the
  // surrounding words and the order, including ordinary filenames in prose.
  function imageEcho(prompt) {
    const paths = chatImagePaths(prompt);
    if (!paths.length) return null;
    let words = prompt, expanded = prompt;
    for (let i = paths.length - 1; i >= 0; i--) {
      const { index, text: path } = paths[i];
      words = words.slice(0, index) + words.slice(index + path.length);
      expanded = expanded.slice(0, index) + `[Image #${i + 1}]` + expanded.slice(index + path.length);
    }
    // A bare placeholder cannot distinguish one image from another.
    return words.trim() ? expanded.trim() : null;
  }

  // `saved` is the message as sent: a `!` command's comes from its note.
  function echoedText(item, saved = savedPrompt(item.text || "")) {
    const text = item.text || "";
    waitingForReply = undefined;
    if (!replayed?.has(item)) {
      const match = sent.find(w => w.pending && savedPrompt(w.prompt) === saved);
      const image = !match && sent.find(w => w.pending && w.imageEcho === saved);
      if (match || image) {
        matchedId = item.id;
        waitingForReply = match || image;
        delivery.forget(waitingForReply.receipt);
        sent.splice(sent.indexOf(waitingForReply), 1);
        if (image) echoedImages.set(item.id, { text, expanded: image.prompt });
      }
    }
    return recordedText(item);
  }

  // Loading history must never consume a pending prompt with the same text.
  function recordedText(item) {
    const text = item.text || "";
    const echo = echoedImages.get(item.id);
    return echo?.text === text ? echo.expanded : text;
  }

  // When a reply came, and how long after the message it answers.
  function replyMeta(ts) {
    const at = Date.parse(ts);
    if (Number.isNaN(at)) return "";
    const clock = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const took = askedAt !== null && at >= askedAt && at - askedAt < 86400000 ? at - askedAt : null;
    return took === null ? clock : `Replied in ${duration(took)} · ${clock}`;
  }
  // A subagent: its type, what it was asked to do, its status, and its report as Markdown.
  function agentCall(item, args) {
    const title = args?.description || item.summary || "Subagent";
    const at = Date.parse(item.ts);
    const agent = make({ t: "agent", kind: args?.subagent_type || "agent", title, prompt: typeof args?.prompt === "string" ? args.prompt.trim() : "",
      status: "Running", running: true, failed: false, html: "", start: Number.isNaN(at) ? 0 : at, tail: [], open: false,
      toolId: item.tool_id || null, group: null, step: null, box: null, cls: "chat-agent" });
    if (item.tool_id) activity.agents.set(item.tool_id, title);
    return agent;
  }
  function agentReport(agent, item) {
    activity.agents.delete(item.tool_id);
    const end = Date.parse(item.ts);
    const took = agent.start && !Number.isNaN(end) && end >= agent.start ? ` in ${duration(end - agent.start)}` : "";
    const text = plain(item.text || "").trim();
    Object.assign(agent, { running: false, failed: !!item.error, status: `${item.error ? "Failed" : "Done"}${took}`,
      html: text ? renderSafeMarkdown(text, { links: true, imageLinks: true }) : "" });
  }
  // The API's own tools come as content blocks the core can't name: server_tool_use, then its result.
  function serverCall(item) {
    const args = parse(item.text) || {};
    const name = args.name || (item.summary === "server_tool_use" ? "server tool" : item.summary.replace(/_tool_use$/, ""));
    const input = args.input && typeof args.input === "object" ? args.input : args;
    const detail = String(input.query || input.url || input.code || "");
    const label = serverTools[name] || name.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
    const call = card("chat-tool chat-server", "", Object.keys(input).length ? JSON.stringify(input, null, 2) : null);
    Object.assign(call, { tool: true, name: label, label: detail });
    if (args.id) { call.toolId = args.id; calls.set(args.id, call); }
    activity.call = { id: args.id, label: `${label} ${detail}`.trim() };
    return call;
  }
  function serverResult(item) {
    const args = parse(item.text);
    const content = Array.isArray(args?.content) ? args.content : null;
    const text = content ? content.map(r => [r?.title, r?.url].filter(Boolean).join(" — ")).filter(Boolean).join("\n") : item.text;
    const out = { k: "result", error: false, text: text || "(no output)" };
    if (activity.call?.id === args?.tool_use_id) activity.call = null;
    const call = calls.get(args?.tool_use_id);
    if (call) { call.tail.push(out); return null; }
    const row = card("chat-tool chat-server", "Result");
    row.tail.push(out);
    return row;
  }

  function render(item, older) {
    let row;
    switch (item.kind) {
      case "text":
        if (item.role === "user") {
          const text = older ? recordedText(item) : echoedText(item);
          row = make({ t: "user", parts: userParts(text), tail: [], matched: !!item.id && matchedId === item.id });
          const at = Date.parse(item.ts);
          askedAt = Number.isNaN(at) ? null : at;
          activity.call = null;
          // A new message starts a new turn: a subagent that never reported was stopped.
          for (const toolId of activity.agents.keys()) {
            const agent = calls.get(toolId);
            if (agent) Object.assign(agent, { running: false, status: "Stopped" });
          }
          activity.agents.clear();
          break;
        }
        // A fast turn can finish between two state snapshots. Only a reply
        // after our own echo counts. Rebuilding older history cannot finish it.
        if (!older && waitingForReply) {
          waitingForReply.answered = true;
          waitingForReply = undefined;
        }
        row = make({ t: "assistant", html: renderSafeMarkdown(item.text || "", { links: true, imageLinks: true }), cut: !!(item.cut || item.images),
          text: item.text || "", meta: replyMeta(item.ts), narration: false });
        activity.call = null;
        break;
      case "thinking":
        row = card("chat-thinking", "Thinking", item.text);
        break;
      case "tool_call": {
        const args = parse(item.text);
        if (item.tool === "Write" && /\/\.claude\/plans\/[^/]+\.md$/.test(args?.file_path || "")) planText = args.content;
        if (isAgent(item.tool)) {
          row = agentCall(item, args);
          if (item.tool_id) { calls.set(item.tool_id, row); inputs.set(item.tool_id, { tool: item.tool, args }); }
          activity.call = null;
          break;
        }
        const ask = item.tool === "AskUserQuestion" ? question(args) : item.tool === "ExitPlanMode" ? plan(args) : null;
        const diff = editDiff(item);
        const label = item.tool === "Bash" && typeof args?.description === "string" ? args.description : short(item.summary);
        const call = ask || card("chat-tool", "", diff ? null : inputText(item, args));
        if (!ask) Object.assign(call, { tool: true, name: toolName(item.tool) ?? "", label: label || "" });
        if (item.tool_id) { call.toolId = item.tool_id; calls.set(item.tool_id, call); inputs.set(item.tool_id, { tool: item.tool, args }); }
        if (/^(TaskStop|KillShell)$/.test(item.tool)) shells.delete(args?.task_id || args?.shell_id);
        if (!ask) activity.call = { id: item.tool_id, label: `${call.name} ${call.label}`.trim() };
        row = call;
        const shown = diff || (!ask && chartFor(item.tool, args));
        if (shown) {
          row = change(call);
          if (diff) row.diff = diff; else row.chart = markRaw(shown);
        }
        break;
      }
      case "tool_result": {
        const out = { k: "result", error: !!item.error, text: plain(item.text || "") || "(no output)" };
        const call = calls.get(item.tool_id);
        if (activity.call?.id === item.tool_id) activity.call = null;
        if (call?.t === "agent") {
          agentReport(call, item);
          links(call, item);
          if (item.cut || item.images) call.tail.push({ k: "cut" });
          return;
        }
        const patch = patchDiff(item, call?.label);
        const pr = prFrom(inputs.get(item.tool_id), item);
        if (pr) activity.pr = pr;
        if (call) {
          if (!answers(call, item)) call.tail.push(out);
          const shell = /running in background with ID: (\w+)/.exec(item.text || "");
          if (shell) shells.set(shell[1], call.label || shell[1]);
          links(call, item);
          // The file's own patch, with line numbers, replaces a diff drawn from the input.
          if (patch) {
            const box = change(call, true);
            box.diff = null;
            box.patches.push(patch);
          }
          if (item.cut || item.images) call.tail.push({ k: "cut" });
          return;
        }
        row = card("chat-tool", "Result");
        row.tail.push(out);
        if (patch) { row = change(row); row.patches.push(patch); }
        break;
      }
      case "note":
        if (item.summary === "image" && !item.text) { list.push(make({ t: "cut", text: "Image not shown in chat" })); return; }
        // A `!` command run in Claude's shell mode, then what it printed: one small terminal.
        if (item.summary === "bash-input") {
          if (!older) echoedText(item, shellPrompt(item));
          row = make({ t: "shell", cmd: tagText(item.text, "bash-input").trim(), out: "", err: "", running: true, tail: [],
            matched: !!item.id && matchedId === item.id });
          const at = Date.parse(item.ts);
          askedAt = Number.isNaN(at) ? null : at;
          break;
        }
        if (item.summary === "bash-stdout") {
          const out = plain(tagText(item.text, "bash-stdout")).replace(/\n+$/, "");
          const err = plain(tagText(item.text, "bash-stderr")).replace(/\n+$/, "");
          const last = list.at(-1);
          // Output whose command is on an earlier page still shows, without the command.
          if (last?.t !== "shell" || !last.running) { row = make({ t: "shell", cmd: null, out, err, running: false, tail: [] }); break; }
          Object.assign(last, { out, err, running: false });
          if (item.cut) last.tail.push({ k: "cut" });
          return;
        }
        // A background task's update is part of the work, not a message.
        row = card(item.summary === "task-notification" ? "chat-event" : "chat-note", String(noteTitle(item)), item.text);
        if (item.summary === "task-notification" && !/<status>running<\/status>/.test(item.text || ""))
          shells.delete(/<task-id>(\w+)<\/task-id>/.exec(item.text || "")?.[1]);
        break;
      default:
        if (/_tool_use$/.test(item.summary || "")) { row = serverCall(item); break; }
        if (/_tool_result$/.test(item.summary || "")) { row = serverResult(item); if (!row) return; break; }
        row = card("chat-unknown", `Not shown in chat: ${item.summary || item.kind}`, item.text);
        row.tail.push({ k: "terminal" });
    }
    // An assistant message carries its own cut line in its markup.
    if ((item.cut || item.images) && row.t !== "assistant") {
      if (row.t === "change") row.cut = true; else row.tail.push({ k: "cut" });
    }
    // Calls, with any diff below them, and thinking fold into one line of work. A chart stays out: Claude drew it to be seen.
    // So do the API's own tools and anything the chat can't draw: they are part of the work.
    const fold = ["thinking", "tool_call", "tool_result", "unknown"].includes(item.kind)
      && (row.t === "card" || row.t === "agent" || (row.t === "change" && !row.chart)) || row.cls === "chat-event";
    // Keep the transcript ID for scroll restoration. The Vue key is local to this render.
    if (!fold) { row.itemId = item.id; list.push(row); return; }
    // An update can arrive after the reply. The reply stays one.
    const group = work(row.cls !== "chat-event");
    group.itemId ??= item.id;
    row.group = group;
    // Subagents started together share one block.
    if (row.t === "agent") {
      let block = group.cards.at(-1);
      if (block?.t !== "agents") group.cards.push(block = make({ t: "agents", agents: [] }));
      block.agents.push(row);
      return;
    }
    group.cards.push(row);
  }

  return {
    list,
    leave,
    shells,
    sent,
    delivery,
    activity,
    prepend(page) {
      this.apply({ ...page, items: page.items.concat(loaded), reset: true, older: true });
    },
    // A message sent from here shows at once, faded, until the transcript brings it back.
    send(prompt) {
      // A message that didn't send makes way for the next try.
      for (const w of sent.filter(w => w.failed)) sent.splice(sent.indexOf(w), 1);
      const command = savedPrompt(prompt).startsWith("!") ? savedPrompt(prompt).slice(1) : null;
      const mine = command === null
        ? make({ t: "user", parts: userParts(prompt), tail: [], prompt, imageEcho: imageEcho(prompt), pending: true, failed: false })
        : make({ t: "shell", cmd: command, out: "", err: "", running: false, tail: [], prompt, imageEcho: null, pending: true, failed: false });
      mine.receipt = delivery.begin(prompt, latestId);
      sent.push(mine);
      return mine;
    },
    // It stays, marked, unless the transcript already brought it back.
    fail(mine) {
      delivery.forget(mine.receipt);
      mine.pending = false;
      mine.failed = true;
    },
    dismiss(mine) {
      delivery.forget(mine.receipt);
      const i = sent.indexOf(mine);
      if (i >= 0) sent.splice(i, 1);
    },
    apply(frame) {
      startFrame(frame);
      delivery.verify(frame);
      if (frame.reset) {
        list.splice(0);
        loaded = frame.before ? frame.items.slice() : null;
        calls.clear();
        inputs.clear();
        shells.clear();
        linked.clear();
        planText = null;
        activity.call = null;
        activity.agents.clear();
        activity.pr = null;
        askedAt = null;
      } else if (loaded) {
        for (const item of frame.items || []) loaded.push(item);
      }
      const before = frame.reset ? null : new Set(list);
      for (const item of frame.items || []) render(item, frame.older);
      if (before) for (const node of list) if (!before.has(node) && node.t !== "user") node.fresh = true;
    },
  };
}
