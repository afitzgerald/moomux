import "./mac-inspector.css";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const relativeFormats = {};
const relativeUnits = [["year", 31536000], ["month", 2592000], ["week", 604800],
  ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]];

function creationDate(value) {
  if (!value || value.startsWith("0001-01-01")) return "";
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateTime.format(time) : "";
}

// Shared by the sidebar and the Changes commit list.
export function relativeAge(time, style = "long") {
  const seconds = (time - Date.now()) / 1000;
  const [unit, scale] = relativeUnits.find(([, size]) => Math.abs(seconds) >= size) || relativeUnits.at(-1);
  relativeFormats[style] ??= new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style });
  return relativeFormats[style].format(Math.trunc(seconds / scale), unit);
}

function lastOpened(value) {
  const time = Date.parse(value);
  return time > 0 ? relativeAge(time) : "";
}

function quantity(value, noun, suffix) {
  if (!Number.isSafeInteger(value) || value < 0) return `${noun} count unknown`;
  return `${value} ${noun}${value === 1 ? "" : "s"} ${suffix}`.trim();
}

function changeSummary(status, counts) {
  // Go omits zero counts. Swift falls back to the worktree flags when no
  // positive count was supplied, and only calls a known worktree clean.
  const files = counts?.ok === true && counts.files;
  const commits = counts?.ok === true && counts.commits;
  const parts = [];
  if (Number.isSafeInteger(files) && files > 0) parts.push(quantity(files, "file", "changed"));
  else if (status?.dirty === true) parts.push("uncommitted changes");
  if (Number.isSafeInteger(commits) && commits > 0) parts.push(quantity(commits, "commit", "unpushed"));
  else if (status?.unpushed === true) parts.push("unpushed commits");
  return parts.join(", ") || (status?.ok === true ? "clean" : "");
}

// The core's PR check states, in the words every surface uses.
export const checkWords = { PASSING: "passing", FAILING: "failing", PENDING: "running" };

export function prStatus(pr) {
  if (!pr) return "";
  return [pr.state?.toLowerCase(), checkWords[pr.ci] && `checks ${checkWords[pr.ci]}`, pr.unresolved > 0 && quantity(pr.unresolved, "open comment", ""),
    pr.mergeable === "CONFLICTING" && "conflicts"].filter(Boolean).join(" · ");
}

