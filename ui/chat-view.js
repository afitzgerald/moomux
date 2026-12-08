import { renderSafeMarkdown, mountMarkdownDiagrams } from "./iphone-markdown.js";
import { chartFor } from "./chat-chart.js";
import { readMenu } from "./chat-menu.js";
import { uploadDroppedFile } from "./mac-terminal-drop.js";
import { copyText } from "./clipboard.js";
import { attachmentPayload } from "./prepare-attachment.js";
import { android, desktop, ios } from "./platform-info.js";
import "./chat-view.css";

const OLD_CORE = 'unknown method "Conversation"';
// An unsent message stays with its session, across switches and restarts.
// ponytail: dropped when the session is deleted here; one deleted elsewhere leaves its draft behind.
export const draftKey = (host, id) => `chatDraft|${host}|${id}`;
// A pasted image's data: URL by its saved path, so its thumbnail comes back with the draft.
// ponytail: memory only; after a restart the draft keeps the path but not the thumbnail.
const thumbData = new Map();

// Renders the core's chat items. Everything but assistant text is set as
// text: tool output and notes are untrusted.
export function mountChat(el, { invoke, Channel, host, id, root, onTerminal, openUrl, action }) {
  let live = true;
  let retry;
  const status = document.createElement("p");
  status.className = "chat-status";
  status.setAttribute("role", "status");
  const list = document.createElement("div");
  list.className = "chat-list";
  list.setAttribute("role", "log");
  // Background shells still running, as the terminal's footer shows them.
  const running = document.createElement("p");
  running.className = "chat-running";
  running.hidden = true;
  // The composer, and above it the menu Claude waits on, if any.
  const foot = document.createElement("div");
  foot.className = "chat-foot";
  // Messages scroll in their own area; the composer stays below it.
  const scroll = document.createElement("div");
  scroll.className = "chat-scroll";
  // A message sent from here shows at once, faded, below the list, until the
  // transcript brings it back.
  const sentList = document.createElement("div");
  sentList.className = "chat-sent";
  scroll.append(status, list, sentList, running);
  el.replaceChildren(scroll, foot);
  // Keep the last message in view while the area shrinks: the keyboard, a menu, a longer message.
  // A scroll seen after the area shrank, before the observer, says nothing about the reader.
  let pinned = true, height = 0;
  scroll.addEventListener("scroll", () => {
    if (scroll.clientHeight === height) pinned = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
  });
  const fit = new ResizeObserver(() => {
    height = scroll.clientHeight;
    if (!pinned) return;
    // When the area grows (the keyboard hides), WebKit on iOS clamps scrollTop
    // but leaves its native scroll view on the old offset, and the messages
    // catch up with the message box about half a second later. Only a script
    // scroll that changes scrollTop moves that view: step off the bottom and
    // back, in the same frame.
    scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight - 1;
    scroll.scrollTop = scroll.scrollHeight;
  });
  fit.observe(scroll);
  // The Mac's right-click menu offers Open Link, which would load the page in the app.
  el.oncontextmenu = event => { if (event.target.closest?.("a[href]")) event.preventDefault(); };
  const calls = new Map();
  const inputs = new Map();
  const shells = new Map();
  const linked = new Set();
  // The last plan Claude wrote to its plans folder; ExitPlanMode's input no longer carries it.
  let planText = null;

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

  // Sent messages the transcript hasn't brought back yet, oldest first.
  const waiting = [];
  // Claude Code turns an attached image's path into [Image #1].
  const gist = text => text.replace(/\[Image #\d+\]|\S+\.(png|jpe?g|gif|webp|heic)\b/gi, "").replace(/\s+/g, " ").trim();
  // The transcript's user message replaces the one sent from here: the same
  // text, or else the oldest, since a new frame's message is most likely the
  // one just sent. A reset frame replays history, so only the same text.
  // Ones sent before it that never came back (a command like /clear) go too.
  // ponytail: one that never comes back stays faded until a later one does.
  function echoed(text, any) {
    const i = waiting.findIndex(w => gist(w.prompt) === gist(text));
    if (i < 0 && !any) return;
    for (const w of waiting.splice(0, Math.max(i, 0) + 1)) w.row.remove();
  }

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

  // A question Claude waits on: each option and its preview. The menu above
  // the message box answers it.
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
    return box;
  }

  // A link a call made (an artifact, a pull request), shown below its call or run.
  function link(call, prefix, label, url) {
    if (linked.has(url)) return;
    linked.add(url);
    const a = node("a", "", label);
    a.href = url;
    const row = node("p", "chat-link");
    row.append(prefix, a);
    (call.closest(".chat-steps") || call.closest(".chat-change") || call).after(row);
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
  function showRunning() {
    running.hidden = !shells.size;
    running.textContent = `${shells.size} shell${shells.size === 1 ? "" : "s"} running: ${[...shells.values()].join(", ")}`;
  }

  // A Copy button on each code block. It copies the fence's text as written,
  // without the newline before the closing fence.
  function copyButtons(msg) {
    for (const pre of msg.querySelectorAll("pre:not([data-mermaid-fence])")) {
      const box = node("div", "chat-code");
      const b = node("button", "chat-copy", "Copy");
      b.type = "button";
      let reset;
      b.onclick = async () => {
        try { await copyText(pre.textContent.replace(/\n$/, "")); b.textContent = "Copied"; }
        catch { b.textContent = "Couldn’t copy"; }
        clearTimeout(reset);
        reset = setTimeout(() => { b.textContent = "Copy"; }, 1500);
      };
      pre.replaceWith(box);
      box.append(pre, b);
    }
  }

  // A plan Claude waits on approval for, drawn as markdown.
  function plan(args) {
    const text = typeof args?.plan === "string" ? args.plan : planText;
    if (typeof text !== "string") return null;
    const box = node("div", "chat-ask chat-plan");
    const body = node("div", "chat-msg assistant");
    body.innerHTML = renderSafeMarkdown(text, { links: true });
    copyButtons(body);
    box.append(node("p", "chat-ask-q", "Plan for approval"), body);
    return box;
  }

  // An answered question or plan: each answer under its question, or
  // "Approved". False when the result has another shape; it then shows as is.
  function answers(call, item) {
    const tool = inputs.get(item.tool_id)?.tool;
    if (tool === "ExitPlanMode" && /approved your plan/.test(item.text || "")) {
      call.append(node("p", "chat-ask-a", "Approved"));
      return true;
    }
    if (tool !== "AskUserQuestion") return false;
    const pairs = [...(item.text || "").matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)];
    for (const [, q, a] of pairs) {
      const answer = node("p", "chat-ask-a", `Answer: ${a}`);
      const options = [...call.querySelectorAll(":scope > .chat-ask-q")].find(p => p.textContent === q)?.nextElementSibling;
      options ? options.after(answer) : call.append(answer);
    }
    return pairs.length > 0;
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
    // A chart stays out of the work log: Claude drew it to be seen.
    let row, chart = false;
    switch (item.kind) {
      case "text":
        if (item.role === "user") {
          echoed(item.text || "", !replaying);
          row = userText(item.text || "");
        }
        else {
          row = node("div", "chat-msg assistant");
          row.innerHTML = renderSafeMarkdown(item.text || "", { links: true });
          copyButtons(row);
          enrich(row);
          mountMarkdownDiagrams(row);
        }
        break;
      case "thinking":
        row = card("chat-thinking", ["Thinking"], item.text);
        break;
      case "tool_call": {
        const args = parse(item.text);
        if (item.tool === "Write" && /\/\.claude\/plans\/[^/]+\.md$/.test(args?.file_path || "")) planText = args.content;
        const ask = item.tool === "AskUserQuestion" ? question(args) : item.tool === "ExitPlanMode" ? plan(args) : null;
        const diff = editDiff(item);
        const label = item.tool === "Bash" && typeof args?.description === "string" ? args.description : short(item.summary);
        const call = ask || card("chat-tool", [node("strong", "", toolName(item.tool)), " ", node("span", "", label || "")], diff ? null : inputText(item, args));
        if (item.tool_id) { call.dataset.toolId = item.tool_id; calls.set(item.tool_id, call); inputs.set(item.tool_id, { tool: item.tool, args }); }
        if (/^(TaskStop|KillShell)$/.test(item.tool)) shells.delete(args?.task_id || args?.shell_id);
        row = call;
        const shown = diff || (!ask && chartFor(item.tool, args));
        if (shown) { row = change(call); row.append(shown); chart = !diff; }
        break;
      }
      case "tool_result": {
        const out = node("pre", item.error ? "chat-result error" : "chat-result", plain(item.text || "") || "(no output)");
        const call = calls.get(item.tool_id);
        const patch = patchDiff(item, call?.querySelector("summary > span")?.textContent);
        if (call) {
          if (!answers(call, item)) call.append(out);
          call.querySelector(":scope > .chat-open-terminal")?.remove();
          const shell = /running in background with ID: (\w+)/.exec(item.text || "");
          if (shell) shells.set(shell[1], call.querySelector("summary > span")?.textContent || shell[1]);
          links(call, item);
          if (call.closest(".chat-steps")) count(call.closest(".chat-steps"));
          // The file's own patch, with line numbers, replaces a diff drawn from the input.
          if (patch) {
            const box = change(call);
            for (const d of box.querySelectorAll(":scope > .chat-diff")) d.remove();
            box.append(patch);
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
        if (item.summary === "image" && !item.text) { list.append(node("p", "chat-cut", "Image not shown in chat")); return; }
        row = card("chat-note", [noteTitle(item)], item.text);
        if (item.summary === "task-notification" && !/<status>running<\/status>/.test(item.text || ""))
          shells.delete(/<task-id>(\w+)<\/task-id>/.exec(item.text || "")?.[1]);
        break;
      default:
        row = card("chat-unknown", [`Not shown in chat: ${item.summary || item.kind}`], item.text);
        row.append(terminalButton());
    }
    if (item.cut || item.images) row.append(shortened("Shortened. Open in terminal for all of it."));
    // Calls, with any diff below them, and thinking fold into the work log.
    const fold = ["thinking", "tool_call", "tool_result"].includes(item.kind) && !chart
      && (row.tagName === "DETAILS" || row.classList.contains("chat-change"));
    if (!fold) { list.append(row); return; }
    stepCalls().append(row);
    count(row.closest(".chat-steps"));
  }

  // The work log: the calls and thinking between a message and Claude's reply,
  // in one closed card. Each step is what Claude said, then the calls it made.
  const log = () => { const d = node("details", "chat-steps"); d.append(node("summary")); return d; };
  const step = said => {
    const s = node("div", "chat-step");
    s.append(...said, node("div", "chat-calls"));
    return s;
  };
  // A call joins the log the list ends with. Claude's text since then was
  // narrating the work, not replying, so it moves in as the next step.
  function stepCalls() {
    const said = [];
    for (let n = list.lastElementChild; n?.matches(".chat-msg.assistant"); n = n.previousElementSibling) said.unshift(n);
    let group = said.length ? said[0].previousElementSibling : list.lastElementChild;
    if (!group?.classList.contains("chat-steps")) {
      group = log();
      said.length ? said[0].before(group) : list.append(group);
    }
    if (said.length || !group.lastElementChild.classList.contains("chat-step")) group.append(step(said));
    return group.lastElementChild.lastElementChild;
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  function count(group) {
    const tools = group.querySelectorAll(".chat-tool").length;
    const steps = group.querySelectorAll(":scope > .chat-step").length;
    group.firstChild.replaceChildren(node("strong", "", "Work log"),
      node("span", "chat-steps-count", tools ? `${plural(steps, "step")} · ${plural(tools, "tool call")}` : "Thinking"));
    const failed = group.querySelectorAll(".chat-tool > .chat-result.error").length;
    if (failed) group.firstChild.append(node("span", "chat-failed", `${failed} failed`));
  }

  // Claude's reply, made easier to act on: bullets that each start with a bold
  // label read as a definition list, a pull request's bare URL as a card, and a
  // slash command in code as a button that sends it.
  function enrich(msg) {
    for (const ul of msg.querySelectorAll("ul")) {
      const items = [...ul.children];
      const labels = items.map(li => {
        const b = (li.firstElementChild?.tagName === "P" ? li.firstElementChild : li).firstChild;
        return b?.nodeName === "STRONG" && (/:$/.test(b.textContent) || /^:/.test(b.nextSibling?.textContent || "")) ? b : null;
      });
      if (!labels.every(Boolean)) continue;
      const dl = node("dl", "chat-defs");
      items.forEach((li, i) => {
        const b = labels[i], rest = b.nextSibling;
        b.remove();
        if (rest?.nodeType === Node.TEXT_NODE) rest.textContent = rest.textContent.replace(/^:?\s*/, "");
        const dd = node("dd");
        const only = li.children.length === 1 && li.firstElementChild.tagName === "P" ? li.firstElementChild : li;
        dd.append(...only.childNodes);
        dl.append(node("dt", "", b.textContent.replace(/:$/, "")), dd);
      });
      ul.replaceWith(dl);
    }
    for (const a of msg.querySelectorAll("a[href]")) {
      const pr = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)\/?$/.exec(a.getAttribute("href"));
      if (!pr || a.textContent !== a.getAttribute("href")) continue;
      a.className = "chat-pr";
      a.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.7"/><circle cx="4" cy="12.5" r="1.7"/><circle cx="12" cy="12.5" r="1.7"/><path d="M4 5.2v5.6M12 10.8V7a2 2 0 0 0-2-2H8.5M10 3.3L8.3 5 10 6.7"/></svg>`;
      a.append(node("span", "chat-pr-name", `${pr[1]} #${pr[2]}`), node("span", "chat-pr-open", "View on GitHub"));
    }
    // ponytail: any one-word /name in code, so `/tmp` would be a button too; the session's command list would settle it.
    for (const code of msg.querySelectorAll(":not(pre) > code")) {
      if (!/^\/[a-z][\w:-]*$/.test(code.textContent) || /^\/(tmp|etc|usr|var|opt|bin|sbin|dev|home|root|private|proc|sys|lib|mnt|srv)$/.test(code.textContent)) continue;
      const b = node("button", "chat-command");
      b.type = "button";
      b.title = `Send ${code.textContent}`;
      b.onclick = () => submit(code.textContent);
      code.replaceWith(b);
      b.append(code);
    }
  }

  let replaying = false;
  function apply(frame) {
    replaying = frame.reset;
    const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
    status.textContent = "";
    if (frame.reset) {
      list.replaceChildren();
      calls.clear();
      inputs.clear();
      shells.clear();
      linked.clear();
      planText = null;
      if (frame.more) list.append(shortened("Earlier messages are in the terminal."));
    }
    for (const item of frame.items || []) render(item);
    showRunning();
    if (frame.reset || atBottom) scroll.scrollTop = scroll.scrollHeight;
  }

  const menu = node("div", "chat-menu");
  menu.hidden = true;
  const error = node("p", "chat-compose-error");
  error.setAttribute("role", "alert");
  const form = node("form", "chat-compose");
  const box = node("textarea");
  box.rows = 1;
  box.placeholder = "Message Claude";
  box.setAttribute("aria-label", "Message");
  const file = node("input");
  file.type = "file";
  file.multiple = true;
  file.hidden = true;
  // Attach and Send are icons; their names stay for screen readers and tooltips.
  const iconButton = (className, name, title, path) => {
    const b = node("button", className);
    b.setAttribute("aria-label", name);
    b.title = title;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
    return b;
  };
  const attach = iconButton("chat-attach", "Attach", "Attach a file",
    "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48");
  attach.type = "button";
  attach.onclick = () => file.click();
  const send = iconButton("chat-send", "Send", "Send (Enter)", "M12 19V5M5 12l7-7 7 7");
  send.type = "submit";
  // A phone holds the mic to talk; a computer clicks it to start and again to stop.
  const micLabel = recording => desktop ? (recording ? "Click to stop" : "Click to talk") : "Hold to talk";
  const mic = iconButton("chat-mic", micLabel(false), micLabel(false),
    "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3");
  mic.type = "button";
  form.append(attach, box, mic, send, file);
  // While Claude works a line says so, with the time, so a long turn doesn't
  // look stuck. A sent message counts as work until the session's state
  // catches up, since its snapshot can lag the send.
  const busy = node("div", "chat-busy");
  const busyText = node("span");
  busyText.setAttribute("role", "status");
  // Stop presses Escape, for a phone without a keyboard.
  const stop = node("button", "chat-stop", "Stop");
  stop.type = "button";
  stop.onclick = interrupt;
  busy.append(busyText, stop);
  busy.hidden = true;
  // Attached images show as thumbnails above the box until sent or their
  // path is taken out of the message.
  const thumbs = node("div", "chat-thumbs");
  foot.append(busy, menu, error, thumbs, form);
  const addThumb = (src, alt) => {
    const thumb = node("span", "chat-thumb");
    const img = node("img");
    img.src = src;
    img.alt = alt;
    thumb.append(img);
    thumbs.append(thumb);
    return thumb;
  };
  const dropThumb = t => { thumbData.delete(t.dataset.path); t.remove(); };
  const syncThumbs = () => {
    for (const t of [...thumbs.children]) if (t.dataset.path && !box.value.includes(t.dataset.path)) dropThumb(t);
  };
  let current = "", sending = false, sentAt = 0, since = Date.now(), ticking;
  const justSent = () => sentAt && Date.now() - sentAt < 8000;
  function showBusy() {
    clearTimeout(ticking);
    busy.hidden = !live || !(sending || current === "working" || (justSent() && current !== "needs-input"));
    if (busy.hidden) return;
    const s = Math.floor((Date.now() - since) / 1000);
    busyText.textContent = sending ? "Sending" : `Working · ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}`;
    stop.hidden = sending;
    ticking = setTimeout(showBusy, 1000);
  }
  // Escape interrupts Claude, as it does in the terminal, unless a popup or
  // dialog took it first. Only while Claude works or shows a menu: idle, a
  // second Escape would open the pane's rewind list out of sight.
  function interrupt() {
    action("SendKeys", { id, keys: ["Escape"] }).catch(e => { if (live) error.textContent = String(e); });
  }
  const onKey = event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat ||
        (busy.hidden && menu.hidden) || document.querySelector("dialog[open]") ||
        (!el.contains(event.target) && event.target !== document.body)) return;
    event.preventDefault();
    interrupt();
  };
  document.addEventListener("keydown", onKey);
  // A click in the chat puts the cursor in the message box, so typing needs
  // no aim. Links, controls and the menu keep their click, and a drag that
  // selected text keeps it. On a touch screen focus raises the keyboard over
  // the chat, so only a tap on empty space does.
  // Every link in the chat (Markdown in messages and plans, and the links calls
  // made) opens in the system browser, never in the app's webview.
  el.onclick = event => {
    const t = event.target;
    const a = t.closest("a[href]");
    if (a) {
      event.preventDefault();
      Promise.resolve(openUrl?.(a.href)).catch(() => {});
      return;
    }
    if (t.closest("a, button, input, textarea, select, summary, img, [tabindex], .chat-menu") || !getSelection().isCollapsed) return;
    if (matchMedia("(pointer: coarse)").matches && ![el, scroll, list, sentList, foot, form].includes(t)) return;
    box.focus({ preventScroll: true });
  };
  const grow = () => { box.style.height = "auto"; box.style.height = `${Math.min(box.scrollHeight, 160)}px`; };
  const draft = draftKey(host, id);
  const keep = () => box.value ? localStorage.setItem(draft, box.value) : localStorage.removeItem(draft);
  box.value = localStorage.getItem(draft) || "";
  for (const [path, src] of thumbData) if (box.value.includes(path)) addThumb(src, path.split("/").pop()).dataset.path = path;
  grow();
  box.oninput = () => { grow(); syncThumbs(); keep(); };
  // Enter sends, Shift+Enter is a new line. A phone has no Shift: there
  // Enter is a new line and Send sends.
  box.onkeydown = event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    form.requestSubmit();
  };
  form.onsubmit = event => {
    event.preventDefault();
    submit(box.value);
  };
  // Sends the message box, or a command Claude named in its reply.
  async function submit(prompt) {
    if (!prompt.trim() || send.disabled) return;
    // A message that didn't send makes way for the next try.
    for (const b of sentList.querySelectorAll(".failed")) b.remove();
    const mine = { prompt, row: userText(prompt) };
    mine.row.classList.add("pending");
    waiting.push(mine);
    sentList.append(mine.row);
    scroll.scrollTop = scroll.scrollHeight;
    // The box empties at once too; its draft and thumbnails wait for the send.
    const fromBox = box.value === prompt;
    if (fromBox) { box.value = ""; grow(); thumbs.style.display = "none"; }
    send.disabled = sending = true;
    error.textContent = "";
    showBusy();
    try {
      await action("SendPrompt", { id, prompt });
      sentAt = Date.now();
      if (current !== "working") since = sentAt;
      if (fromBox) syncThumbs();
      // Sent, so the draft goes, unless typed on since (here or in this session's chat opened again).
      if (localStorage.getItem(draft) === prompt) localStorage.removeItem(draft);
    } catch (e) {
      if (live) error.textContent = String(e);
      // It stays, marked, and its text goes back in the box to send again.
      const i = waiting.indexOf(mine);
      if (i >= 0) { waiting.splice(i, 1); mine.row.classList.replace("pending", "failed"); }
      if (fromBox && live && !box.value) { box.value = prompt; grow(); }
    } finally {
      thumbs.style.display = "";
      send.disabled = sending = false;
      showBusy();
    }
  }
  // A file goes up through SaveFile and its path into the message, as a
  // file dropped on the terminal does. An image shows dimmed while it uploads.
  async function attachFiles(files) {
    for (const f of files) {
      let thumb;
      if (f.type.startsWith("image/")) {
        // A data: URL: the app's CSP loads images from data: but not blob:.
        const src = await new Promise(done => {
          const reader = new FileReader();
          reader.onloadend = () => done(reader.result || "");
          reader.readAsDataURL(f);
        });
        thumb = addThumb(src, f.name);
      }
      await uploadDroppedFile(f, () => live, payload => action("SaveFile", payload), text => {
        const at = box.selectionEnd ?? box.value.length;
        box.value = box.value.slice(0, at) + text + box.value.slice(at);
        grow();
        if (thumb) thumbData.set(thumb.dataset.path = text.trim(), thumb.firstChild.src);
        keep();
      }).catch(e => { if (live) error.textContent = String(e); });
      if (thumb && !thumb.dataset.path) dropThumb(thumb);
    }
  }
  file.onchange = async () => {
    await attachFiles(Array.from(file.files));
    file.value = "";
  };
  // Cmd+V / Ctrl+V of an image, or of files copied in the file manager.
  box.onpaste = event => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    attachFiles(files);
  };

  // The mic: the clip goes to the core's Transcribe and the words into the box
  // at the cursor, to edit and send. No audio reaches Claude.
  const placeholder = box.placeholder;
  const holdHint = "Hold the mic to talk, and let go to stop.";
  // While it records, a line says how to drop the clip: slide left on a phone, Esc on a computer.
  const micHint = node("p", "chat-mic-hint", desktop ? "Esc to cancel" : "‹ Slide to cancel");
  micHint.hidden = true;
  form.before(micHint);
  const markMic = recording => {
    micHint.hidden = !recording;
    mic.classList.toggle("recording", recording);
    mic.setAttribute("aria-label", micLabel(recording));
    mic.title = micLabel(recording);
  };
  const say = text => { if (live) error.textContent = text; };
  let talk = null;
  const micOff = t => t.stream?.getTracks().forEach(track => track.stop());
  // A tap under the finger as the mic starts and stops listening, as messaging apps do.
  // The Mac has no haptics.
  const buzz = kind => {
    if (android) window.moomuxAndroidHaptic?.postMessage(kind);
    else if (ios) invoke("haptic", { release: kind === "release" }).catch(() => {});
  };
  async function hold() {
    if (talk || mic.disabled) return;
    const t = talk = { chunks: [] };
    error.textContent = "";
    try {
      // ponytail: the microphone opens per hold, so it is off between clips; the first word may clip on a slow device.
      t.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      t.recorder = new MediaRecorder(t.stream);
    } catch (e) {
      micOff(t);
      talk = null;
      return say(e?.name === "NotAllowedError" ? `Microphone access is off. Allow it for Moomux in Settings, then ${desktop ? "click" : "hold"} the mic again.`
        : e?.name === "NotFoundError" ? "No microphone found." : `Can't record here: ${e?.message || e}`);
    }
    // Let go (or clicked again) before the microphone opened: a tap, or a permission prompt in between.
    if (t.released || !live) {
      micOff(t);
      talk = null;
      if (!desktop && !t.cancelled) say(holdHint);
      return;
    }
    t.recorder.ondataavailable = event => t.chunks.push(event.data);
    t.recorder.onstop = () => { micOff(t); transcribe(t); };
    t.recorder.start();
    t.at = Date.now();
    buzz("press");
    markMic(true);
    box.placeholder = "Listening…";
    // The core stops a clip at 2 minutes.
    t.limit = setTimeout(letGo, 120000);
  }
  function letGo() {
    const t = talk;
    if (!t || t.released) return;
    t.released = true;
    clearTimeout(t.limit);
    if (t.at) { t.recorder.stop(); buzz("release"); }
  }
  // Slide left or Esc: the clip is dropped, nothing goes to Transcribe.
  function cancel() {
    const t = talk;
    if (!t || t.released) return;
    t.cancelled = true;
    letGo();
  }
  async function transcribe(t) {
    talk = null;
    markMic(false);
    box.placeholder = placeholder;
    if (!live || t.cancelled) return;
    if (!desktop && Date.now() - t.at < 300) return say(holdHint);
    mic.disabled = true;
    box.placeholder = "Transcribing…";
    try {
      const { data } = await attachmentPayload(new File(t.chunks, "Voice clip", { type: t.recorder.mimeType }), false);
      const reply = await action("Transcribe", { data });
      if (reply?.code === "voice_setup") setupNote(String(reply.err || "").replace(/^Transcribe: /, ""));
      // Silence comes back as no text: nothing to insert, nothing to say.
      else insert(reply?.text || "");
    } catch (e) {
      say(String(e).includes('unknown method "Transcribe"') ? "Voice input needs a newer moomux on the computer running your sessions."
        : String(e).replace(/^Transcribe: /, "The clip didn't transcribe: "));
    } finally {
      mic.disabled = false;
      box.placeholder = placeholder;
    }
  }
  // The core says what is missing on its computer and how to set it up there. An
  // older core says only what is missing: the README has the steps for each OS.
  function setupNote(note) {
    if (!live) return;
    note = note.charAt(0).toUpperCase() + note.slice(1);
    if (/\n|https?:\/\//.test(note)) return say(note);
    const readme = node("a", "", "Voice input in the moomux README");
    readme.href = "https://github.com/erickgnclvs/moomux#voice-input";
    error.replaceChildren(`${note}. Set it up on that computer (Mac, Windows or Linux) as `, readme, " says.");
  }
  function insert(text) {
    text = text.trim();
    // Nothing said. An older core passes on whisper's notes for it, like [BLANK_AUDIO].
    if (!live || /^(\[[^\]]*\]|\([^)]*\)|\s)*$/.test(text)) return;
    const at = box.selectionEnd ?? box.value.length;
    const before = box.value.slice(0, at), after = box.value.slice(at);
    const words = (/\S$/.test(before) ? " " : "") + text + (/^\S/.test(after) ? " " : "");
    box.value = before + words + after;
    box.selectionStart = box.selectionEnd = at + words.length;
    grow();
    keep();
  }
  // Esc while recording drops the clip, and Claude keeps working: this runs before
  // the interrupt above and takes the key.
  const onMicKey = event => {
    if (event.key !== "Escape" || !talk || event.defaultPrevented) return;
    event.preventDefault();
    cancel();
  };
  document.addEventListener("keydown", onMicKey, true);
  // A computer: a click starts and a second click stops. Space and Enter on the
  // focused mic click it too.
  if (desktop) mic.onclick = () => talk ? letGo() : hold();
  else {
    // A phone holds. Pointer events cover touch; the capture keeps the release on the
    // mic when a finger slides off. No default, so focus and the keyboard stay put.
    let slideFrom = 0;
    mic.onpointerdown = event => {
      if (event.button) return;
      event.preventDefault();
      try { mic.setPointerCapture(event.pointerId); } catch {}
      slideFrom = event.clientX;
      hold();
    };
    // Sliding the finger left, as messaging apps do, drops the clip.
    mic.onpointermove = event => { if (talk && slideFrom - event.clientX > 80) cancel(); };
    mic.onpointerup = mic.onpointercancel = letGo;
    mic.oncontextmenu = event => event.preventDefault();
    mic.onkeydown = event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) hold();
    };
    mic.onkeyup = event => { if (event.key === " " || event.key === "Enter") letGo(); };
  }

  // While the session needs input, read the pane and show its menu: one
  // button per option, each pressing that option's key.
  let needsInput = false, polling, shown = "";
  async function readPane() {
    clearTimeout(polling);
    if (!live || !needsInput) { menu.hidden = true; shown = ""; return; }
    const reply = await action("Capture", { ids: [id] }).catch(() => null);
    if (!live || !needsInput) return;
    showMenu(readMenu(reply?.screens?.[id]));
    // ponytail: polls every 1.5 s while a menu waits; a key pressed in the terminal shows within that.
    polling = setTimeout(readPane, 1500);
  }
  function showMenu(found) {
    const key = JSON.stringify(found);
    if (key === shown) return;
    shown = key;
    menu.hidden = !found?.options.length;
    if (menu.hidden) return;
    // An option that asks for typed text takes it in a field here. The
    // arrows move Claude's cursor onto it (in a multi-select a digit only
    // ticks it), and SendText types the answer there and presses Enter.
    const typed = label => /^\d\. (\[.\] )?(Type something|Tell Claude what to change)/.test(label);
    const pick = k => found.preview ? [k, "Enter"] : [k];
    const buttons = [...found.options.map(o => [o.label, pick(o.key), o.key]),
      ...(found.next ? [["Next", [found.next]]] : []), ...(found.cancel ? [["Cancel", ["Escape"]]] : [])];
    const row = node("div", "chat-menu-options");
    // The menu may have changed since it was drawn, answered in the terminal
    // or followed by another: keys then go only to the menu shown now, after
    // it is drawn again.
    const answer = async send => {
      for (const other of menu.querySelectorAll("button")) other.disabled = true;
      const reply = await action("Capture", { ids: [id] }).catch(() => null);
      if (!live) return;
      const now = readMenu(reply?.screens?.[id]);
      if (JSON.stringify(now) !== key) return showMenu(now);
      await send().catch(e => { if (live) error.textContent = String(e); });
      shown = "";
      setTimeout(readPane, 300);
    };
    for (const [label, k, digit] of buttons) {
      const b = node("button", "", label);
      b.type = "button";
      b.onclick = typed(label) ? () => typeInto(digit) : () => answer(() => action("SendKeys", { id, keys: k }));
      row.append(b);
    }
    const typeInto = digit => {
      const form = node("form", "chat-menu-answer");
      const field = node("input");
      field.setAttribute("aria-label", "Your answer");
      // The core types at most 1000 characters into a menu's field.
      Object.assign(field, { maxLength: 1000, enterKeyHint: "send" });
      const ok = node("button", "", "Answer");
      form.append(field, ok);
      form.onsubmit = event => {
        event.preventDefault();
        // A newline would press Enter in the field before the answer ends.
        const text = field.value.replace(/\s+/g, " ").trim();
        if (text) answer(async () => {
          const moves = Number(digit) - found.cursor;
          if (moves) await action("SendKeys", { id, keys: Array(Math.abs(moves)).fill(moves > 0 ? "Down" : "Up") });
          await action("SendText", { id, key: digit, text }).catch(e => {
            // An older core types only in the terminal; its cursor is on the field now.
            if (!String(e).includes('unknown method "SendText"')) throw e;
            onTerminal();
          });
        });
      };
      menu.querySelector(".chat-menu-answer")?.remove();
      menu.append(form);
      field.focus();
    };
    menu.replaceChildren(...(found.text ? [node("pre", "", found.text)] : []), row);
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
    // The session's state from each snapshot: "working" shows the busy line,
    // "needs-input" its menu.
    state(value) {
      if (value === "working" && current !== "working") {
        if (!justSent()) since = Date.now();
        sentAt = 0;
      }
      current = value;
      showBusy();
      if ((value === "needs-input") === needsInput) return;
      needsInput = !needsInput;
      readPane();
    },
    dispose() {
      live = false;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("keydown", onMicKey, true);
      el.onclick = null;
      letGo();
      clearTimeout(retry);
      clearTimeout(polling);
      clearTimeout(ticking);
      fit.disconnect();
      invoke("conversation_stop").catch(() => {});
    },
  };
}
