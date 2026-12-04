import { installWhitespaceFilter, showPhoneDiff } from "./iphone-diff.js";
import { installDiffFind } from "./iphone-diff-find.js";
import { installPhoneDiffNavigation, reviewTop } from "./iphone-diff-navigation.js";
import { revisionText } from "./iphone-markdown.js";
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

export function installForms({ call, host, selection, canCreate, hideSurface, notice, inspectFiles, sessionCreated, phoneGit,
  organization, sessionEdit, desktop, macDesktop, reviewTarget, reviewLive, phoneTag, onManageRefresh,
  sessionById = reviewTarget, onDeleted }) {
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
  let restoreChangesFocus;
  for (const dialog of phoneGit ? [manage, $("diff-sheet")] : []) {
    // WKWebView can restore DOM focus from the queued close event, but
    // reopening the software keyboard needs the user's dismissal gesture.
    const dismiss = () => {
      dialog.close();
      if (!document.querySelector("dialog[open]")) hideSurface(false);
      if (dialog === $("diff-sheet")) {
        restoreChangesFocus?.();
        restoreChangesFocus = null;
      }
    };
    dialog.querySelector("[data-close]").onclick = dismiss;
    dialog.oncancel = event => {
      event.preventDefault();
      dismiss();
    };
    if (dialog === manage) installTerminalActions(manage);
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
      else notice(String(e));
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
    $("upload-remaining").textContent = paused ? `Still to attach: ${remaining.map(file => file.name).join(", ")}` : "";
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
      if (result.session.id) sessionCreated(result.session.id, result.hint, !createFromPane);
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
      button.querySelector(".action-label").textContent = tags ? "Tags…" : desktop ? "Edit Session…" : "Rename…";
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
    if (desktop && manage.open && !mutating) {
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
    if (desktop) $("delete").disabled = !!managed.protected;
    else $("delete").disabled = false;
    $("park").disabled = false;
    for (const name of ["name", "folder", "ticket", "pr"]) field(edit, name).value = managed[name] || "";
    $("pin").querySelector(".action-label").textContent = managed.pinned ? "Unpin" : "Pin to Top";
    $("archive").querySelector(".action-label").textContent = managed.archived ? "Unarchive" : "Archive";
    $("park").querySelector(".action-label").textContent = inTerminal ? "Kill tmux" :
      managed.state === "parked" ? "Start Session" : "Kill tmux";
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
    if (document.documentElement.classList.contains("ios") && !window.moomuxDesktop) return askAction("KillTmux");
    return mutate(() => act("KillTmux"));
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
    $("file-status").textContent = status;
    $("file-content").replaceChildren(content);
    show($("file-sheet"));
    $("file-content").scrollTop = $("file-content").scrollLeft = 0;
    return request;
  }
  async function openFile(id, path, title, back, reply) {
    const request = showFile(title, back, "", "Loading…");
    try {
      const result = reply ?? await call("ReadFile", { id, path });
      if (request !== fileRequest || !$("file-sheet").open) return;
      if (!result.path) throw Error("No file path in the reply.");
      const bytes = Uint8Array.from(atob(result.data ?? ""), char => char.charCodeAt(0));
      $("file-content").textContent = new TextDecoder().decode(bytes);
      $("file-status").textContent = bytes.length ? "" : "Empty file";
    } catch (e) {
      if (request === fileRequest && $("file-sheet").open) $("file-status").textContent = String(e);
    }
  }
  // Each installation belongs to one connected host; a switch/relaunch starts
  // a new webview document. Session IDs are only unique within that host.
  function renderChanges(session, result) {
    $("diff-summary").textContent = !result.ok ? "No Git worktree" : `Against ${result.base || "HEAD"}${result.truncated ? " · truncated" : ""}`;
    $("patch").textContent = result.patch || "No changes";
    $("patch").hidden = false;
    const files = $("changed-files");
    files.replaceChildren();
    if ((inspectFiles || desktop) && result.ok) {
      const root = session.worktree_path?.startsWith("/") ? session.worktree_path.replace(/\/+$/, "") : null;
      return showPhoneDiff(files, $("patch"), $("diff-summary"), result,
        root !== null ? path => openFile(session.id, `${root}/${path}`, path, "‹ Changes") : null,
        root !== null ? async path => {
          const fullPath = `${root}/${path}`;
          const reply = await call("ReadFile", { id: session.id, path: fullPath });
          if (reply.path !== fullPath) throw Error("File unavailable");
          return revisionText(reply);
        } : null, async (path, commit) => {
          const reply = await call("ReadBaseFile", { id: session.id, path, commit });
          if (reply.ok !== true) return null;
          if (reply.commit !== commit) throw Error("Core did not confirm the requested commit");
          return revisionText(reply);
        }, inspectFiles);
    } else if (inspectFiles || desktop) $("patch").hidden = true;
  }
  async function showChanges(session, current = () => true, restoreFocus) {
    const result = await call("Diff", { id: session.id });
    if (!current()) return;
    const dialog = $("diff-sheet");
    let updateFilters;
    const navigate = inspectFiles ? installPhoneDiffNavigation(dialog, session.name, () => updateFilters?.()) : null;
    const render = response => {
      const groups = renderChanges(session, response);
      navigate?.(groups);
    };
    render(result);
    updateFilters = inspectFiles || desktop ? installWhitespaceFilter(dialog, installDiffFind(dialog)) : null;
    const refresh = $("diff-refresh");
    refresh.hidden = !updateFilters;
    refresh.disabled = false;
    refresh.onclick = async function reload() {
      refresh.disabled = true;
      try {
        const updated = await call("Diff", { id: session.id });
        if (!dialog.open || refresh.onclick !== reload) return;
        const top = reviewTop(dialog);
        const attribute = dialog.dataset.diffRoute === "list" ? "data-list-path" : "data-review-path";
        const anchor = Array.from(dialog.querySelectorAll(`[${attribute}]`))
          .find(row => row.getBoundingClientRect().bottom > top);
        const offset = anchor?.getBoundingClientRect().top;
        const scroll = dialog.scrollTop;
        render(updated);
        updateFilters?.();
        if (anchor) {
          const same = dialog.querySelector(`[${attribute}="${CSS.escape(anchor.getAttribute(attribute))}"]`);
          if (same?.getClientRects().length) dialog.scrollTop += same.getBoundingClientRect().top - offset;
        } else dialog.scrollTop = scroll;
      } catch (error) {
        if (dialog.open && refresh.onclick === reload) notice(`Could not refresh changes: ${error}`);
      } finally {
        if (refresh.onclick === reload) refresh.disabled = false;
      }
    };
    restoreChangesFocus = restoreFocus;
    show(dialog);
  }
  $("changes").onclick = () => runGit("Diff", () => showChanges(managed));
  const confirmation = $("action-confirmation");
  const confirm = $("confirm-action");
  const cancel = $("cancel-action");
  let requested;
  async function askAction(method, session = managed) {
    if (confirmation.open || mutating) return;
    if ((desktop || phoneGit) && method === "DeleteSession" && sessionById(session.id)?.protected) {
      notice(`${session.name} is protected from deletion.`);
      return;
    }
    const request = { method, id: session.id, name: session.name };
    requested = request;
    const remove = method === "DeleteSession";
    $("action-title").textContent = remove ? `Delete ${request.name}?` : `Stop ${request.name}'s agent?`;
    const fromTerminalActions = manage.open && terminalActions();
    confirm.textContent = remove ? (fromTerminalActions ? "Delete" : "Delete worktree and session") :
      (fromTerminalActions ? "Kill tmux" : "Stop agent");
    confirm.disabled = remove;
    cancel.disabled = false;
    error(confirmation, "");
    $("hazards").textContent = remove ? "Checking worktree status…" :
      "Its tmux session ends. The worktree and branch stay." + (fromTerminalActions ? " Attach starts it again." : "");
    confirmation.showModal();
    if (!remove) return;
    try {
      const [status, summary] = await Promise.all(["WorktreeStatus", "ChangeSummary"].map(m => call(m, { id: request.id })));
      if (requested !== request || !confirmation.open) return;
      const hazards = [];
      if (!status.ok) hazards.push("Worktree status is unknown.");
      if (status.dirty) hazards.push(`${summary.files || "Some"} changed file${summary.files === 1 ? "" : "s"}.`);
      if (status.unpushed) hazards.push(`${summary.commits || "Some"} unpushed commit${summary.commits === 1 ? "" : "s"}.`);
      hazards.push(`This deletes ${request.name}, its worktree and branch.`);
      $("hazards").textContent = hazards.join(" ");
      confirm.disabled = false;
    } catch (e) {
      if (requested === request && confirmation.open) {
        // Swift keeps Delete enabled and warns instead of blocking.
        $("hazards").textContent = `Couldn't check ${request.name}'s worktree for uncommitted or unpushed work. Anything not pushed is lost. This deletes ${request.name}, its worktree and branch.`;
        confirm.disabled = false;
      }
    }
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
        catch (e) { notice(String(e)); }
        finally { $(id).disabled = false; }
      };
    }
    $("detail-park").onclick = () => askAction("KillTmux", selection());
    $("detail-delete").onclick = () => askAction("DeleteSession", selection());
  }
  cancel.onclick = () => confirmation.close();
  confirmation.addEventListener("cancel", event => { if (mutating) event.preventDefault(); });
  confirm.onclick = async () => {
    if (!confirmation.open || confirm.disabled || mutating) return;
    const { method, id, name } = requested;
    const current = selection();
    // Delete acts on the session that was asked about, which a Mac row menu
    // may not have selected. Other actions still follow the selection.
    const del = method === "DeleteSession";
    if ((desktop || phoneGit) && del && sessionById(id)?.protected) {
      confirm.disabled = true;
      error(confirmation, "This session is protected from deletion.");
      return;
    }
    if (!(del ? sessionById(id) : reviewTarget(id)) || (!del && current?.id !== id) ||
        (method === "KillTmux" && current.state === "parked")) {
      confirm.disabled = true;
      error(confirmation, "This session is no longer available for that action.");
      return;
    }
    mutating = true;
    cancel.disabled = confirm.disabled = true;
    try {
      const result = await call(method, { id });
      if (method === "DeleteSession") notice(result.hint || `Deleted ${name}`);
      confirmation.close();
      manage.close();
      if (method === "DeleteSession") onDeleted?.(id);
    } catch (e) {
      error(confirmation, String(e));
      confirm.disabled = false;
    } finally {
      cancel.disabled = false;
      mutating = false;
    }
  };
  return { showChanges, askDelete: session => askAction("DeleteSession", session),
    openTerminalFile: (id, path, reply) => openFile(id, path, path, "‹ Terminal", reply),
    showTerminalFile: (name, content) => showFile(name, "‹ Terminal", content, content === "" ? "Empty file" : "") };
}
