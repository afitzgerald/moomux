<template>
<dialog id="manage-sheet" ref="dialog" class="mac-compact-dialog" aria-labelledby="manage-title"
  @cancel="onCancel" @close="onClose">
  <DrawerGrabber />
  <div class="manage-grabber chrome-grabber" aria-hidden="true"></div>
  <div class="manage-header">
    <h2 id="manage-title" tabindex="-1" autofocus>{{ ui.title }}</h2>
  </div>
  <div class="manage-content" ref="content">
    <div class="pane-actions manage-card" role="group" aria-label="Terminal">
      <button id="pane-new" type="button" :disabled="mutating" hidden @click="f.openCreate(managed.id)"><ManageIcon name="pane-new" />New Session</button>
      <button id="pane-browser" type="button" :disabled="mutating" hidden><ManageIcon name="pane-browser" />Browser</button>
      <button id="pane-attach-files" type="button" :disabled="mutating" hidden><ManageIcon name="pane-attach-files" />Attach Files</button>
      <button id="pane-details" type="button" :disabled="mutating" hidden><ManageIcon name="pane-details" />Details</button>
      <button id="pane-detach" type="button" :disabled="mutating" aria-description="The tmux session keeps running." hidden><ManageIcon name="pane-detach" />Detach from tmux</button>
      <label id="manage-size" hidden><ManageIcon name="manage-size" /><span id="phone-size-label">Text Size</span> <select id="phone-terminal-size" :disabled="mutating" aria-labelledby="phone-size-label"></select></label>
    </div>
    <form id="session-fields" ref="editForm" :hidden="!!f.sessionEdit" @submit.prevent="saveEdit">
      <label>Name<input name="name" v-model="edit.name" :disabled="mutating" required></label>
      <label>Folder<input name="folder" v-model="edit.folder" :disabled="mutating" placeholder="Top level"></label>
      <label>Ticket<input name="ticket" v-model="edit.ticket" :disabled="mutating"></label><label>Pull request<input name="pr" v-model="edit.pr" :disabled="mutating"></label>
      <button :disabled="mutating">Save changes</button>
    </form>
    <div class="buttons wrap">
      <div class="manage-card" role="group" aria-label="Links">
        <button id="phone-ticket-link" :hidden="ui.ticket.hidden" :disabled="mutating || ui.ticket.disabled" :title="ui.ticket.title" @click="openTag('ticket')"><ManageIcon name="phone-ticket-link" />Ticket</button><button id="phone-pr-link" :hidden="ui.pr.hidden" :disabled="mutating || ui.pr.disabled" :title="ui.pr.title" @click="openTag('pr')"><ManageIcon name="phone-pr-link" />Pull Request</button>
        <button id="phone-merge-link" :hidden="ui.mergeHidden" :disabled="mutating" :title="ui.mergeTitle" @click="openMerge"><ManageIcon name="phone-merge-link" />Open in MergeRight</button>
      </div>
      <div class="manage-card" role="group" aria-label="Manage session">
        <button id="organize" :hidden="!f.organization" :disabled="mutating || ui.disabled.organize"
          :aria-description="ui.terminal && ui.folder ? `Current folder: ${ui.folder}` : null" @click="organize"><ManageIcon name="organize" /><span class="action-label">{{ ui.terminal ? "Folder" : "Organize…" }}</span><span class="manage-folder" aria-hidden="true" :hidden="!ui.terminal">{{ ui.folder }}</span></button>
        <button id="pin" :disabled="mutating || ui.disabled.pin" @click="toggle('pin', 'SetSessionPinned', 'pinned')"><ManageIcon name="pin" /><span class="action-label">{{ flag("pinned") ? "Unpin" : "Pin to Top" }}</span></button>
        <button id="manage-protect" :hidden="!ui.terminal" :disabled="mutating || ui.disabled['manage-protect']" @click="toggle('manage-protect', 'SetSessionProtected', 'protected')"><ManageIcon name="manage-protect" /><span class="action-label">{{ flag("protected") ? "Unprotect" : "Protect from Deletion" }}</span></button>
        <button id="archive" :disabled="mutating || ui.disabled.archive" @click="toggle('archive', 'SetSessionArchived', 'archived')"><ManageIcon name="archive" /><span class="action-label">{{ flag("archived") ? "Unarchive" : "Archive" }}</span></button>
        <button id="edit-session" :hidden="!f.sessionEdit" :disabled="mutating || ui.disabled['edit-session']" @click="editSession(false)"><ManageIcon name="edit-session" /><span class="action-label">Edit Session…</span></button>
        <button id="edit-tags" :hidden="!f.sessionEdit" :disabled="mutating || ui.disabled['edit-tags']" @click="editSession(true)"><ManageIcon name="edit-tags" /><span class="action-label">Tags…</span></button>
      </div>
      <div class="manage-card manage-destructive" role="group" aria-label="Stop or delete session">
        <button id="park" :disabled="mutating || ui.disabled.park" :data-destructive="ui.terminal || managed?.state !== 'parked' ? '' : null" @click="park"><ManageIcon name="park" /><span class="action-label">{{ ui.parkLabel }}</span></button>
        <button id="delete" :disabled="mutating || ui.disabled.delete" @click="deleteClick"><ManageIcon name="delete" /><span class="action-label">Delete Session…</span></button>
      </div>
      <div class="manage-card" role="group" aria-label="More Tools">
        <p class="manage-extra-heading" aria-hidden="true">More Tools</p>
        <button id="review" :disabled="mutating || ui.disabled.review" @click="review"><ManageIcon name="review" />Review in tmux</button><button id="changes" :disabled="mutating || ui.disabled.changes" @click="changes"><ManageIcon name="changes" />View Changes</button>
        <button id="pane-computer" type="button" :disabled="mutating" hidden><ManageIcon name="pane-computer" />Choose Computer</button>
        <label id="manage-reader" hidden><ManageIcon name="manage-reader" /><input id="terminal-screen-reader" type="checkbox" :disabled="mutating"><span>Screen Reader Mode for Web Terminals</span></label>
      </div>
    </div>
    <p class="error" role="alert">{{ error }}</p>
  </div>
  <button data-close type="button" :disabled="mutating" @click="close">{{ ui.terminal ? "Done" : "Close" }}</button>
