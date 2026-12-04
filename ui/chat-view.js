import { renderSafeMarkdown } from "./iphone-markdown.js";
import "./chat-view.css";

const OLD_CORE = 'unknown method "Conversation"';

// Renders the core's chat items. Everything but assistant text is set as
// text: tool output and notes are untrusted.
export function mountChat(el, { invoke, Channel, host, id, onTerminal }) {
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

  const node = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  };
  function terminalButton() {
    const b = node("button", "chat-open-terminal", "Open in terminal");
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
  function patchDiff(item) {
    if (!Array.isArray(item.patch) || !item.patch.length) return null;
    const box = node("div", "chat-patch");
    for (const file of item.patch) {
      box.append(node("p", "chat-diff-file", file.file || ""));
      const pre = node("pre", "chat-diff");
      for (const hunk of file.hunks || []) {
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
        if (item.role === "user") row = node("div", "chat-msg user", item.text);
        else { row = node("div", "chat-msg assistant"); row.innerHTML = renderSafeMarkdown(item.text || ""); }
        break;
      case "thinking":
        row = card("chat-thinking", ["Thinking"], item.text);
        break;
      case "tool_call": {
        const diff = editDiff(item);
        row = card("chat-tool", [node("strong", "", item.tool), " ", node("span", "", item.summary || "")], diff ? null : item.text);
        // Edits open, as the terminal shows them.
        if (diff) { row.append(diff); row.open = true; }
        if (item.tool_id) { row.dataset.toolId = item.tool_id; calls.set(item.tool_id, row); }
        break;
      }
      case "tool_result": {
        const out = node("pre", item.error ? "chat-result error" : "chat-result", item.text || "(no output)");
        const call = calls.get(item.tool_id);
        const patch = patchDiff(item);
        if (call) {
          call.append(out);
          // The file's own patch, with line numbers, replaces a diff drawn from the input.
          if (patch) { for (const d of call.querySelectorAll(".chat-diff")) d.remove(); call.append(patch); call.open = true; }
          if (item.cut || item.images) call.append(shortened("Shortened. Open in terminal for all of it."));
          return;
        }
        row = card("chat-tool", ["Result"]);
        row.append(out);
        if (patch) row.append(patch);
        break;
      }
      case "note":
        row = card("chat-note", [item.summary], item.text);
        break;
      default:
        row = card("chat-unknown", [`Not shown in chat: ${item.summary || item.kind}`], item.text);
        row.append(terminalButton());
    }
    if (item.cut || item.images) row.append(shortened("Shortened. Open in terminal for all of it."));
    list.append(row);
  }

  function apply(frame) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    status.textContent = "";
    if (frame.reset) {
      list.replaceChildren();
      calls.clear();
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
