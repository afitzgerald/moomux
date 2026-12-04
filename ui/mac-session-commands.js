// AppKit owns the key equivalents. Never register a second DOM key handler.
const menuBlocked = () => document.querySelector("dialog[open], .mac-row-menu:not([hidden])");
function workspaceHasFocus() {
  const focus = document.activeElement;
  return !focus?.closest("input, textarea, select, #terminal, iframe") && !focus?.isContentEditable;
}
export function sessionShortcutAllowed() {
  return !menuBlocked() && workspaceHasFocus();
}

export function installMacSessionCommands(getState, getPane, run, notice, workspaceActions) {
  for (const command of ["tags", "edit"]) {
    document.getElementById(`inspector-${command}`).onclick = () => {
      const current = getState();
      if (current?.actions[command]) run(command, current.id).catch(error => notice(String(error)));
    };
  }
  const bridge = () => window.webkit?.messageHandlers?.moomuxSessionMenu;
  let published;
  let revision = 0, busy = false;
  const page = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const token = () => `${page}:${revision}`;
  function state() {
    if (busy || menuBlocked()) return { actions: {} };
    const current = getState();
    const pane = getPane();
    const workspace = workspaceActions();
    const available = { settings: true, ...workspace, ...current?.actions };
    const webTerminal = pane?.renderer === "web" &&
      document.activeElement.matches("#terminal:not([hidden]) .xterm-helper-textarea");
    const state = { id: null, actions: {
      settings: true, about: true, "recent-messages": true, ...(workspace.computer ? { computer: true } : {}),
    } };
    // A text editor is not a terminal. Leave its editing shortcuts to WebKit.
    if (workspaceHasFocus() || webTerminal) {
      state.actions = available;
      state.id = current?.id ?? null;
    }
    else if (document.activeElement.id === "search") state.actions.find = true;
    if (webTerminal) Object.assign(state.actions, { "zoom-in": true, "zoom-out": true, "zoom-reset": true });
    // Native Ghostty is a sibling of the webview, so its real focus is only
    // known to AppKit. Keep its actions separate from the DOM responder's.
    if (pane?.renderer === "native" && !document.getElementById("terminal").hidden) {
      state.terminal = { instance: pane.instance, id: current?.id ?? null, actions: available };
    }
    return state;
  }
  function refresh() {
    const current = state();
    const signature = JSON.stringify(current);
    if (signature !== published && bridge()) {
      published = signature;
      revision++;
      bridge().postMessage({ ...current, revision: token() });
    }
  }
  document.addEventListener("focusin", refresh);
  document.addEventListener("focusout", () => queueMicrotask(refresh));
  document.addEventListener("toggle", refresh, true);
  window.addEventListener("resize", refresh);
  window.addEventListener("pagehide", () => { published = undefined; bridge()?.postMessage(null); });
  window.addEventListener("pageshow", refresh);
  window.addEventListener("moomux-session-menu-ready", refresh);
  window.moomuxSessionCommand = (command, expected, terminalInstance = "") => {
    refresh();
    const current = state();
    const actions = terminalInstance
      ? (current.terminal?.instance === terminalInstance ? current.terminal.actions : {})
      : current.actions;
    if (expected !== token() || !Object.hasOwn(actions, command)) return false;
    if (command === "merge") return true; // Native checks the installed handler again before opening.
    const value = actions[command];
    const id = command === "diff" ? value.id : terminalInstance ? current.terminal.id : current.id;
    busy = true;
    refresh();
    try {
      Promise.resolve(run(command, id, value)).catch(error => notice(String(error)))
        .finally(() => { busy = false; refresh(); });
    } catch (error) { busy = false; refresh(); notice(String(error)); return false; }
    if (command !== "tags" && command !== "edit") return true;
    const sheet = document.getElementById("edit-session-sheet");
    if (sheet.open) sheet.addEventListener("close", () => {
      // Watch may have replaced the originating sidebar button while editing.
      if (document.activeElement === document.body && !document.querySelector("dialog[open]")) {
        const row = document.querySelector(`.row[data-session-id="${CSS.escape(id)}"]`);
        (row || document.getElementById("search")).focus({ preventScroll: true });
      }
    }, { once: true });
    return true;
  };
  refresh();
  return refresh;
}