</dialog>
<dialog id="action-confirmation" ref="confirmation" class="mac-compact-dialog" aria-labelledby="action-title" aria-describedby="action-status" @cancel="onConfirmCancel"
  @close="onClose">
  <h2 id="action-title">{{ ask.title }}</h2><p id="action-status" role="status">{{ ask.status }}</p>
  <p class="error" role="alert">{{ ask.error }}</p>
  <div class="buttons"><button id="cancel-action" ref="cancelButton" autofocus :disabled="ask.cancelDisabled" @click="cancel">{{ ask.cancelLabel }}</button></div>
</dialog>
</template>

<script setup>
import ManageIcon from "./ManageIcon.vue";
import DrawerGrabber from "./DrawerGrabber.vue";
import { nextTick, onMounted, reactive, ref, shallowRef } from "vue";
import { store } from "../store.js";
import { confirmInDialog } from "../pilot-confirmation.js";

const f = store.forms;
const dialog = ref(), content = ref(), confirmation = ref(), cancelButton = ref(), editForm = ref();
const managed = shallowRef(null); // copy of the selected session when the sheet opened
const liveSession = shallowRef(null); // the session as the app sees it now, in the terminal view
const flag = key => (liveSession.value ?? managed.value)?.[key];
const mutating = ref(false);
const error = ref("");
const edit = reactive({ name: "", folder: "", ticket: "", pr: "" });
// Button state that the sheet recomputes from the live session.
const ui = reactive({
  title: "", terminal: false, folder: "", parkLabel: "",
  mergeHidden: true, mergeTitle: "",
  ticket: { hidden: true, disabled: false, title: "" }, pr: { hidden: true, disabled: false, title: "" },
  disabled: { park: false, delete: false, changes: false, pin: false, "manage-protect": false, archive: false,
    organize: false, "edit-session": false, "edit-tags": false, review: false },
});
const ask = reactive({ title: "", status: "", error: "", cancelLabel: "Cancel", cancelDisabled: false });
const off = id => mutating.value || ui.disabled[id];
const tagKeys = [["ticket", "ticket"], ["pr", "pr"]];
let mergeQuery, requested;

