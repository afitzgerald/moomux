import { installWhitespaceFilter, showPhoneDiff } from "./iphone-diff.js";
import { installDiffFind } from "./iphone-diff-find.js";
import { readBaseText, readWorktreeText } from "./iphone-markdown.js";
import { normalizeHost } from "./host.js";
import { installPhoneChanges } from "./phone-changes.js";
import { installCreateFields } from "./create-fields.js";
import { installPromptSnippets } from "./snippets.js";
import { attachmentPayload } from "./prepare-attachment.js";
import { installTerminalActions } from "./iphone-terminal-actions.js";
import "./prompt-attach.css";
import "./iphone-create.css";
import "./mac-create.css";

const $ = id => document.getElementById(id);
const field = (form, name) => form.elements.namedItem(name);
const error = (dialog, message) => { dialog.querySelector(".error").textContent = message; };

export function installForms({ call, host, selection, canCreate, hideSurface, notice, alert, inspectFiles, prepareSessionCreated, phoneGit,
  organization, sessionEdit, desktop, macDesktop, reviewTarget, reviewLive, phoneTag, onManageRefresh,
  sessionById = reviewTarget, onDeleting, onDeleted }) {
  const create = $("create-sheet");
  const form = $("create-form");
  const phoneCreate = !!document.querySelector(".phone-list");
  if (phoneCreate) {
    create.classList.add("phone-create");
    form.querySelector(".create-body").before(form.querySelector(".buttons"));
  }
  if (phoneCreate || desktop) {
    $("submit-create").textContent = "Create";
    $("submit-create").setAttribute("aria-label", "Create session");
    $("create-branch-label").textContent = "Existing branch";
    $("create-pr-label").textContent = "PR";
    field(form, "Branch").placeholder = "resume, don't cut";
    field(form, "BaseBranch").placeholder = "the repo's default";
  }
  const get = name => field(form, name);
  // `local` is also a valid TCP hostname. Keep legacy local-socket drafts
  // at their existing key and give that particular remote a distinct one.
  const draftKey = host === "local" ? "prompt:tcp/local" : `prompt:${host || "local"}`;
  const fields = installCreateFields(form, updateUploads, call, desktop);
  if (phoneCreate || desktop) installPromptSnippets(form, () => fields.agent);
  let pending = false, opening = false, createFromPane = false;
  let managed;
  const manage = $("manage-sheet");
  const terminalActions = () => manage.classList.contains("terminal-actions");
  if (organization) {
    $("organize").hidden = false;
    $("organize").onclick = () => {
      if (terminalActions()) organization.open(managed.id, $("organize"));
      else {
        manage.close();
        organization.open(managed.id);
      }
    };
  }

  function show(dialog) {
    hideSurface(true);
    dialog.showModal();
  }
  for (const dialog of [create, manage, $("diff-sheet"), $("file-sheet")]) {
    dialog.querySelector("[data-close]").onclick = () => {
      dialog.close();
      // WKWebView needs the Cancel gesture to reopen the pane's keyboard.
      if (dialog === create && createFromPane) hideSurface(false);
    };
    dialog.addEventListener("close", () => {
      if (!document.querySelector("dialog[open]")) hideSurface(false);
    });
  }
  if (phoneGit) {
    // WKWebView can restore DOM focus from the queued close event, but
    // reopening the software keyboard needs the user's dismissal gesture.
    const dismiss = () => {
      manage.close();
      if (!document.querySelector("dialog[open]")) hideSurface(false);
    };
    manage.querySelector("[data-close]").onclick = dismiss;
    manage.oncancel = event => {
      event.preventDefault();
      dismiss();
    };
    installTerminalActions(manage);
  }
  $("new").onclick = () => openCreate();
  $("pane-new").onclick = () => openCreate(managed.id);
  async function openCreate(fromPane) {
    if (opening || pending || create.open || !canCreate()) return;
    opening = true;
    try {
      const [cfg, options] = await Promise.all([call("Config"), call("AgentOptions")]);
      if (!canCreate()) return;
      if (fromPane && (!manage.open || selection()?.id !== fromPane || $("pane-new").hidden)) return;
      const config = cfg.cfg;
      const projects = Object.keys(config.projects || {});
      if (!projects.length) throw Error(desktop ? "Add a project in Settings before creating a session." : "Add a project in Moomux on your Mac — Settings → Projects — and it appears here.");
      const names = [...new Set([...(config.order || []), ...projects.sort()])].filter(n => projects.includes(n));
      form.reset();
      get("Prompt").value = localStorage.getItem(draftKey) || "";
      get("Project").replaceChildren(...names.map(n => new Option(n)));
      if (phoneCreate) {
        get("Project").prepend(new Option("choose one", ""));
        const saved = get("Prompt").value && localStorage.getItem(`${draftKey}:project`);
        get("Project").value = projects.includes(saved) ? saved : "";
      } else if (projects.includes(selection()?.project)) get("Project").value = selection().project;
      fields.reset(config, options.agents);
      error(create, "");
      createFromPane = Boolean(fromPane);
      if (fromPane) manage.close();
      show(create);
      if (desktop) {
        create.tabIndex = -1;
        create.focus({ preventScroll: true });
      }
      form.querySelector(".create-body").scrollTop = 0;
    } catch (e) {
      if (fromPane && manage.open) error(manage, String(e));
      else alert(String(e));
    }
    finally { opening = false; }
  }
  function saveDraft() {
    localStorage.setItem(draftKey, get("Prompt").value);
    if (!phoneCreate) return;
    if (get("Prompt").value && get("Project").value) localStorage.setItem(`${draftKey}:project`, get("Project").value);
    else localStorage.removeItem(`${draftKey}:project`);
  }
  get("Prompt").oninput = () => { saveDraft(); updateUploads(); };
  if (phoneCreate) get("Project").addEventListener("change", saveDraft);
  let remaining = [], uploading = false;
  const appleAttachments = inspectFiles || macDesktop;
  const attachButton = $("prompt-attach");
  const picker = $("files");
  if (inspectFiles || desktop) {
    picker.parentElement.hidden = true;
    attachButton.hidden = false;
    attachButton.onclick = () => picker.click();
  }
  const prompt = get("Prompt");
  const promptLimit = 4000;
  const promptCount = document.createElement("p");
  promptCount.id = "prompt-limit";
  promptCount.setAttribute("role", "alert");
  promptCount.style.color = "var(--danger, #c0392b)";
  promptCount.hidden = true;
  prompt.closest("label").after(promptCount);
  function updateUploads() {
    const paused = !uploading && remaining.length > 0;
    $("upload-recovery").hidden = !paused;
    // The sheet is modal and covers the app notice, so it shows its own.
    $("upload-progress").hidden = !uploading;
    $("upload-progress").textContent = uploading ? `Uploading ${remaining[0]?.name ?? "files"}…` : "";
    $("upload-remaining").textContent = paused ?`Still to attach: ${remaining.map(file => file.name).join(", ")}` : "";
    const needsProject = !get("Project").value;
    if (phoneCreate || desktop) get("Name").placeholder = get("Branch").value ? "from the branch"
      : prompt.value.trim() ? "from the prompt" : "assigned";
    $("create-project-help").hidden = !phoneCreate || !needsProject;
    const tooLong = prompt.value.length > promptLimit;
    promptCount.hidden = !tooLong;
    promptCount.textContent = tooLong ? `The prompt is ${prompt.value.length} characters; the limit is ${promptLimit}. Attach long text as a file.` : "";
    $("submit-create").disabled = !canCreate() || uploading || paused || needsProject || !get("Agent").value || tooLong;
    picker.disabled = uploading || paused;
    attachButton.disabled = uploading || paused;
    create.querySelector("[data-close]").disabled = uploading;
    prompt.readOnly = uploading;
  }
  if (phoneCreate) form.addEventListener("input", updateUploads);
  function clearUploads() {
    remaining = [];
    uploading = false;
    $("upload-error").textContent = "";
    updateUploads();
  }
  async function uploadRemaining() {
    if (uploading || !remaining.length) return;
    const batch = remaining;
    let cursor = prompt.selectionStart;
    uploading = true;
    updateUploads();
    error(create, "");
    try {
      while (batch.length) {
        const payload = await attachmentPayload(batch[0], appleAttachments);
        if (remaining !== batch) return;
        const {path} = await call("SaveFile", payload);
        if (remaining !== batch) return;
        if (!path) throw Error(`No uploaded path returned for ${payload.name}`);
        prompt.setRangeText(` ${path} `, cursor, cursor, "end");
        cursor = prompt.selectionEnd;
        batch.shift();
        prompt.oninput();
      }
    } catch (e) {
      if (remaining === batch) {
        if (batch.length) $("upload-error").textContent = String(e);
        else error(create, String(e));
      }
    } finally {
      if (remaining === batch) {
        uploading = false;
        updateUploads();
      }
    }
  }
  function attachFiles(files) {
    const start = !remaining.length;
    remaining.push(...files);
    if (start) uploadRemaining();
    else updateUploads();
  }
  picker.onchange = () => {
    attachFiles([...picker.files]);
    picker.value = "";
  };
  $("retry-upload").onclick = uploadRemaining;
  $("skip-upload").onclick = clearUploads;
  create.addEventListener("close", clearUploads);
  form.ondragover = event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); };
  form.ondrop = event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    attachFiles([...event.dataTransfer.files]);
  };
  get("Prompt").onpaste = event => {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    attachFiles([...event.clipboardData.files]);
  };
  create.addEventListener("cancel", event => { if (uploading) event.preventDefault(); });
  function dismissCreate() {
    if (uploading) return;
    create.close();
    if (createFromPane) hideSurface(false);
  }
  create.querySelector("[data-close]").onclick = dismissCreate;
  create.oncancel = event => {
    if (event.target !== create) return;
    event.preventDefault();
    dismissCreate();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!create.open || pending || uploading || remaining.length || !canCreate() || !get("Project").value || !get("Agent").value || prompt.value.length > promptLimit) return;
    const req = fields.request();
    const sessionCreated = prepareSessionCreated(createFromPane);
    pending = true;
    create.close();
    if (createFromPane) hideSurface(false);
    notice("Creating session…", { pending: true });
    try {
      const result = await call("CreateSession", { req });
      if (!result.session) throw Error("No session in the reply. Check the list before retrying.");
      if (localStorage.getItem(draftKey) === req.Prompt) {
        localStorage.removeItem(draftKey);
        if (phoneCreate) localStorage.removeItem(`${draftKey}:project`);
      }
      if (result.session.id) sessionCreated(result.session.id, result.hint);
      notice(result.hint || `Created ${result.session.name}`);
    } catch (e) {
      error(create, String(e));
      updateUploads();
      show(create);
      form.querySelector(".create-body").scrollTop = 0;
      notice("");
    } finally { pending = false; }
  };

  const edit = $("session-fields");
  if (sessionEdit) {
    edit.hidden = true;
    for (const [button, tags] of [[$("edit-session"), false], [$("edit-tags"), true]]) {
      button.hidden = false;
      button.querySelector(".action-label").textContent = tags ? "Tags…" : "Edit Session…";
      button.onclick = () => {
        if (!terminalActions()) manage.close();
        sessionEdit.open(managed.id, tags);
      };
    }
  }
  let mutating = false;
  const reviewAvailable = s => s && reviewLive(s.id) && (!phoneGit || phoneGit.available(s).review);
  const tags = [["phone-ticket-link", "ticket"], ["phone-pr-link", "pr"]];
  const mergeButton = $("phone-merge-link");
  let mergeQuery;
  function refreshTerminalActions() {
    if (!terminalActions()) return;
    const session = reviewTarget(managed.id);
    const state = session && selection()?.state;
    const live = state && state !== "parked";
    $("park").disabled = mutating || !live;
    $("delete").disabled = mutating || !session || !!session.protected;
    $("changes").disabled = mutating || !phoneGit.available(session).changes;
    for (const id of ["pin", "manage-protect", "archive", "organize", "edit-session", "edit-tags"]) {
      $(id).disabled = mutating || !session;
    }
    if (!session) return;
    $("pin").querySelector(".action-label").textContent = session.pinned ? "Unpin" : "Pin to Top";
    $("manage-protect").querySelector(".action-label").textContent = session.protected ? "Unprotect" : "Protect from Deletion";
    $("archive").querySelector(".action-label").textContent = session.archived ? "Unarchive" : "Archive";
    const folder = session.folder || "None";
    $("organize").querySelector(".manage-folder").textContent = folder;
    $("organize").setAttribute("aria-description", `Current folder: ${folder}`);
  }
  function refreshReviewActions() {
    const session = managed && reviewTarget(managed.id);
    $("review").disabled = mutating || !reviewAvailable(session);
    if (!phoneTag) return;
    for (const [button, key] of tags) {
      const url = session && phoneTag.url(session[key]);
      $(button).hidden = !url;
      $(button).disabled = mutating || !url;
      $(button).title = url || "";
    }
    const pr = session && phoneTag.url(session.pr);
    const ticket = session && phoneTag.url(session.ticket);
    const key = JSON.stringify([session?.id, pr, ticket]);
    if (mergeQuery?.key === key) return;
    const query = mergeQuery = {key};
    mergeButton.hidden = true;
    mergeButton.title = "";
    if (pr || ticket) Promise.resolve(phoneTag.mergeTarget(pr, ticket)).then(url => {
      if (mergeQuery !== query || !url || (url !== pr && url !== ticket)) return;
      mergeButton.title = url;
      mergeButton.hidden = false;
    }).catch(() => {}); // Availability is optional; ordinary tag buttons remain usable.
  }
  onManageRefresh(() => {
    if (manage.open) {
      refreshReviewActions();
      refreshTerminalActions();
    }
    if (manage.open && !terminalActions() && !mutating) {
      const target = reviewTarget(managed.id);
      $("delete").disabled = !target || !!target.protected;
    }
    if (create.open) updateUploads();
  });
  if (phoneTag) for (const [button, key] of tags) {
    $(button).onclick = () => {
      const s = reviewTarget(managed.id);
      const url = s && phoneTag.url(s[key]);
      if (url && url === $(button).title) mutate(() => phoneTag.open(url));
    };
  }
  mergeButton.onclick = () => {
    const session = reviewTarget(managed.id);
    const url = mergeButton.title;
    if (url && session && [session.pr, session.ticket].some(tag => phoneTag.url(tag) === url))
      mutate(() => phoneTag.open(url, true));
  };
  async function mutate(action, close = true) {
    if (mutating) return;
    mutating = true;
    const controls = [...manage.querySelectorAll("button, input, select")].filter(c => !c.disabled);
    controls.forEach(c => { c.disabled = true; });
    error(manage, "");
    try {
      await action();
      if (close) manage.close();
    } catch (e) { error(manage, String(e)); }
    finally {
      controls.forEach(c => { c.disabled = false; });
      mutating = false;
      refreshReviewActions();
      refreshTerminalActions();
    }
  }
  $("manage").onclick = () => {
    if (mutating) return;
    managed = selection();
    mergeQuery = null;
    if (!managed) return;
    const inTerminal = phoneGit && !$("pane-details").hidden;
    manage.classList.toggle("terminal-actions", Boolean(inTerminal));
    manage.querySelector("[data-close]").textContent = inTerminal ? "Done" : "Close";
    $("manage-title").textContent = inTerminal ? "Session Actions" : managed.name;
    $("manage-protect").hidden = !inTerminal;
    $("organize").querySelector(".action-label").textContent = inTerminal ? "Folder" : "Organize…";
    $("organize").querySelector(".manage-folder").hidden = !inTerminal;
    if (!inTerminal) $("organize").removeAttribute("aria-description");
    $("delete").disabled = !!managed.protected;
    $("park").disabled = false;
    for (const name of ["name", "folder", "ticket", "pr"]) field(edit, name).value = managed[name] || "";
    $("pin").querySelector(".action-label").textContent = managed.pinned ? "Unpin" : "Pin to Top";
    $("archive").querySelector(".action-label").textContent = managed.archived ? "Unarchive" : "Archive";
    $("park").querySelector(".action-label").textContent = inTerminal ? "Kill tmux" :
      managed.state === "parked" ? "Start Session" : "Kill tmux";
    $("park").toggleAttribute("data-destructive", inTerminal || managed.state !== "parked");
    $("delete").querySelector(".action-label").textContent = "Delete Session…";
    refreshReviewActions();
    $("changes").disabled = phoneGit && !phoneGit.available(managed).changes;
    refreshTerminalActions();
    error(manage, "");
    show(manage);
    manage.querySelector(".manage-content").scrollTop = 0;
  };
  const act = (method, args = {}) => call(method, { id: managed.id, ...args });
  edit.onsubmit = event => {
    event.preventDefault();
    const next = Object.fromEntries(new FormData(edit));
    mutate(async () => {
      // Each operation is idempotent. Remember successful steps if a later
      // one fails so retry doesn't repeat them.
      if (next.name !== managed.name) { await act("RenameSession", {name:next.name}); managed.name = next.name; }
      if (next.folder !== managed.folder) { await act("SetSessionFolder", {name:next.folder}); managed.folder = next.folder; }
      if (next.ticket !== managed.ticket || next.pr !== managed.pr) {
        await act("SetSessionTags", {ticket:next.ticket, pr:next.pr});
      }
    });
  };
  for (const [id, method, key] of [["pin", "SetSessionPinned", "pinned"], ["manage-protect", "SetSessionProtected", "protected"], ["archive", "SetSessionArchived", "archived"]]) {
    $(id).onclick = () => {
      const session = terminalActions() ? reviewTarget(managed.id) : managed;
      if (session && !$(id).disabled) mutate(() => act(method, {on:!session[key]}), !terminalActions());
    };
  }
  $("park").onclick = () => {
    if (terminalActions()) {
      const current = reviewTarget(managed.id);
      if (current && !$("park").disabled) askAction("KillTmux", current);
      return;
    }
    if (managed.state === "parked") return mutate(() => act("EnsureTmux"));
    return askAction("KillTmux", managed);
  };
  function runGit(method, fallback) {
    if (!phoneGit) return mutate(fallback);
    manage.close();
    return phoneGit.run(managed.id, method);
  }
  $("review").onclick = () => {
    if (reviewAvailable(reviewTarget(managed.id))) runGit("Review", () => act("Review"));
  };
  let fileRequest = 0;
  function showFile(title, back, content, status) {
    const request = ++fileRequest;
    $("file-back").textContent = back;
    $("file-title").textContent = title;
    $("file-title").title = title;
    $("file-status").textContent = status;
    $("file-content").replaceChildren(content);
    show($("file-sheet"));
    $("file-reader-body").scrollTo(0, 0);
    return request;
  }
  async function openFile(id, path, title, back, reply, current = () => true) {
    const request = showFile(title, back, "", "Loading…");
    try {
      const result = reply ?? await call("ReadFile", { id, path });
      if (request !== fileRequest || !$("file-sheet").open || !current()) return;
      if (!result.path) throw Error("No file path in the reply.");
      const bytes = Uint8Array.from(atob(result.data ?? ""), char => char.charCodeAt(0));
      $("file-content").textContent = new TextDecoder().decode(bytes);
      $("file-status").textContent = bytes.length ? "" : "Empty file";
    } catch (e) {
      if (request === fileRequest && $("file-sheet").open && current()) $("file-status").textContent = String(e);
    }
  }
  const phoneChanges = phoneGit ? installPhoneChanges($, {
    call, computer: normalizeHost(host) || host, openFile, show, hideSurface, connection: phoneGit.connection,
    opened: phoneGit.changesOpened, closed: phoneGit.changesClosed,
  }) : null;
  function renderChanges(session, result) {
    $("diff-summary").textContent = !result.ok ? "No Git worktree" : `Against ${result.base || "HEAD"}${result.truncated ? " · truncated" : ""}`;
    $("patch").textContent = result.patch || "No changes";
    $("patch").hidden = false;
    const files = $("changed-files");
    files.replaceChildren();
    if (desktop && result.ok) {
      const root = session.worktree_path?.startsWith("/") ? session.worktree_path.replace(/\/+$/, "") : null;
      return showPhoneDiff(files, $("patch"), $("diff-summary"), result,
        root !== null ? path => openFile(session.id, `${root}/${path}`, path, "Back to diff") : null,
        root !== null ? path => readWorktreeText(call, session.id, `${root}/${path}`) : null,
        (path, commit) => readBaseText(call, session.id, path, commit));
    } else if (desktop) $("patch").hidden = true;
  }
  async function showChanges(session) {
    const result = await call("Diff", { id: session.id });
    const dialog = $("diff-sheet");
    renderChanges(session, result);
    const updateFilters = desktop ? installWhitespaceFilter(dialog, installDiffFind(dialog)) : null;
    const refresh = $("diff-refresh");
    refresh.hidden = !updateFilters;
    refresh.disabled = false;
    refresh.onclick = async function reload() {
      refresh.disabled = true;
      try {
        const updated = await call("Diff", { id: session.id });
        if (!dialog.open || refresh.onclick !== reload) return;
        const top = dialog.getBoundingClientRect().top;
        const anchor = [...dialog.querySelectorAll("[data-review-path]")]
          .find(row => row.getBoundingClientRect().bottom > top);
        const offset = anchor?.getBoundingClientRect().top;
        const scroll = dialog.scrollTop;
        renderChanges(session, updated);
        updateFilters?.();
        const same = anchor && dialog.querySelector(`[data-review-path="${CSS.escape(anchor.dataset.reviewPath)}"]`);
        if (same?.getClientRects().length) dialog.scrollTop += same.getBoundingClientRect().top - offset;
        else dialog.scrollTop = scroll;
      } catch (error) {
        if (dialog.open && refresh.onclick === reload) alert(`Could not refresh changes: ${error}`);
      } finally {
        if (refresh.onclick === reload) refresh.disabled = false;
      }
    };
    show(dialog);
  }
  $("changes").onclick = () => runGit("Diff", () => showChanges(managed));
  const confirmation = $("action-confirmation");
  const confirm = $("confirm-action");
  const cancel = $("cancel-action");
  const hazards = $("hazards");
  let requested;
  async function askAction(method, session) {
    if (!session || confirmation.open || mutating) return;
    const remove = method === "DeleteSession";
    if (remove && sessionById(session.id)?.protected) {
      alert(`${session.name} is protected from deletion.`);
      return;
    }
    const request = { method, id: session.id, name: session.name };
    requested = request;
    $("action-title").textContent = remove ? `Delete “${request.name}”?` : `Kill tmux for ${request.name}?`;
    $("action-description").textContent = remove
      ? "This permanently removes the session, stops its tmux, and deletes its worktree and any branch Moomux created for it."
      : "Its tmux session ends. The worktree and branch stay. Attach starts it again.";
    confirm.textContent = remove ? "Delete Session" : "Kill tmux";
    confirm.disabled = remove;
    cancel.disabled = false;
    error(confirmation, "");
    hazards.textContent = remove ? "Checking for changed files and unpushed commits…" : "";
    show(confirmation);
    if (!remove) return;
    const unchecked = "Couldn’t check for changed files or unpushed commits. Uncommitted or unpushed work may be lost.";
    let warning;
    try {
      const [status, summary] = await Promise.all(["WorktreeStatus", "ChangeSummary"].map(m => call(m, { id: request.id })));
      const risks = [];
      if (status?.dirty || summary?.files > 0) risks.push(`${summary?.files || "Some"} changed file${summary?.files === 1 ? "" : "s"}`);
      if (status?.unpushed || summary?.commits > 0) risks.push(`${summary?.commits || "Some"} unpushed commit${summary?.commits === 1 ? "" : "s"}`);
      warning = [
        risks.length ? `Work that will be lost: ${risks.join(" and ")}.` : "",
        !status?.ok || !summary || summary.ok === false ? unchecked : "",
      ].filter(Boolean).join(" ") || "No changed files or unpushed commits found.";
    } catch {
      warning = unchecked;
    }
    if (requested !== request || !confirmation.open) return;
    hazards.textContent = warning;
    confirm.disabled = false;
  }
  $("delete").onclick = () => {
    const current = terminalActions() ? reviewTarget(managed.id) : managed;
    if (current) askAction("DeleteSession", current);
  };
  if (phoneGit) {
    for (const [id, method, key] of [["detail-pin", "SetSessionPinned", "pinned"], ["detail-protect", "SetSessionProtected", "protected"], ["detail-archive", "SetSessionArchived", "archived"]]) {
      $(id).onclick = async () => {
        const current = selection();
        if (!current || !reviewTarget(current.id) || $(id).disabled) return;
        $(id).disabled = true;
        try { await call(method, { id: current.id, on: !reviewTarget(current.id)[key] }); }
        catch (e) { alert(String(e)); }
        finally { $(id).disabled = false; }
      };
    }
    $("detail-park").onclick = () => askAction("KillTmux", selection());
    $("detail-delete").onclick = () => askAction("DeleteSession", selection());
  }
  cancel.onclick = () => confirmation.close();
  confirmation.addEventListener("cancel", event => { if (mutating) event.preventDefault(); });
  confirmation.addEventListener("close", () => {
    if (!document.querySelector("dialog[open]")) hideSurface(false);
  });
  confirm.onclick = async () => {
    if (!confirmation.open || confirm.disabled || mutating) return;
    const { method, id, name } = requested;
    const del = method === "DeleteSession";
    // The desktop row menu can act on an unselected session.
    const target = del || desktop ? sessionById(id) : reviewTarget(id);
    if (del && target?.protected) {
      confirm.disabled = true;
      error(confirmation, "This session is protected from deletion.");
      return;
    }
    if (!target || (!del && !reviewLive(id))) {
      confirm.disabled = true;
      error(confirmation, "This session is no longer available for that action.");
      return;
    }
    mutating = true;
    cancel.disabled = confirm.disabled = true;
    const warning = hazards.textContent;
    hazards.textContent = del ? "Deleting session…" : "Killing tmux…";
    error(confirmation, "");
    if (del) onDeleting?.(id);
    try {
      const result = await call(method, { id });
      confirmation.close();
      manage.close();
      if (del) {
        onDeleted?.(id);
        notice(result?.hint || `Deleted ${name}`);
      }
    } catch (e) {
      hazards.textContent = warning;
      error(confirmation, `${del ? "Couldn’t delete the session" : "Couldn’t kill tmux"}: ${e.message || e}`);
      confirm.disabled = false;
    } finally {
      if (del) onDeleting?.(null);
      cancel.disabled = false;
      mutating = false;
    }
  };
  return { phoneChanges, openFile, askDelete: session => askAction("DeleteSession", session),
    askKill: session => askAction("KillTmux", session),
    openTerminalFile: (id, path, reply) => openFile(id, path, path, "Back to terminal", reply),
    showTerminalFile: (name, content) => showFile(name, "Back to terminal", content, content === "" ? "Empty file" : "") };
}
