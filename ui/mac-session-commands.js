import { usesExternalDiffShortcut } from "./mac-settings.js";

// AppKit owns the key equivalents. Never register a second DOM key handler.
export const workspaceMenuOpen = () =>
  document.querySelector("dialog[open], .pilot-row-menu[data-state=open]");
function workspaceHasFocus() {
  const focus = document.activeElement;
  return !focus?.closest("input, textarea, select, #terminal, iframe") && !focus?.isContentEditable;
}
// A dialog can own native menu commands while it is the topmost one open.
const dialogCommands = new WeakMap();
export function registerDialogCommands(dialog, commands) {
  dialogCommands.set(dialog, commands);
}
// DOM order is not top-layer order, so without focus inside a dialog only a lone
// open dialog is known to be on top.
function dialogOwner() {
  const open = document.querySelectorAll("dialog[open]");
  const top = document.activeElement?.closest("dialog[open]") ?? (open.length === 1 ? open[0] : null);
  return top && dialogCommands.get(top);
}
export function sessionShortcutAllowed() {
  return !workspaceMenuOpen() && workspaceHasFocus();
}

// The inspector's Tags and Edit buttons, on every desktop.
export function installInspectorCommands(getState, run, notice) {
  for (const command of ["tags", "edit"]) {
    document.getElementById(`inspector-${command}`).onclick = () => {
      const current = getState();
      if (current?.actions[command]) Promise.resolve(run(command, current.id)).catch(error => notice(String(error)));
    };
  }
}

export function installMacSessionCommands(getState, getActivePane, run, notice, workspaceActions) {
  installInspectorCommands(getState, run, notice);
  const bridge = () => window.webkit?.messageHandlers?.moomuxSessionMenu;
  // The toolbar opens desktop Changes; Session Actions can also open the inline diff.
  const changesOpen = () => document.querySelector("#desktop-changes[open], #diff-sheet[open]");
  const quitHint = document.createElement("div");
  quitHint.popover = "manual";
  quitHint.className = "changes-quit-hint";
  quitHint.role = "status";
  quitHint.textContent = "Press ⌘Q again to quit Moomux";
  let quitTimer;
  window.addEventListener("moomux-confirm-quit", () => {
    const changes = changesOpen();
    if (!changes) return;
    if (!quitHint.isConnected) changes.append(quitHint);
    quitHint.showPopover();
    clearTimeout(quitTimer);
    quitTimer = setTimeout(() => quitHint.remove(), 3000);
  });
  let published;
  let revision = 0, busy = false;
  const page = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const token = () => `${page}:${revision}`;
  function state() {
    const owned = dialogOwner();
    if (owned) return { actions: Object.fromEntries(Object.keys(owned).map(command => [command, true])) };
    if (busy || workspaceMenuOpen()) return { actions: {} };
    const current = getState();
    const workspace = workspaceActions();
    const available = { settings: true, ...workspace, ...current?.actions };
    const webTerminal = getActivePane() &&
      document.activeElement.matches("#terminal:not([hidden]) .xterm-helper-textarea");
    const state = { id: null, actions: {
      settings: true, about: true, help: true, "report-issue": true, "recent-messages": true, ...(workspace.computer ? { computer: true } : {}),
    } };
    // A text editor is not a terminal. Leave its editing shortcuts to WebKit.
    if (workspaceHasFocus() || webTerminal) {
      state.actions = available;
      state.id = current?.id ?? null;
    }
    else if (document.activeElement.id === "search") state.actions.find = true;
    else if (available.find === "chat" && document.activeElement.closest("#chat")) state.actions.find = "chat";
    if (webTerminal) Object.assign(state.actions, { "zoom-in": true, "zoom-out": true, "zoom-reset": true });
    return state;
  }
  function refresh() {
    const current = state();
    if (changesOpen()) current.changesOpen = true;
    else if (quitHint.isConnected) quitHint.remove();
    if (usesExternalDiffShortcut()) current.externalDiff = true;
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
  window.moomuxSessionCommand = (command, expected) => {
    refresh();
    const current = state();
    const actions = current.actions;
    if (expected !== token() || !Object.hasOwn(actions, command)) return false;
    if (command === "merge") return true; // Native checks the installed handler again before opening.
    const owned = dialogOwner();
    if (owned) {
      owned[command]();
      return true;
    }
    const value = actions[command];
    const id = current.id;
    busy = true;
    refresh();
    try {
      Promise.resolve(run(command, id, value)).catch(error => notice(String(error)))
        .finally(() => { busy = false; refresh(); });
    } catch (error) { busy = false; refresh(); notice(String(error)); return false; }
    if (command !== "tags" && command !== "edit") return true;
    const sheet = document.getElementById("edit-session-sheet");
    if (sheet.open) sheet.addEventListener("close", () => {
      // Watch may have replaced the originating sidebar button while editing. WebKit fires close
      // while focus is still in the closed sheet; Chromium has already moved it to the body.
      const lost = document.activeElement === document.body || sheet.contains(document.activeElement);
      if (lost && !document.querySelector("dialog[open]")) {
        const row = document.querySelector(`.row[data-session-id="${CSS.escape(id)}"]`);
        const search = document.getElementById("search");
        (row || (search.getClientRects().length ? search : document.getElementById("mac-sidebar-find") || search)).focus({ preventScroll: true });
      }
    }, { once: true });
    return true;
  };
  refresh();
  return refresh;
}