const reviewAvailable = s => s && f.reviewLive(s.id) && (!f.phoneGit || f.phoneGit.available(s).review);
function refreshTerminalActions() {
  if (!ui.terminal) return;
  const session = f.reviewTarget(managed.value.id);
  const state = session && f.selection()?.state;
  const live = state && state !== "parked";
  const d = ui.disabled;
  d.park = !live;
  d.delete = !session || !!session.protected;
  d.changes = !f.phoneGit.available(session).changes;
  for (const id of ["pin", "manage-protect", "archive", "organize", "edit-session", "edit-tags"]) d[id] = !session;
  liveSession.value = session || null;
  if (!session) return;
  ui.folder = session.folder || "None";
}
function refreshReviewActions() {
  const session = managed.value && f.reviewTarget(managed.value.id);
  ui.disabled.review = !reviewAvailable(session);
  if (!f.phoneTag) return;
  for (const [key, field] of tagKeys) {
    const url = session && f.phoneTag.url(session[field]);
    Object.assign(ui[key], { hidden: !url, disabled: !url, title: url || "" });
  }
  const pr = session && f.phoneTag.url(session.pr);
  const ticket = session && f.phoneTag.url(session.ticket);
  const key = JSON.stringify([session?.id, pr, ticket]);
  if (mergeQuery?.key === key) return;
  const query = mergeQuery = { key };
  ui.mergeHidden = true;
  ui.mergeTitle = "";
  if (pr || ticket) Promise.resolve(f.phoneTag.mergeTarget(pr, ticket)).then(url => {
    if (mergeQuery !== query || !url || (url !== pr && url !== ticket)) return;
    ui.mergeTitle = url;
    ui.mergeHidden = false;
  }).catch(() => {}); // Availability is optional; ordinary tag buttons remain usable.
}
f.refreshManage = () => {
  if (dialog.value.open) {
    refreshReviewActions();
    refreshTerminalActions();
  }
  if (dialog.value.open && !ui.terminal && !mutating.value) {
    const target = f.reviewTarget(managed.value.id);
    ui.disabled.delete = !target || !!target.protected;
  }
  f.refreshCreate();
};
f.manageError = message => { error.value = message; };

function openTag(key) {
  const s = f.reviewTarget(managed.value.id);
  const url = s && f.phoneTag.url(s[key]);
  if (url && url === ui[key].title) mutate(() => f.phoneTag.open(url));
}
function openMerge() {
  const session = f.reviewTarget(managed.value.id);
  const url = ui.mergeTitle;
  if (url && session && [session.pr, session.ticket].some(tag => f.phoneTag.url(tag) === url))
    mutate(() => f.phoneTag.open(url, true));
}
async function mutate(action, close = true) {
  if (mutating.value) return;
  mutating.value = true;
  error.value = "";
  try {
    await action();
    if (close) dialog.value.close();
  } catch (e) { error.value = String(e); }
  finally {
    mutating.value = false;
    refreshReviewActions();
    refreshTerminalActions();
  }
}

async function openManage() {
  if (mutating.value) return;
  const session = managed.value = f.selection();
  mergeQuery = null;
  if (!session) return;
  const inTerminal = Boolean(f.phoneGit && !document.getElementById("pane-details").hidden);
  dialog.value.classList.toggle("terminal-actions", inTerminal);
  ui.terminal = inTerminal;
  ui.title = inTerminal ? "Session Actions" : session.name;
  liveSession.value = null;
  ui.parkLabel = inTerminal ? "Kill tmux" : session.state === "parked" ? "Start Session" : "Kill tmux";
  Object.assign(ui.disabled, { delete: !!session.protected, park: false });
  for (const name of ["name", "folder", "ticket", "pr"]) edit[name] = session[name] || "";
  refreshReviewActions();
  ui.disabled.changes = !!(f.phoneGit && !f.phoneGit.available(session).changes);
  refreshTerminalActions();
  error.value = "";
  await nextTick();
  f.show(dialog.value);
  content.value.scrollTop = 0;
}
const close = () => f.phoneGit ? onCancel() : dialog.value.close();
function onCancel(event) {
  if (!f.phoneGit) return;
  event?.preventDefault();
  dialog.value.close();
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
}
function onClose() {
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
}

