import "./mac-batch.css";
import { copyText } from "./clipboard.js";

const cleanWorktree = "No changed files or unpushed commits";
const unchecked = "couldn't check";
const actions = {
  Pin: ["SetSessionPinned", "pinned", "Unpin"],
  Archive: ["SetSessionArchived", "archived", "Unarchive"],
  Protect: ["SetSessionProtected", "protected", "Unprotect"],
  File: ["SetSessionFolder"], Park: ["KillTmux"], Delete: ["DeleteSession"],
};
const identity = s => JSON.stringify([s.id, s.project, s.created_at, s.worktree_path, s.tmux_session]);
const phoneLabels = { File: "Folder", Park: "Kill tmux", Copy: "Copy Paths" };
const live = state => ["working", "background", "needs-input", "done"].includes(state);

export function installSessionBatch({ list, state, call, notice, alert, hidePane, modeChanged, phone }) {
  const toggle = document.createElement("button");
  toggle.textContent = "Select";
  toggle.setAttribute("aria-label", "Select sessions");
  const done = document.createElement("button");
  done.textContent = "Done";
  if (phone) {
    toggle.classList.add("phone-select-sessions");
    phone.options.querySelector("#archived").closest("label").after(toggle);
    phone.trailing.append(done);
  } else {
    document.getElementById("mac-workspace-menu")?.prepend(toggle);
  }
  const bar = document.createElement("section");
  bar.className = "mac-batch";
  bar.setAttribute("aria-label", "Selected session actions");
  bar.innerHTML = `<strong role="status"></strong><button type="button">Select merged or closed</button>
    <div class="mac-batch-actions"></div>`;
  list.before(bar);
  const [count, finished, buttons] = bar.children;
  // The Mac app's menu bar hides the toolbar menu that holds the toggle, so the bar has its own way out.
  if (!phone) finished.after(done);
  if (phone) {
    phone.filters.after(bar);
    bar.className = "phone-selection-bar";
    buttons.removeAttribute("class");
    finished.textContent = "Merged or Closed";
    count.className = "selection-count";
  }
  // The phone's list-options popover pattern, opened from the bar.
  const sheet = document.createElement("div"), menuButton = document.createElement("button");
  if (phone) {
    sheet.id = "phone-batch-actions";
    sheet.popover = "auto";
    sheet.setAttribute("role", "group");
    sheet.setAttribute("aria-label", "Actions for selected sessions");
    menuButton.textContent = "Actions";
    menuButton.setAttribute("aria-haspopup", "true");
    menuButton.popoverTargetElement = sheet;
    sheet.addEventListener("beforetoggle", event => {
      if (event.newState === "open")
        sheet.style.setProperty("--phone-batch-menu-bottom", `${innerHeight - menuButton.getBoundingClientRect().top + 8}px`);
    });
    buttons.append(menuButton);
    bar.append(sheet);
  }
  const dialog = document.createElement("dialog");
  dialog.className = phone ? "mac-batch-confirm phone-batch-confirm" : "mac-batch-confirm mac-compact-dialog";
  dialog.setAttribute("aria-labelledby", "mac-batch-title");
  dialog.innerHTML = `<h2 id="mac-batch-title"></h2><p></p><ul></ul><p class="batch-risk-summary" role="status" hidden></p>
    <label>Folder <select></select></label><p role="alert"></p>
    <div class="buttons"><button autofocus>Cancel</button><button>Confirm</button></div>`;
  document.body.append(dialog);
  const [title, description, risks, riskSummary, folderLabel, error] = dialog.children;
  const folder = folderLabel.firstElementChild;
  const [cancel, confirm] = dialog.querySelectorAll("button");

  const marked = new Map();
  let active = false, busy = false, review, anchor;
  function available() {
    const { online, snapshot } = state();
    return new Map((online ? snapshot.sessions || [] : []).map(s => [s.id, s]));
  }
  function targets() {
    const current = available();
    return [...marked.keys()].map(id => current.get(id)).filter(Boolean);
  }
  function mark(s) { marked.set(s.id, identity(s)); }
  function finishedSessions(sessions) {
    const {views} = state().snapshot;
    return [...sessions.values()].filter(s => !s.protected &&
      ["merged", "closed"].includes(views?.[s.id]?.pr?.state?.toLowerCase()));
  }
  function check(plan, target) {
    const s = available().get(target.id);
    if (!s || !marked.has(s.id) || identity(s) !== identity(target))
      throw Error(`${target.name} is no longer available. Review the selection.`);
    if (plan.kind === "Delete" && s.protected) throw Error(`${s.name} is protected from deletion.`);
    if (plan.kind === "Park" && !live(state().snapshot.views?.[s.id]?.state))
      throw Error(`${s.name} is no longer live.`);
    return s;
  }
  function refresh() {
    toggle.disabled = busy || (!active && (!state().online || !list.querySelector(".row")));
    toggle.textContent = phone || !active ? "Select Sessions" : "Done";
    toggle.setAttribute("aria-label", phone ? "Select Sessions" : active ? "Finish selecting sessions" : "Select sessions");
    if (!phone) toggle.title = toggle.getAttribute("aria-label");
    toggle.setAttribute("aria-pressed", String(active));
    bar.hidden = !active;
    done.disabled = busy;
    if (phone) {
      toggle.hidden = active;
      done.hidden = !active;
      list.closest("aside").classList.toggle("selecting-sessions", active);
    }
    if (!active) return;
    const availableNow = available();
    for (const [id, key] of marked) {
      if (!availableNow.has(id) || identity(availableNow.get(id)) !== key) marked.delete(id);
    }
    const selection = targets();
    const protectedCount = selection.filter(s => s.protected).length;
    count.textContent = `${selection.length} selected${protectedCount ? ` · ${protectedCount} protected` : ""}`;
    for (const row of list.querySelectorAll(".row[data-session-id]")) {
      row.setAttribute("aria-pressed", String(marked.has(row.dataset.sessionId)));
    }
    menuButton.disabled = busy || !selection.length;
    for (const button of [...sheet.children, ...buttons.querySelectorAll("[data-action]")]) {
      const kind = button.dataset.action;
      if (kind === "Copy") {
        button.textContent = phoneLabels.Copy;
        button.disabled = busy || !selection.some(s => s.worktree_path);
        continue;
      }
      const [, flag, offLabel] = actions[kind];
      button.textContent = phoneLabels[kind] && phone ? phoneLabels[kind] : flag && selection.length && selection.every(s => s[flag]) ? offLabel : kind;
      const protectedNames = kind === "Delete" ? selection.filter(s => s.protected).map(s => s.name) : [];
      button.title = protectedNames.length ? `Protected, will be skipped: ${protectedNames.join(", ")}` : "";
      button.disabled = busy || !selection.length || (kind === "Delete" && protectedNames.length === selection.length) ||
        (kind === "Park" && !selection.some(s => live(state().snapshot.views?.[s.id]?.state)));
      if (phone && kind === "Delete") {
        const eligible = selection.length - protectedCount;
        button.textContent = `Delete (${eligible})`;
        button.disabled = busy || !eligible;
      }
    }
    finished.disabled = busy || !finishedSessions(availableNow).length;
    finished.title = "Select unprotected sessions with merged or closed pull requests, including archived sessions.";
    if (review && !busy && dialog.open) {
      try { review.sessions.forEach(s => check(review, s)); }
      catch (e) { error.textContent = e.message; confirm.disabled = true; review.invalid = true; }
    }
  }
  toggle.onclick = () => {
    if (busy) return;
    if (phone) phone.options.hidePopover();
    active = !active;
    marked.clear();
    if (!active) for (const row of list.querySelectorAll(".row[aria-pressed]")) row.removeAttribute("aria-pressed");
    refresh();
    modeChanged?.();
    if (phone) (active ? done : phone.menu).focus();
  };
  done.onclick = toggle.onclick;
  function startSelecting() {
    if (active) return;
    active = true;
    marked.clear();
    anchor = state().selected;
    modeChanged?.();
  }
  finished.onclick = () => {
    for (const s of finishedSessions(available())) mark(s);
    refresh();
  };
  // Command-click toggles and Shift-click extends from the anchor, as in a
  // Swift List selection. The first one starts the same Select mode, seeded
  // with the session that is open.
  function pick(id, range) {
    const s = available().get(id);
    if (busy || !s) return;
    const started = !active;
    startSelecting();
    if (range) {
      const ids = [...list.querySelectorAll(".row[data-session-id]")].map(row => row.dataset.sessionId);
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)];
      marked.clear();
      for (const rowId of a < 0 ? [id] : ids.slice(Math.min(a, b), Math.max(a, b) + 1)) {
        const row = available().get(rowId);
        if (row) mark(row);
      }
    } else {
      const open = started && available().get(state().selected);
      if (open && open.id !== id) mark(open);
      if (marked.has(id)) marked.delete(id); else mark(s);
      anchor = id;
    }
    refresh();
  }
  list.addEventListener("click", event => {
    const row = event.target.closest(".row[data-session-id]");
    if (!active || !row) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pick(row.dataset.sessionId, event.shiftKey);
  }, true);
  // The Mac row menu stays available in Select mode: it acts on the whole
  // selection when the clicked row is in it.
  for (const type of phone ? ["contextmenu", "dragstart", "keydown"] : ["dragstart"]) {
    list.addEventListener(type, event => {
      if (!active || (type === "keydown" && event.key !== "ContextMenu" &&
          !(event.shiftKey && event.key === "F10"))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  async function inspect(session) {
    const args = {id: session.id};
    try {
      const status = await call("WorktreeStatus", args);
      if (!status?.ok) return unchecked;
      const summary = await call("ChangeSummary", args);
      if (!summary || summary.ok === false) return unchecked;
      return summarize(status, summary);
    } catch { return unchecked; }
  }
  function summarize(status, summary) {
    const hazards = [];
    if (status.dirty || summary.files > 0) hazards.push(`${summary.files || "Some"} changed files`);
    if (status.unpushed || summary.commits > 0) hazards.push(`${summary.commits || "Some"} unpushed commits`);
    return hazards.join(", ") || cleanWorktree;
  }
  async function execute(plan) {
    if (busy || plan.invalid) return;
    busy = true;
    if (dialog.open) {
      confirm.disabled = cancel.disabled = true;
      confirm.textContent = plan.kind === "Delete" ? "Deleting…" : plan.kind === "Park" ? "Killing tmux…" : "Moving…";
    }
    refresh();
    let completed = 0;
    try {
      for (const session of plan.sessions) check(plan, session);
      // Recheck every worktree before the first write: a later target's new
      // changes must not leave half a selection parked or deleted unseen.
      if (plan.hazards) for (const s of plan.sessions) {
        if (plan.hazards.get(s.id) !== unchecked && await inspect(s) !== plan.hazards.get(s.id))
          throw Error(`${s.name}: worktree status changed. Review again.`);
      }
      for (const s of plan.sessions) check(plan, s);
      const [method, flag] = actions[plan.kind];
      const failures = [];
      for (const target of plan.sessions) {
        try {
          const s = check(plan, target);
          const args = {id: s.id};
          if (flag) args.on = plan.on;
          if (plan.kind === "File") args.name = folder.value;
          if (!(flag && !!s[flag] === plan.on) && !(plan.kind === "File" && (s.folder || "") === args.name))
            await call(method, args);
          marked.delete(s.id);
          completed++;
        } catch (e) {
          // Like Swift's deleteBatch: one failed delete is reported, the rest still go.
          if (plan.kind !== "Delete") throw e;
          failures.push(`${target.name}: ${e.message || e}`);
        }
      }
      if (plan.kind === "Delete") marked.clear();
      if (failures.length) alert(`Couldn't delete ${failures.length} of ${plan.sessions.length}:\n${failures.join("\n")}`);
      else notice(plan.kind === "Delete" ? `Deleted ${completed} ${completed === 1 ? "session" : "sessions"}.`
        : `${plan.kind}: ${completed} sessions processed.`);
      // Phones leave Select mode after every action; desktops after a delete, which leaves nothing marked.
      if (phone || plan.kind === "Delete") {
        marked.clear();
        active = false;
        for (const row of list.querySelectorAll("[aria-pressed]")) row.removeAttribute("aria-pressed");
        modeChanged?.();
      }
      if (dialog.open) dialog.close();
    } catch (e) {
      const message = `${plan.kind}: ${completed} of ${plan.sessions.length} processed. ${e.message || e}`;
      if (dialog.open) { error.textContent = message; plan.invalid = true; }
      else alert(message);
    } finally {
      busy = false;
      cancel.disabled = false;
      if (dialog.open) confirm.textContent = plan.label;
      refresh();
    }
  }
  async function begin(kind) {
    if (busy || dialog.open) return;
    let sessions = targets();
    if (kind === "Delete") sessions = sessions.filter(s => !s.protected);
    if (kind === "Park") sessions = sessions.filter(s => live(state().snapshot.views?.[s.id]?.state));
    if (!sessions.length) return;
    const [, flag] = actions[kind];
    const plan = {kind, sessions, on: flag && !sessions.every(s => s[flag])};
    const skipped = kind === "Delete" ? targets().filter(s => s.protected).map(s => s.name) : [];
    // Kill tmux asks first everywhere, as owner-decided for parity; the worktree stays.
    if (flag) return execute(plan);
    review = plan;
    dialog.dataset.action = kind;
    const deleting = kind === "Delete";
    const sessionCount = `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`;
    riskSummary.hidden = !deleting;
    folderLabel.hidden = kind !== "File";
    if (deleting) {
      title.textContent = `Delete ${sessionCount}?`;
      riskSummary.textContent = `Checking for changed files and unpushed commits in ${sessions.length} ${sessions.length === 1 ? "worktree" : "worktrees"}…`;
      description.textContent = "Kills their tmux, removes their worktrees, and deletes the branches moomux made.";
      if (skipped.length) description.textContent += skipped.length === 1
        ? `\n\n“${skipped[0]}” is protected and stays.`
        : `\n\n${skipped.length} protected sessions stay.`;
      risks.after(riskSummary, description);
      plan.hazards = new Map();
    } else if (kind === "Park") {
      title.textContent = `Kill tmux for ${sessions.length} selected ${sessions.length === 1 ? "session" : "sessions"}?`;
      description.textContent = "Their tmux sessions end. The worktrees and branches stay. Attach starts them again.";
      risks.before(description);
    } else {
      title.textContent = `File ${sessions.length} selected ${sessions.length === 1 ? "session" : "sessions"}?`;
      description.textContent = "Choose a destination.";
      risks.before(description);
      const names = new Set([...Object.keys(state().folders || {}), ...[...available().values()].map(s => s.folder).filter(Boolean)]);
      folder.replaceChildren(new Option("None (top level)", ""), ...[...names].sort().map(n => new Option(n, n)));
    }
    error.textContent = "";
    risks.replaceChildren();
    const riskLabels = sessions.map(s => {
      const item = document.createElement("li");
      risks.append(item);
      if (!deleting) {
        item.textContent = `${s.project} · ${s.name}`;
        return null;
      }
      const name = document.createElement("span");
      name.className = "batch-session-name";
      name.textContent = s.name;
      const project = document.createElement("small");
      project.textContent = s.project;
      const risk = document.createElement("span");
      risk.className = "batch-session-risk";
      risk.textContent = "Checking…";
      item.append(name, project, risk);
      return risk;
    });
    plan.label = deleting ? sessions.length === 1 ? "Delete Session" : `Delete ${sessions.length} Sessions`
      : kind === "Park" ? "Kill tmux" : kind;
    confirm.textContent = plan.label;
    confirm.disabled = true;
    hidePane(true);
    dialog.showModal();
    try {
      if (deleting) {
        for (const [index, s] of sessions.entries()) {
          check(plan, s);
          const hazard = await inspect(s);
          if (review !== plan || !dialog.open) return;
          plan.hazards.set(s.id, hazard);
          const risk = riskLabels[index];
          risk.hidden = hazard === cleanWorktree;
          risk.textContent = risk.hidden ? "" : `⚠︎ ${phone ? hazard.replace(", ", "\n") : hazard}`;
          risk.toggleAttribute("data-risk", !risk.hidden);
        }
        const risky = [...plan.hazards.values()].filter(hazard => hazard !== cleanWorktree).length;
        riskSummary.textContent = risky === 0 ? "Nothing uncommitted or unpushed."
          : `⚠︎ ${risky} of them ${risky === 1 ? "has" : "have"} work that goes with it.`;
      }
      sessions.forEach(s => check(plan, s));
      confirm.disabled = !!plan.invalid;
    } catch (e) {
      if (review === plan && dialog.open) {
        if (deleting) riskSummary.textContent = "Could not check the selected worktrees.";
        error.textContent = String(e.message || e);
      }
    }
  }
  async function copyPaths() {
    const paths = targets().map(s => s.worktree_path).filter(Boolean);
    try {
      await copyText(paths.join("\n"));
      notice(`Copied ${paths.length} ${paths.length === 1 ? "path" : "paths"}.`);
    } catch (e) { alert(`Couldn't copy paths. ${e.message || e}`); }
  }
  for (const kind of phone ? ["File", "Pin", "Protect", "Archive", "Copy", "Park", "Delete"] : Object.keys(actions)) {
    const button = document.createElement("button");
    button.dataset.action = kind;
    button.onclick = () => {
      if (phone) sheet.hidePopover();
      return kind === "Copy" ? copyPaths() : begin(kind);
    };
    // Phones keep Delete on the bar and list the rest in the Actions menu.
    (phone && kind !== "Delete" ? sheet : buttons).append(button);
  }
  cancel.onclick = () => dialog.close();
  confirm.onclick = () => { if (review && !confirm.disabled) execute(review); };
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => { review = null; if (!document.querySelector("dialog[open]")) hidePane(false); refresh(); };
  refresh();
  const shortcuts = { archive: "Archive", kill: "Park", delete: "Delete" };
  const control = command => buttons.querySelector(`[data-action="${shortcuts[command]}"]:enabled`);
  const flags = { pin: "pinned", protect: "protected", archive: "archived" };
  return {refresh, toggle: () => toggle.click(), get active() { return active; },
    pick, act: begin,
    // What a row menu acts on: the whole selection when the row is in it.
    targetsFor(id) {
      const picked = targets();
      return active && picked.length > 1 && marked.has(id) ? picked : [available().get(id)].filter(Boolean);
    },
    selectFinished() {
      if (busy || !finishedSessions(available()).length) return;
      startSelecting();
      finished.onclick();
    },
    get hasFinished() { return !busy && finishedSessions(available()).length > 0; },
    get canReorder() { return !busy && !dialog.open; },
    shortcutActions: () => Object.fromEntries(Object.keys(shortcuts).filter(control).map(command => [command, true])),
    // Pin and Protect show their toggled title like Swift's menu: a mixed batch offers "on".
    toggleActions() {
      const sessions = targets();
      if (!sessions.length || busy || dialog.open) return {};
      return Object.fromEntries(Object.entries(flags).map(([command, flag]) =>
        [command, sessions.every(s => s[flag]) ? "off" : "on"]));
    },
    runShortcut: command => control(command)?.click(),
    get canToggle() { return !toggle.disabled; }};
}