export function webTag(value) {
  if (!/^https?:\/\/[^/\\?#\s]/i.test(value) || /[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function labelAction(button, label, path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const shape = document.createElementNS(svg.namespaceURI, "path");
  shape.setAttribute("d", path);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.append(shape);
  button.replaceChildren(svg, label);
}

export function copyText(value) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const copy = event => {
    event.clipboardData.setData("text/plain", value);
    event.preventDefault();
  };
  document.addEventListener("copy", copy, { once: true });
  try {
    if (!document.execCommand("copy")) throw Error("Clipboard unavailable");
  } finally {
    document.removeEventListener("copy", copy);
  }
}

function installLinkCopyMenu(fields, onError) {
  const menu = document.createElement("div");
  // Use the Mac context-menu style and the same native shortcut guard.
  menu.className = "mac-row-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Link actions");
  menu.hidden = true;
  const copy = document.createElement("button");
  copy.type = "button";
  copy.setAttribute("role", "menuitem");
  copy.textContent = "Copy Link";
  menu.append(copy);
  document.body.append(menu);
  let source;

  function close(restoreFocus = false) {
    if (!source) return;
    const button = source;
    source = null;
    menu.hidden = true;
    if (restoreFocus) button.focus({ preventScroll: true });
  }

  function open(button, x, y) {
    source = button;
    menu.hidden = false;
    menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight))}px`;
    copy.focus({ preventScroll: true });
  }

  fields.addEventListener("contextmenu", event => {
    const button = event.target.closest(".inspector-link:enabled");
    if (!button) return;
    event.preventDefault();
    open(button, event.clientX, event.clientY);
  });
  fields.addEventListener("keydown", event => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const button = event.target.closest(".inspector-link:enabled");
    if (!button) return;
    event.preventDefault();
    const rect = button.getBoundingClientRect();
    open(button, rect.left, rect.bottom);
  });
  copy.onclick = async () => {
    const button = source;
    if (!button) return;
    close(true);
    try { await copyText(button.textContent); }
    catch { if (button.getClientRects().length) onError("Couldn’t copy the link."); }
  };
  menu.addEventListener("keydown", event => {
    if (event.key === "Tab") close(true);
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  document.addEventListener("pointerdown", event => {
    if (!menu.contains(event.target)) close();
  }, true);
  document.addEventListener("focusin", event => {
    if (!menu.contains(event.target)) close();
  });
  window.addEventListener("blur", () => close());
  return close;
}

// `extras` carries app state the inspector cannot see: `plain(session)`,
// `hint(id, text)`, `mergeRight(session)` and `openMergeRight(session)`.
export function installMacInspector($, call, openTag, openDiffTool, macDesktop, extras = {}) {
  const actions = $("mac-inspector-actions");
  const fields = $("mac-inspector-fields");
  const hint = $("create-hint");
  actions.after(hint);
  hint.querySelector("h2").hidden = true;
  const prompt = document.createElement("section");
  const promptTitle = document.createElement("h2");
  const promptText = document.createElement("p");
  prompt.id = "mac-first-prompt";
  promptTitle.id = "mac-first-prompt-title";
  promptTitle.textContent = "First Prompt";
  prompt.setAttribute("aria-labelledby", promptTitle.id);
  prompt.hidden = true;
  prompt.append(promptTitle, promptText);
  fields.after(prompt);
  const closeLinkMenu = installLinkCopyMenu(fields, message => { $("pane-error").textContent = message; });
  const review = $("inspector-review");
  const toolButton = $("inspector-diff-tool");
  const attach = $("attach");
  const tags = document.createElement("button");
  const mergeRight = document.createElement("button");
  const edit = document.createElement("button");
  tags.id = "inspector-tags";
  mergeRight.id = "inspector-mergeright";
  mergeRight.title = "Open this session’s pull request in MergeRight";
  edit.id = "inspector-edit";
  tags.title = "Set this session’s ticket and pull request";
  edit.title = "Edit this session’s name and agent";
  attach.title = "Attach terminal";
  review.title = "Open this worktree’s diff in a new tmux window" + (macDesktop ? " (⌘G)" : "");
  // Shown on the Mac always; elsewhere only where a local diff tool can launch (Ubuntu's local core).
  toolButton.hidden = !macDesktop && !openDiffTool;
  labelAction(attach, "Attach", "M1 2.5h14v11H1z M4 5.5l2.5 2L4 9.5m4 0h3");
  labelAction(tags, "Tags", "M1 9l8-8h4l2 2v4l-8 8z M11.5 4.5h.1");
  labelAction(mergeRight, "MergeRight", "M3.5 1.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 4v5m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.5 14.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0-4V7a2 2 0 0 0-2-2H8");
  labelAction(edit, "Edit", "M2 14l1-4L12 1l3 3-9 9z M10 3l3 3");
  labelAction(review, "Review", "M1 4h5M3.5 1.5v5m9-5-9 13M10 12h5");
  labelAction(toolButton, "Diff Tool", "M1.5 2.5h13v11h-13z M8 2.5v11");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Session actions");
  actions.replaceChildren(attach, tags, mergeRight, edit, review, toolButton);
  const executable = $("diff-tool-path");
  const toolArgs = $("diff-tool-args");
  for (const [field, key] of [[executable, "diffToolExecutable"], [toolArgs, "diffToolArgs"]]) {
    field.value = localStorage.getItem(key) || "";
    field.oninput = () => { localStorage.setItem(key, field.value); render(); };
  }
  let selection, session, view, available, busy;
  let summaryKey, summaryText;
  let summaryRequest = 0;
  let lastRows;

  function render() {
    if (!session) return;
    // Swift's canReview: a live session in a project that cuts worktrees.
    review.disabled = !available || busy || !view?.state || view.state === "parked" || !!extras.plain?.(session);
    mergeRight.hidden = !extras.mergeRight?.(session);
    mergeRight.disabled = !available || busy;
    tags.disabled = edit.disabled = !available || busy;
    toolButton.disabled = !available || busy || !openDiffTool || !session.worktree_path?.startsWith("/") || !executable.value.trim();
    toolButton.title = openDiffTool ? `Open this worktree in the diff tool from Settings${macDesktop ? " (⌘D)" : ""}` :
      "A diff tool can only open a local session";
    for (const button of fields.querySelectorAll(".inspector-link")) button.disabled = !available || busy;
    const firstPrompt = view?.prompt || session.prompt || "";
    if (promptText.textContent !== firstPrompt) promptText.textContent = firstPrompt;
    prompt.hidden = !firstPrompt;
    const tmux = (session.tmux_session || "") + (!view || view.state === "parked" ? "  (not running)" : "");
    const rows = [
      ["Project", session.project || ""], ["Agent", (session.agent || "claude") + (session.dangerous ? "  ⚠︎ dangerous" : "")],
      ["Branch", session.branch || ""], ["Worktree", session.worktree_path || ""],
      ["tmux", tmux],
      ...[
        ["Changes", summaryText], ["PR status", prStatus(view?.pr)],
        ["Created", creationDate(session.created_at)], ["Last opened", lastOpened(session.last_opened)],
        ["Ticket", session.ticket], ["PR", session.pr], ["Renderer", extras.renderer?.(session.id)],
      ].filter(([, value]) => value),
    ];
    // Keep text selections intact across identical Watch updates.
    const signature = JSON.stringify(rows);
    if (signature === lastRows) return;
    closeLinkMenu();
    lastRows = signature;
    fields.replaceChildren(...rows.flatMap(([label, value]) => {
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      const url = openTag && (label === "Ticket" || label === "PR") && webTag(value);
      if (url) {
        const button = document.createElement("button");
        button.className = "inspector-link";
        button.disabled = !available || busy;
        button.textContent = value;
        button.title = `Open ${label} in Moomux`;
        button.setAttribute("aria-keyshortcuts", "Shift+F10 ContextMenu");
        button.onclick = () => run(() => openTag(url));
        detail.replaceChildren(button);
      }
      return [term, detail];
    }));
  }

  async function run(action) {
    if (!available || !session || busy) return;
    const origin = selection;
    const current = () => selection === origin;
    busy = true;
    $("pane-error").textContent = "";
    render();
    try { await action(session, current); }
    catch (error) { if (current()) $("pane-error").textContent = String(error); }
    finally { if (current()) { busy = false; render(); } }
  }
  review.onclick = () => run(async s => {
    const reply = await call("Review", { id: s.id });
    extras.hint?.(s.id, reply?.hint || "Opened a review window.");
  });
  mergeRight.onclick = () => run(s => extras.openMergeRight(s));
  toolButton.onclick = () => {
    if (!toolButton.disabled) run(s => openDiffTool({
      id: s.id, executable: executable.value.trim(), arguments: toolArgs.value.split("\n").filter(line => line !== ""),
    }));
  };

  return (next, nextView, connected, forceSummary = false) => {
    if (next?.id !== session?.id || connected !== available) {
      closeLinkMenu();
      selection = Symbol();
      busy = false;
    }
    session = next;
    view = nextView;
    available = connected;
    actions.hidden = fields.hidden = !session;
    if (!session) prompt.hidden = true;
    $("placeholder").classList.toggle("mac-inspector", !!session);
    const key = session && available
      ? JSON.stringify([session.id, session.branch, session.worktree_path, view?.git_ok, view?.dirty, view?.unpushed]) : null;
    if (key !== summaryKey || (forceSummary && key)) {
      if (key !== summaryKey) summaryText = "";
      summaryKey = key;
      const request = ++summaryRequest;
      if (key) {
        const { id } = session;
        // Selection can auto-attach in this same event. Only query if
        // the inspector is still visible once that transition finishes.
        queueMicrotask(async () => {
          if (request !== summaryRequest) return;
          try {
            const status = await call("WorktreeStatus", { id });
            if (request !== summaryRequest) return;
            const counts = await call("ChangeSummary", { id });
            if (request !== summaryRequest) return;
            summaryText = changeSummary(status, counts);
          } catch { return; } // A missing status should not alarm the user or look clean.
          render();
        });
      }
    }
    render();
  };
}