function organize() {
  if (ui.terminal) f.organization.open(managed.value.id, document.getElementById("organize"));
  else {
    dialog.value.close();
    f.organization.open(managed.value.id);
  }
}
function editSession(tags) {
  if (!ui.terminal) dialog.value.close();
  f.sessionEdit.open(managed.value.id, tags);
}
const act = (method, args = {}) => f.call(method, { id: managed.value.id, ...args });
function saveEdit() {
  const next = { ...edit };
  const session = managed.value;
  mutate(async () => {
    // Each operation is idempotent. Remember successful steps if a later
    // one fails so retry doesn't repeat them.
    if (next.name !== session.name) { await act("RenameSession", { name: next.name }); session.name = next.name; }
    if (next.folder !== session.folder) { await act("SetSessionFolder", { name: next.folder }); session.folder = next.folder; }
    if (next.ticket !== session.ticket || next.pr !== session.pr) {
      await act("SetSessionTags", { ticket: next.ticket, pr: next.pr });
    }
  });
}
function toggle(id, method, key) {
  const session = ui.terminal ? f.reviewTarget(managed.value.id) : managed.value;
  if (session && !off(id)) mutate(() => act(method, { on: !session[key] }), !ui.terminal);
}
function park() {
  if (ui.terminal) {
    const current = f.reviewTarget(managed.value.id);
    if (current && !off("park")) askAction("KillTmux", current);
    return;
  }
  if (managed.value.state === "parked") return mutate(() => act("EnsureTmux"));
  return askAction("KillTmux", managed.value);
}
function runGit(method, fallback) {
  if (!f.phoneGit) return mutate(fallback);
  dialog.value.close();
  return f.phoneGit.run(managed.value.id, method);
}
function review() {
  if (reviewAvailable(f.reviewTarget(managed.value.id))) runGit("Review", () => act("Review"));
}
const changes = () => runGit("Diff", () => f.showChanges(managed.value));
function deleteClick() {
  const current = ui.terminal ? f.reviewTarget(managed.value.id) : managed.value;
  if (current) askAction("DeleteSession", current);
}

