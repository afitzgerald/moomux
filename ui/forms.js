import "@afitzgerald/hunkwork-web/patch.css";
import "./file-review.css";
import "@afitzgerald/hunkwork-web/comparison.css";
import "./iphone-reader-parity.css";
import { store } from "./store.js";
import { installPromptSnippets } from "./snippets.js";
import "./phone-changes.css";
import "./create-sheet.css";
import "./phone-create.css";
import "./desktop-create.css";

const $ = id => document.getElementById(id);

// The create and manage sheets are Vue components (components/CreateSheet.vue, ManageSheet.vue).
// They read these options, and publish openCreate/openManage/askAction, through store.forms.
// The Changes sheet is DiffSheet.vue; it publishes open/back/connectionChanged/openInline as store.forms.diffSheet.
export function installForms({ call, host, selection, reviewInChat, canCreate, hideSurface, notice, alert, inspectFiles, prepareSessionCreated, phoneGit,
  organization, sessionEdit, desktop, macDesktop, reviewTarget, reviewLive, killLive, phoneTag, onManageRefresh,
  sessionById = reviewTarget, onDeleting, onDeleted, openInteractiveHtml, invoke }) {
  const f = store.forms;
  function show(dialog) {
    hideSurface(true);
    dialog.showModal();
  }
  Object.assign(f, { call, host, selection, reviewInChat, canCreate, hideSurface, notice, alert, inspectFiles, prepareSessionCreated, phoneGit,
    organization, sessionEdit, desktop, macDesktop, reviewTarget, reviewLive, killLive, phoneTag, sessionById, onDeleting, onDeleted, show,
    showChanges, openFile, invoke, phoneCreate: !!document.querySelector(".phone-list") });
  if (f.phoneCreate || desktop) installPromptSnippets($("create-form"), () => f.createAgent());
  onManageRefresh(() => f.refreshManage());
  const fileSheet = $("file-sheet");
  fileSheet.querySelector("[data-close]").onclick = () => fileSheet.close();
  fileSheet.addEventListener("close", () => {
    if (!document.querySelector("dialog[open]")) hideSurface(false);
  });
  $("new").onclick = () => f.openCreate();
  $("manage").onclick = event => {
    // WebKit does not focus a tapped button. Focus it so closing Actions or Changes returns focus here.
    if (document.activeElement === document.body) event.currentTarget.focus({ preventScroll: true });
    f.openManage();
  };
  let fileRequest = 0;
  const showFile = (back, title, status, { content = "", open = null, name = "" } = {}) => {
    store.file = { back, title, status, content, open, name };
    return ++fileRequest;
  };
  function openFileSheet(request) {
    show($("file-sheet"));
    $("file-reader-body").scrollTo(0, 0);
    return request;
  }
  async function openFile(id, path, title, back, reply, current = () => true) {
    const request = openFileSheet(showFile(back, title, "Loading…"));
    try {
      const result = reply ?? await call("ReadFile", { id, path });
      if (request !== fileRequest || !$("file-sheet").open || !current()) return;
      if (!result.path) throw Error("No file path in the reply.");
      const bytes = Uint8Array.from(atob(result.data ?? ""), char => char.charCodeAt(0));
      showFile(back, title, bytes.length ? "" : "Empty file", {
        content: new TextDecoder().decode(bytes),
        name: result.truncated ? "" : result.path,
      });
    } catch (e) {
      if (request === fileRequest && $("file-sheet").open && current()) showFile(back, title, String(e));
    }
  }
  const sheet = () => f.diffSheet;
  function showTerminalFile(name, content, open, { title = name, back = "Back to terminal" } = {}) {
    if (typeof content === "string" && /\.html?$/i.test(name)) return openInteractiveHtml(name, content);
    showFile(back, title, content === "" ? "Empty file" : "", { content, open, name });
    openFileSheet();
  }
  const phoneChanges = phoneGit ? {
    open: (...args) => sheet().open(...args),
    back: () => sheet().back(),
    connectionChanged: () => sheet()?.connectionChanged(),
  } : null;
  // Each installation belongs to one connected host; a switch/relaunch starts
  // a new webview document. Session IDs are only unique within that host.
  async function showChanges(session) {
    const result = await call("Diff", { id: session.id });
    sheet().openInline(session, result);
  }
  return { phoneChanges, openFile, askDelete: session => f.askAction("DeleteSession", session),
    askKill: session => f.askAction("KillTmux", session),
    showTerminalFile };
}
