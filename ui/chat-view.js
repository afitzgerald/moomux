import { renderSafeMarkdown } from "./iphone-markdown.js";
import "./chat-view.css";

const OLD_CORE = 'unknown method "Conversation"';

// Renders the core's chat items. Everything but assistant text is set as
// text: tool output and notes are untrusted.
export function mountChat(el, { invoke, Channel, host, id, root, onTerminal }) {
  let live = true;
  let retry;
  const status = document.createElement("p");
  status.className = "chat-status";
  status.setAttribute("role", "status");
  const list = document.createElement("div");
  list.className = "chat-list";
  list.setAttribute("role", "log");
  el.replaceChildren(status, list);
  const calls = new Map();
  // The run of tool calls and thinking since the last message, folded.
  let run = null;

  const node = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  };
  // Paths in the session's folder show from it; others stay whole.
  const short = path => root && path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  // mcp__claude_ai_Claude_Docs__update -> "Claude Docs: update"
  const toolName = tool => {
    const m = /^mcp__(.+?)__(.+)$/.exec(tool || "");
    if (!m) return tool;
    const words = text => text.replace(/_/g, " ");
    return `${words(m[1].replace(/^claude_ai_|^plugin_[^_]+_/, ""))}: ${words(m[2])}`;
  };
  function terminalButton(text = "Open in terminal") {
    const b = node("button", "chat-open-terminal", text);
    b.type = "button";
    b.onclick = onTerminal;
    return b;
  }
  const shortened = text => { const p = node("p", "chat-cut", text); p.append(" ", terminalButton()); return p; };
  function card(className, title, body) {
    const d = node("details", `chat-card ${className}`);
    const s = node("summary");
    s.append(...title);
    d.append(s);
    if (body) d.append(node("pre", "", body));
    return d;
  }

  const parse = text => { try { const v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; } };
  // A call's input as plain text: a Bash command as typed, other tools as key: value lines.
  function inputText(item, args) {
    if (!args) return item.text;
    if (item.tool === "Bash" && typeof args.command === "string") return args.command;
    return Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
  }
  // Tool output without terminal color codes. ponytail: stripped, not drawn in color.
  const plain = text => text.replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
  const noteTitle = item => item.summary === "compacted" ? "Conversation compacted"
    : item.summary === "task-notification" ? /<summary>([^<]*)<\/summary>/.exec(item.text || "")?.[1] || "Background task update"
    : item.summary;

  // A user's message. Pasted text drops its tags; a long paste folds.
  function userText(text) {
    const row = node("div", "chat-msg user");
    const parts = text.trim().split(/<pasted_content[^>]*>\n?([\s\S]*?)\n?<\/pasted_content[^>]*>/);
    const folds = i => i % 2 === 1 && i < parts.length && parts[i].split("\n").length > 8; // odd parts are pastes
    parts.forEach((part, i) => {
      if (folds(i)) {
        const d = node("details", "chat-paste");
        d.append(node("summary", "", `Pasted text · ${part.split("\n").length} lines`), part);
        row.append(d);
        return;
      }
      if (i % 2 === 0 && folds(i - 1)) part = part.replace(/^\n/, "");
      if (i % 2 === 0 && folds(i + 1)) part = part.replace(/\n$/, "");
      if (part) row.append(part);
    });
    return row;
  }

  // A question Claude waits on: each option, its preview, and where to answer.
  function question(args) {
    if (!Array.isArray(args?.questions)) return null;
    const box = node("div", "chat-ask");
    for (const q of args.questions) {
      box.append(node("p", "chat-ask-q", q?.question || ""));
      const options = node("ol");
      for (const o of Array.isArray(q?.options) ? q.options : []) {
        const li = node("li");
        li.append(node("strong", "", o?.label || ""));
        if (o?.description) li.append(" ", node("span", "chat-ask-d", o.description));
        if (o?.preview) li.append(node("pre", "", o.preview));
        options.append(li);
      }
      box.append(options);
    }
    box.append(terminalButton("Answer in terminal"));
    return box;
  }

  // A plan Claude waits on approval for, drawn as markdown.
  function plan(args) {
    if (typeof args?.plan !== "string") return null;
    const box = node("div", "chat-ask chat-plan");
    const body = node("div", "chat-msg assistant");
    body.innerHTML = renderSafeMarkdown(args.plan);
    box.append(node("p", "chat-ask-q", "Plan for approval"), body, terminalButton("Answer in terminal"));
    return box;
  }

  // A call that changed files: the call stays closed and its diff shows
  // below it, so the command and output only show when opened.
  function change(call) {
    if (call.parentElement?.classList.contains("chat-change")) return call.parentElement;
    const box = node("div", "chat-change");
    call.replaceWith(box);
    box.append(call);
    return box;
  }

  // An Edit, MultiEdit or Write input as a diff. Lines both sides share at
  // the start and end are context; the rest show removed, then added.
  // ponytail: a trim, not a line diff, and no line numbers; the core's
  // toolUseResult.structuredPatch would give both.
  function editDiff(item) {
    let input;
    try { input = JSON.parse(item.text); } catch { return null; }
    const edits = item.tool === "Write" ? [{ old_string: "", new_string: input?.content }]
      : item.tool === "MultiEdit" ? input?.edits : item.tool === "Edit" ? [input] : null;
    if (!Array.isArray(edits) || !edits.every(e => typeof e?.old_string === "string" && typeof e?.new_string === "string")) return null;
    const pre = node("pre", "chat-diff");
    const lines = (className, mark, list) => { for (const l of list) pre.append(node("span", className, `${mark} ${l}`)); };
    for (const { old_string, new_string } of edits) {
      const a = old_string ? old_string.split("\n") : [], b = new_string ? new_string.split("\n") : [];
      let head = 0, tail = 0;
      while (head < a.length && head < b.length && a[head] === b[head]) head++;
      while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
      lines("chat-same", " ", a.slice(0, head));
      lines("chat-del", "-", a.slice(head, a.length - tail));
      lines("chat-add", "+", b.slice(head, b.length - tail));
      lines("chat-same", " ", a.slice(a.length - tail));
    }
    return pre;
  }

  // The files a call changed, as the terminal shows them: each line numbered
  // in the file it is from (removed: old, otherwise new).
  function patchDiff(item, named) {
    if (!Array.isArray(item.patch) || !item.patch.length) return null;
    const box = node("div", "chat-patch");
    for (const file of item.patch) {
      if (short(file.file) !== named) box.append(node("p", "chat-diff-file", short(file.file) || ""));
      const pre = node("pre", "chat-diff");
      for (const [i, hunk] of (file.hunks || []).entries()) {
        if (i) pre.append(node("span", "chat-gap", "⋯"));
        let old = hunk.old_start, now = hunk.new_start;
        for (const line of hunk.lines || []) {
          const sign = line[0];
          const number = sign === "-" ? old++ : sign === "+" ? now++ : (old++, now++);
          pre.append(node("span", sign === "-" ? "chat-del" : sign === "+" ? "chat-add" : "chat-same", `${number} ${line}`));
        }
      }
      box.append(pre);
    }
    if (item.more_files) box.append(node("p", "chat-cut", `${item.more_files} more files`));
    return box;
  }

  function render(item) {
    let row;
    switch (item.kind) {
      case "text":
        if (item.role === "user") row = userText(item.text || "");
        else { row = node("div", "chat-msg assistant"); row.innerHTML = renderSafeMarkdown(item.text || ""); }
        break;
      case "thinking":
        row = card("chat-thinking", ["Thinking"], item.text);
        break;
      case "tool_call": {
        const args = parse(item.text);
        const ask = item.tool === "AskUserQuestion" ? question(args) : item.tool === "ExitPlanMode" ? plan(args) : null;
        const diff = editDiff(item);
        const label = item.tool === "Bash" && typeof args?.description === "string" ? args.description : short(item.summary);
        const call = ask || card("chat-tool", [node("strong", "", toolName(item.tool)), " ", node("span", "", label || "")], diff ? null : inputText(item, args));
        if (item.tool_id) { call.dataset.toolId = item.tool_id; calls.set(item.tool_id, call); }
        row = call;
        if (diff) { row = change(call); row.append(diff); }
        break;
      }
      case "tool_result": {
        const out = node("pre", item.error ? "chat-result error" : "chat-result", plain(item.text || "") || "(no output)");
        const call = calls.get(item.tool_id);
        const patch = patchDiff(item, call?.querySelector("summary > span")?.textContent);
        if (call) {
          call.append(out);
          call.querySelector(":scope > .chat-open-terminal")?.remove();
          if (call.parentElement?.classList.contains("chat-steps")) count(call.parentElement);
          // The file's own patch, with line numbers, replaces a diff drawn from the input.
          if (patch) {
            const box = change(call);
            for (const d of box.querySelectorAll(":scope > .chat-diff")) d.remove();
            box.append(patch);
            unfold(box);
          }
          if (item.cut || item.images) call.append(shortened("Shortened. Open in terminal for all of it."));
          return;
        }
        row = card("chat-tool", ["Result"]);
        row.append(out);
        if (patch) { row = change(row); row.append(patch); }
        break;
      }
      case "note":
        if (item.summary === "image" && !item.text) { run = null; list.append(node("p", "chat-cut", "Image not shown in chat")); return; }
        row = card("chat-note", [noteTitle(item)], item.text);
        break;
      default:
        row = card("chat-unknown", [`Not shown in chat: ${item.summary || item.kind}`], item.text);
        row.append(terminalButton());
    }
    if (item.cut || item.images) row.append(shortened("Shortened. Open in terminal for all of it."));
    // Calls that changed files stay out, with their diff, as the terminal shows them.
    const fold = ["thinking", "tool_call", "tool_result"].includes(item.kind) && row.tagName === "DETAILS";
    if (!fold) { run = null; list.append(row); return; }
    if (!run) { run = node("details", "chat-steps"); run.append(node("summary")); list.append(run); }
    run.append(row);
    count(run);
  }

  function count(group) {
    const tools = [...group.querySelectorAll(":scope > .chat-tool > summary > strong")].map(s => s.textContent);
    if (!tools.length && !group.querySelector(":scope > .chat-card")) { if (run === group) run = null; group.remove(); return; }
    const tally = new Map();
    for (const tool of tools) tally.set(tool, (tally.get(tool) || 0) + 1);
    const names = [...tally].sort((a, b) => b[1] - a[1]).map(([tool, n]) => n > 1 ? `${tool} ${n}` : tool).join(", ");
    group.firstChild.textContent = tools.length ? `${tools.length} tool call${tools.length === 1 ? "" : "s"} · ${names}` : "Thinking";
    const failed = group.querySelectorAll(":scope > .chat-tool > .chat-result.error").length;
    if (failed) group.firstChild.append(" · ", node("span", "chat-failed", `${failed} failed`));
  }

  // A folded call that turned out to change files moves out of its run;
  // the calls after it fold again below it.
  function unfold(row) {
    const group = row.parentElement;
    if (!group.classList.contains("chat-steps")) return;
    const later = [];
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) later.push(next);
    group.after(row);
    if (later.length) {
      const rest = node("details", "chat-steps");
      rest.append(node("summary"), ...later);
      row.after(rest);
      if (run === group) run = rest;
      count(rest);
    } else if (run === group) run = null;
    count(group);
  }

  function apply(frame) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    status.textContent = "";
    if (frame.reset) {
      list.replaceChildren();
      calls.clear();
      run = null;
      if (frame.more) list.append(shortened("Earlier messages are in the terminal."));
    }
    for (const item of frame.items || []) render(item);
    if (frame.reset || atBottom) el.scrollTop = el.scrollHeight;
  }

  function connect() {
    const frames = new Channel();
    frames.onmessage = frame => { if (live) apply(frame); };
    invoke("conversation", { host, id, frames }).then(() => {}, error => {
      if (!live) return;
      const text = String(error);
      if (text.includes(OLD_CORE)) { status.textContent = "Chat needs a newer moomux on this computer."; return; }
      status.textContent = text;
      // ponytail: fixed 2 s retry like watch; back off if a refusing core gets hammered.
      retry = setTimeout(connect, 2000);
    });
  }
  connect();

  return {
    id,
    dispose() {
      live = false;
      clearTimeout(retry);
      invoke("conversation_stop").catch(() => {});
    },
  };
}