// Stop and delete ask first. The confirmation stays in a native dialog so desktop terminal input stays blocked.
const sessionIdentity = session => JSON.stringify([session.project, session.created_at, session.worktree_path, session.tmux_session]);
const unchecked = "Couldn’t check for changed files or unpushed commits. Uncommitted or unpushed work may be lost.";
async function worktreeWarning({ id }) {
  try {
    const [status, summary] = await Promise.all(["WorktreeStatus", "ChangeSummary"].map(m => f.call(m, { id })));
    const risks = [];
    if (status?.dirty || summary?.files > 0) risks.push(`${summary?.files || "Some"} changed file${summary?.files === 1 ? "" : "s"}`);
    if (status?.unpushed || summary?.commits > 0) risks.push(`${summary?.commits || "Some"} unpushed commit${summary?.commits === 1 ? "" : "s"}`);
    return [
      risks.length ? `Work that will be lost: ${risks.join(" and ")}.` : "",
      !status?.ok || !summary || summary.ok === false ? unchecked : "",
    ].filter(Boolean).join(" ") || "No changed files or unpushed commits found.";
  } catch {
    return unchecked;
  }
}
async function actionError(message) {
  Object.assign(ask, { status: "", cancelLabel: "Close", cancelDisabled: false, error: message });
  await nextTick();
  cancelButton.value.focus({ preventScroll: true });
}
async function askAction(method, session) {
  const shell = confirmation.value;
  if (!session || shell.open || mutating.value || shell.classList.contains("pilot-confirming")) return;
  const remove = method === "DeleteSession";
  if (remove && f.sessionById(session.id)?.protected) {
    f.alert(`${session.name} is protected from deletion.`);
    return;
  }
  const request = { method, id: session.id, name: session.name, identity: sessionIdentity(session) };
  requested = request;
  const trigger = document.activeElement;
  Object.assign(ask, { title: remove ? "Delete Session" : "Kill tmux", cancelLabel: "Cancel", cancelDisabled: false, error: "",
    status: "Opening confirmation…" });
  f.show(shell);
  const current = () => requested === request && shell.open;
  let update, reply;
  try {
    const confirmed = await confirmInDialog(shell, {
      title: remove ? `Delete “${request.name}”?` : `Kill tmux for ${request.name}?`,
      description: remove
        ? "This permanently removes the session, stops its tmux, and deletes its worktree and any branch Moomux created for it."
        : "Its tmux session ends. The worktree and branch stay. Attach starts it again.",
      confirmLabel: remove ? "Delete Session" : "Kill tmux", destructive: true, trigger,
      presentation: f.phoneGit ? "mobile" : "desktop",
      review(change) {
        update = change;
        if (!remove) return change({ disabled: false });
        change({ status: "Checking for changed files and unpushed commits…", disabled: true });
        worktreeWarning(request).then(text => { if (current()) change({ status: text, disabled: false }); });
      },
      async onConfirm() {
        try { reply = await commitAction(request); }
        catch (e) {
          // The control disables Confirm after any failure. A failed call may be retried; a refusal may not.
          if (e.retry) setTimeout(() => update?.({ disabled: false }));
          throw e;
        }
      },
    });
    if (!current()) return;
    if (confirmed !== true) return shell.close();
    shell.close();
    dialog.value.close();
    if (remove) {
      f.onDeleted?.(request.id);
      f.notice(reply?.hint || `Deleted ${request.name}`);
    }
  } catch (e) {
    if (current()) actionError(String(e));
  }
}
const cancel = () => { if (!mutating.value) confirmation.value.close(); };
const onConfirmCancel = event => { if (mutating.value) event.preventDefault(); };
async function commitAction({ method, id, identity }) {
  const del = method === "DeleteSession";
  // The desktop row menu can act on an unselected session.
  const target = del || f.desktop ? f.sessionById(id) : f.reviewTarget(id);
  if (del && target?.protected) throw Error("This session is protected from deletion.");
  if (!target || identity !== sessionIdentity(target) || (!del && !f.reviewLive(id))) {
    throw Error("This session is no longer available for that action.");
  }
  mutating.value = true;
  if (del) f.onDeleting?.(id);
  try { return await f.call(method, { id }); }
  catch (e) {
    throw Object.assign(Error(`${del ? "Couldn’t delete the session" : "Couldn’t kill tmux"}: ${e.message || e}`), { retry: true });
  } finally {
    if (del) f.onDeleting?.(null);
    mutating.value = false;
  }
}

Object.assign(f, { openManage, askAction });

// The phone details view keeps its own action buttons in App.vue; wire them here.
// app.js installs the forms after mount, so the handlers check f.phoneGit when clicked.
onMounted(() => {
  for (const [id, method, key] of [["detail-pin", "SetSessionPinned", "pinned"], ["detail-protect", "SetSessionProtected", "protected"], ["detail-archive", "SetSessionArchived", "archived"]]) {
    const button = document.getElementById(id);
    button.onclick = async () => {
      const current = f.phoneGit && f.selection();
      if (!current || !f.reviewTarget(current.id) || button.disabled) return;
      button.disabled = true;
      try { await f.call(method, { id: current.id, on: !f.reviewTarget(current.id)[key] }); }
      catch (e) { f.alert(String(e)); }
      finally { button.disabled = false; }
    };
  }
  document.getElementById("detail-park").onclick = () => f.phoneGit && askAction("KillTmux", f.selection());
  document.getElementById("detail-delete").onclick = () => f.phoneGit && askAction("DeleteSession", f.selection());
});
</script>
