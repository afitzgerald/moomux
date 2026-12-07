import { installPaneFiles } from "./pane-files.js";
import { nativePhoneTheme } from "./phone-terminal-theme.js";
import { terminalSnippets } from "./snippets.js";
import { installPhoneTerminalSizeMenu, setPhoneTerminalSize } from "./phone-terminal-size.js";

const encoder = new TextEncoder();
const pasteStart = Array.from(encoder.encode("\x1b[200~"));
const pasteEnd = Array.from(encoder.encode("\x1b[201~"));
const sameBytes = (keys, expected) => keys.length === expected.length &&
  keys.every((byte, index) => byte === expected[index]);

export function openPhoneGhostty(handler, { instance, surface, visible, send, begin, fontSize, activateLink, fileOptions, colors, getAgent, dismissNotice }) {
  surface.classList.add("phone-ghostty-surface");
  let attached = false, hidden = false, picking = false, lastLayout;
  let pasteSequence = 0, pendingPaste, late, lateTimer;
  let snippets, closeEditor, titlesSent, disposeSize;
  const ready = () => attached && !hidden && !picking && visible();
  const events = new AbortController();
  const files = installPaneFiles(surface, { focus, paste }, {
    ...fileOptions,
    // The native terminal is a sibling above WebKit. Keep WebKit's file menu
    // and picker interactive without treating their presentation as navigation.
    setPicking(value) { picking = value; place(); },
  }, { signal: events.signal });
  function place(op = "layout") {
    syncTitles();
    const { x, y, width, height } = surface.getBoundingClientRect();
    const layout = { x, y, width, height, hidden: hidden || picking || !visible() || !width || !height };
    if (op === "layout") {
      const signature = JSON.stringify(layout);
      if (signature === lastLayout) return;
      lastLayout = signature;
    }
    handler.postMessage({ op, instance, fontSize, ...layout });
  }
  function finishPaste(keys, error) {
    const paste = pendingPaste;
    pendingPaste = null;
    clearTimeout(paste.timeout);
    if (error) paste.reject(Error(error));
    else if (keys && ready() && paste.current()) {
      // Send Return only after the verified paste, with the same pane guard.
      if (paste.submit) keys = [...keys, 13];
      send("keys", { data: keys }, paste.current).then(paste.resolve);
    } else paste.resolve();
  }
  function paste(text, current, submit = false) {
    if (!ready() || !current()) return;
    if (pendingPaste) throw Error("The terminal is still handling a paste");
    return new Promise((resolve, reject) => {
      const id = ++pasteSequence;
      const timeout = setTimeout(() => {
        if (pendingPaste?.id !== id) return;
        // Free the pane for later pastes. Late bytes from this one are still
        // swallowed (briefly), never sent as raw keys without the guard.
        late = { bytes: pendingPaste.bytes, alt: pendingPaste.alt };
        clearTimeout(lateTimer);
        lateTimer = setTimeout(() => { late = null; }, 5000);
        finishPaste(null, "The terminal did not complete the paste");
      }, 5000);
      late = null;
      const bytes = Array.from(encoder.encode(text));
      // Without bracketed paste Ghostty turns each newline into a carriage return.
      const alt = bytes.map(byte => byte === 10 ? 13 : byte);
      pendingPaste = { id, current, submit, bytes, alt, timeout, resolve, reject };
      handler.postMessage({ op: "paste", instance, id, text });
    });
  }
  function sendKeys(keys) {
    const paste = pendingPaste;
    if (late && !paste) {
      const text = sameBytes(keys, late.bytes) || sameBytes(keys, late.alt);
      if (sameBytes(keys, pasteStart)) { late.open = true; return; }
      if (text) { if (!late.open) late = null; return; }
      if (late.open && sameBytes(keys, pasteEnd)) { late = null; return; }
      late = null;
    }
    // Ghostty emits the opener, text, and closer as separate writes. Forward
    // the whole paste with its original pane guard, even across a reconnect.
    if (paste?.body && sameBytes(keys, pasteEnd)) {
      finishPaste([...pasteStart, ...paste.body, ...pasteEnd]);
      return;
    }
    if (paste && !paste.body && (sameBytes(keys, paste.bytes) || sameBytes(keys, paste.alt))) {
      if (paste.open) paste.body = keys;
      else finishPaste(keys);
      return;
    }
    if (paste?.open && !paste.body) {
      if (ready()) send("keys", { data: pasteStart });
      paste.open = false;
    }
    if (paste && !paste.body && sameBytes(keys, pasteStart)) paste.open = true;
    else if (ready()) send("keys", { data: keys });
  }
  function syncSnippets() {
    snippets = terminalSnippets();
    titlesSent = null;
    syncTitles();
  }
  // Titles follow the agent (/kill reads @kill on OpenCode), which can change
  // while the pane is open, so re-check on every layout pass.
  function syncTitles() {
    if (!snippets) return;
    const agent = getAgent();
    const titles = snippets.choices.map(({ title }) => title(agent));
    const signature = JSON.stringify(titles);
    if (signature === titlesSent) return;
    titlesSent = signature;
    handler.postMessage({ op: "snippets", instance, titles });
  }
  function editSnippets() {
    closeEditor = snippets.edit({ focus() {
      closeEditor = null;
      syncSnippets();
      focus();
    } });
    place();
  }
  async function runSnippet(index) {
    const choice = snippets.choices[index];
    if (!choice) return;
    const current = fileOptions.capturePane();
    try {
      await paste(choice.textForAgent(getAgent()), current, choice.submit);
      // A snippet that takes an argument waits for it to be typed.
      if (choice.takesArgument && ready() && current()) handler.postMessage({ op: "showKeyboard", instance });
    } catch (error) {
      if (current()) fileOptions.notice(error.message);
    }
  }
  function input({ detail }) {
    if (detail.instance !== instance) return;
    const { cols, rows, keys, terminalLink, pasteFailed, accessory, snippet, fontSize: pinched } = detail.data;
    if (typeof detail.data.noticeDismissed === "number") {
      dismissNotice(pane, detail.data.noticeDismissed);
      return;
    }
    if (cols > 0 && rows > 0) {
      if (attached) send("resize", { cols, rows });
      else { attached = true; begin(cols, rows); }
    } else if (keys) sendKeys(keys);
    else if (terminalLink && ready()) activateLink(terminalLink);
    else if (pinched > 0) setPhoneTerminalSize(pinched);
    else if (pendingPaste && pasteFailed === pendingPaste.id) finishPaste(null, "The terminal could not paste the text");
    else if (ready()) {
      if (accessory === "attach") pane.pickFiles();
      else if (accessory === "editSnippets") editSnippets();
      else if (Number.isInteger(snippet)) runSnippet(snippet);
    }
  }
  const observer = new ResizeObserver(() => place());
  const dialogs = new MutationObserver(() => place());
  function focus() {
    if (!hidden && !picking && visible()) {
      place();
      handler.postMessage({ op: "focus", instance });
    }
  }
  const pane = {
    instance,
    element: surface,
    renderer: "native",
    open({ keyboard = false } = {}) {
      window.addEventListener("phone-ghostty-input", input, { signal: events.signal });
      window.visualViewport.addEventListener("resize", () => place(), { signal: events.signal });
      dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
      observer.observe(surface);
      place("open");
      if (keyboard) handler.postMessage({ op: "showKeyboard", instance });
      syncSnippets();
      // Text Size menu and pinch: the native surface steps live (op "fontSize").
      disposeSize = installPhoneTerminalSizeMenu(size => handler.postMessage({ op: "fontSize", instance, fontSize: size }));
      colors.attach(pane, options => handler.postMessage({ op: "theme", instance, config: nativePhoneTheme(options) }));
    },
    pickFiles() { if (ready()) files.pick(); },
    showNotice(message, noticeID = 0, output) {
      handler.postMessage({ op: "notice", instance, message, noticeID,
        ...(output && { rect: output.getBoundingClientRect().toJSON(), fontSize: parseFloat(getComputedStyle(output).fontSize) }) });
    },
    restoreBrowserFocus: focus,
    restoreChangesFocus() {
      if (ready()) focus();
    },
    hide(value) { hidden = value; if (value) files.reset(); place(); },
    dispose() {
      colors.detach(pane);
      clearTimeout(lateTimer);
      disposeSize?.();
      closeEditor?.();
      files.dispose();
      if (pendingPaste) finishPaste();
      events.abort();
      observer.disconnect();
      dialogs.disconnect();
      handler.postMessage({ op: "close", instance });
      surface.remove();
    },
  };
  return pane;
}
