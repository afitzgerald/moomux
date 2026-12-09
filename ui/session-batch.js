import { nextTick } from "vue";
import { store } from "./store.js";
import "./mac-batch.css";
import { copyText } from "./clipboard.js";
import { confirmInDialog } from "./pilot-confirmation.js";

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
  // The bar and both dialogs render from `view` (SessionBatch.vue): the bar in the sidebar, the dialogs under <body>.
  const kinds = phone ? ["File", "Pin", "Protect", "Archive", "Copy", "Park", "Delete"] : Object.keys(actions);
  const view = store.batch;
  const dialog = document.querySelector("dialog.mac-batch-confirm"), deleteShell = document.querySelector("dialog.batch-delete-shell");
  Object.assign(view.on, {
    finished: () => selectMerged(),
    begin: kind => begin(kind),
    cancel: () => dialog.close(),
    confirm: () => { if (review && !view.confirmDisabled) execute(review); },
    dialogCancel: event => { if (busy) event.preventDefault(); },
    dialogClose: () => { review = null; if (!document.querySelector("dialog[open]")) hidePane(false); refresh(); },
    toggle,
    copy: () => copyPaths(),
  });

  const marked = new Map();
  let active = false, busy = false, review, anchor, buttonsSignature;
  const reviewing = () => dialog.open || deleteShell.open;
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
    view.disabled = busy || (!active && (!state().online || !list.querySelector(".row")));
    view.busy = busy;
    view.active = active;
    if (!active) return;
    const availableNow = available();
    for (const [id, key] of marked) {
      if (!availableNow.has(id) || identity(availableNow.get(id)) !== key) marked.delete(id);
    }
    const selection = targets();
    const protectedCount = selection.filter(s => s.protected).length;
    view.count = `${selection.length} selected${protectedCount ? ` · ${protectedCount} protected` : ""}`;
    for (const row of list.querySelectorAll(".row[data-session-id]")) {
      row.setAttribute("aria-pressed", String(marked.has(row.dataset.sessionId)));
    }
    view.menuDisabled = busy || !selection.length;
    const buttons = kinds.map(kind => {
      if (kind === "Copy") return { kind, label: phoneLabels.Copy, title: "", disabled: busy || !selection.some(s => s.worktree_path) };
      const [, flag, offLabel] = actions[kind];
      const protectedNames = kind === "Delete" ? selection.filter(s => s.protected).map(s => s.name) : [];
      const button = {
        kind, label: phoneLabels[kind] && phone ? phoneLabels[kind] : flag && selection.length && selection.every(s => s[flag]) ? offLabel : kind,
        title: protectedNames.length ? `Protected, will be skipped: ${protectedNames.join(", ")}` : "",
        disabled: busy || !selection.length || (kind === "Delete" && protectedNames.length === selection.length) ||
          (kind === "Park" && !selection.some(s => live(state().snapshot.views?.[s.id]?.state))),
      };
      if (phone && kind === "Delete") {
        const eligible = selection.length - protectedCount;
        button.label = `Delete (${eligible})`;
        button.disabled = busy || !eligible;
      }
      return button;
    });
    // Assign only a changed list: a new array re-renders the bar on every snapshot.
    const signature = JSON.stringify(buttons);
    if (signature !== buttonsSignature) { buttonsSignature = signature; view.buttons = buttons; }
    view.finishedDisabled = busy || !finishedSessions(availableNow).length;
    view.finishedTitle = "Select unprotected sessions with merged or closed pull requests, including archived sessions.";
    if (review && !busy && reviewing()) {
      try { review.sessions.forEach(s => check(review, s)); }
      catch (e) { invalidate(review, e.message); }
    }
  }

  function invalidate(plan, message) {
    plan.invalid = message;
    if (plan.kind === "Delete" || plan.kind === "Park") plan.update?.({error: message, disabled: true});
    else { view.error = message; view.confirmDisabled = true; }
  }
  async function toggle() {
    if (busy) return;
    if (phone) phone.options.hidePopover();
    active = !active;
    marked.clear();
    if (!active) for (const row of list.querySelectorAll(".row[aria-pressed]")) row.removeAttribute("aria-pressed");
    refresh();
    modeChanged?.();
    if (phone) {
      await nextTick();
      (active ? document.getElementById("phone-select-done") : phone.menu).focus();
    }
  }
  function startSelecting() {
    if (active) return;
    active = true;
    marked.clear();
    anchor = state().selected;
    modeChanged?.();
  }
  function selectMerged() {
    for (const s of finishedSessions(available())) mark(s);
    refresh();
  }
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
      view.confirmDisabled = view.cancelDisabled = true;
      view.confirmLabel = "Moving…";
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
          if (plan.kind === "File") args.name = view.folder;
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
      if (["Delete", "Park"].includes(plan.kind) && deleteShell.open) {
        plan.invalid = message;
        throw Error(message);
      }
      if (dialog.open) invalidate(plan, message);
      else alert(message);
    } finally {
      busy = false;
      view.cancelDisabled = false;
      view.confirmLabel = "File";
      refresh();
    }
  }
  async function prepareDelete(plan, update) {
    const items = plan.sessions.map(s => ({label: `${s.project} · ${s.name}`, detail: "Checking…"}));
    const publish = changes => update({items: [...items], ...changes});
    plan.update = update;
    const worktrees = `${plan.sessions.length} ${plan.sessions.length === 1 ? "worktree" : "worktrees"}`;
    publish({status: `Checking for changed files and unpushed commits in ${worktrees}…`, error: plan.invalid || ""});
    try {
      for (const [index, session] of plan.sessions.entries()) {
        check(plan, session);
        const hazard = await inspect(session);
        if (review !== plan || !deleteShell.open) return;
        plan.hazards.set(session.id, hazard);
        items[index] = {...items[index], detail: hazard === cleanWorktree ? "" : `⚠︎ ${hazard}`,
          warning: hazard !== cleanWorktree};
        publish();
      }
      plan.sessions.forEach(s => check(plan, s));
      const risky = items.filter(item => item.warning).length;
      publish({disabled: !!plan.invalid, status: risky === 0 ? "Nothing uncommitted or unpushed."
        : `⚠︎ ${risky} of them ${risky === 1 ? "has" : "have"} work that goes with it.`});
    } catch (e) {
      invalidate(plan, e.message);
      publish({items: items.map(item => item.detail === "Checking…"
        ? {...item, detail: "Not checked", warning: true} : item), status: "Review the selection and try again."});
    }
  }

  function parkReview(plan, update) {
    // Keep `update` so a selection that changes while the dialog is open shows the error and disables Confirm.
    plan.update = update;
    update({items: plan.sessions.map(s => ({label: `${s.project} · ${s.name}`})), error: plan.invalid || "", disabled: !!plan.invalid});
  }
  async function begin(kind) {
    if (busy || reviewing() || review) return;
    let sessions = targets();
    if (kind === "Delete") sessions = sessions.filter(s => !s.protected);
    if (kind === "Park") sessions = sessions.filter(s => live(state().snapshot.views?.[s.id]?.state));
    if (!sessions.length) return;
    const [, flag] = actions[kind];
    const plan = {kind, sessions, on: flag && !sessions.every(s => s[flag])};
    // Kill tmux asks first everywhere, as owner-decided for parity; the worktree stays.
    if (flag) return execute(plan);
    review = plan;
    const countLabel = `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`;
    if (kind === "Delete" || kind === "Park") {
      const deleting = kind === "Delete";
      const skipped = deleting ? targets().filter(s => s.protected).map(s => s.name) : [];
      const prompt = deleting ? `Delete ${countLabel}?` : `Kill tmux for ${sessions.length} selected ${sessions.length === 1 ? "session" : "sessions"}?`;
      let description = deleting ? "Kills their tmux, removes their worktrees, and deletes the branches moomux made."
        : "Their tmux sessions end. The worktrees and branches stay. Attach starts them again.";
      if (skipped.length) description += skipped.length === 1 ? `\n\n“${skipped[0]}” is protected and stays.`
        : `\n\n${skipped.length} protected sessions stay.`;
      const trigger = document.activeElement;
      if (deleting) plan.hazards = new Map();
      deleteShell.setAttribute("aria-label", prompt);
      hidePane(true);
      deleteShell.showModal();
      try {
        await confirmInDialog(deleteShell, {title: prompt, description, trigger,
          confirmLabel: deleting ? sessions.length === 1 ? "Delete Session" : `Delete ${sessions.length} Sessions` : "Kill tmux",
          destructive: true, presentation: phone ? "mobile" : "desktop",
          review: update => deleting ? prepareDelete(plan, update)
            : parkReview(plan, update),
          onConfirm: () => execute(plan)});
      } catch (e) { alert(String(e.message || e)); }
      finally {
        if (deleteShell.open) deleteShell.close();
        review = null;
        if (!document.querySelector("dialog[open]")) hidePane(false);
        refresh();
        if (phone && !active) phone.menu.focus({preventScroll: true});
      }
      return;
    }

    view.title = `File ${sessions.length} selected ${sessions.length === 1 ? "session" : "sessions"}?`;
    view.error = "";
    view.items = sessions.map(s => `${s.project} · ${s.name}`);
    const names = new Set([...Object.keys(state().folders || {}), ...[...available().values()].map(s => s.folder).filter(Boolean)]);
    view.folders = [...names].sort();
    view.folder = "";
    view.confirmDisabled = false;
    hidePane(true);
    dialog.showModal();
    refresh();
  }
  async function copyPaths() {
    const paths = targets().map(s => s.worktree_path).filter(Boolean);
    try {
      await copyText(paths.join("\n"));
      notice(`Copied ${paths.length} ${paths.length === 1 ? "path" : "paths"}.`);
    } catch (e) { alert(`Couldn't copy paths. ${e.message || e}`); }
  }
  refresh();
  const shortcuts = { archive: "Archive", kill: "Park", delete: "Delete" };
  const control = command => view.buttons.find(button => button.kind === shortcuts[command] && !button.disabled);
  const flags = { pin: "pinned", protect: "protected", archive: "archived" };
  return {refresh, toggle: () => { if (!view.disabled) toggle(); }, get active() { return active; },
    pick, act: begin,
    // What a row menu acts on: the whole selection when the row is in it.
    targetsFor(id) {
      const picked = targets();
      return active && picked.length > 1 && marked.has(id) ? picked : [available().get(id)].filter(Boolean);
    },
    selectFinished() {
      if (busy || !finishedSessions(available()).length) return;
      startSelecting();
      selectMerged();
    },
    get hasFinished() { return !busy && finishedSessions(available()).length > 0; },
    get canReorder() { return !busy && !reviewing(); },
    shortcutActions: () => Object.fromEntries(Object.keys(shortcuts).filter(control).map(command => [command, true])),
    // Pin and Protect show their toggled title like Swift's menu: a mixed batch offers "on".
    toggleActions() {
      const sessions = targets();
      if (!sessions.length || busy || reviewing()) return {};
      return Object.fromEntries(Object.entries(flags).map(([command, flag]) =>
        [command, sessions.every(s => s[flag]) ? "off" : "on"]));
    },
    runShortcut: command => { const button = control(command); if (button) begin(button.kind); },
    get canToggle() { return !view.disabled; }};
}
