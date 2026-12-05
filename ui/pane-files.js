import { attachmentPayload } from "./prepare-attachment.js";

let focusSequence = 0;

export function installPaneFiles(anchor, terminal, { capturePane, save, trigger, notice, setPicking }, options) {
  if (!trigger) {
    trigger = document.createElement("button");
    trigger.dataset.key = "Attach";
    trigger.setAttribute("aria-label", "Attach");
    trigger.textContent = "📎";
    anchor.append(trigger);
  }
  const feedback = notice ? null : document.createElement("output");
  if (feedback) {
    feedback.setAttribute("role", "status");
    feedback.hidden = true;
    anchor.before(feedback);
  }
  const clearFeedback = () => { if (feedback) feedback.hidden = true; };
  let picker, pendingFocus;
  function resetPicker() {
    if (picker) setPicking?.(false);
    picker?.remove();
    picker = null;
    trigger.disabled = false;
  }
  function reset() {
    pendingFocus = null;
    resetPicker();
  }
  function restoreFocus(samePane) {
    const native = window.webkit?.messageHandlers?.moomuxTerminalAccessory;
    if (!native || terminal.textarea?.inputMode === "none") {
      terminal.focus();
      return;
    }
    // The native callback re-enters WebKit with activation so UIKit can
    // restore the software keyboard as well as the DOM focus.
    const token = String(++focusSequence);
    pendingFocus = { token, samePane };
    native.postMessage({ restoreAttachmentFocus: token });
  }
  window.addEventListener("moomux-attachment-focus", ({ detail }) => {
    if (!pendingFocus || detail !== pendingFocus.token) return;
    const { samePane } = pendingFocus;
    pendingFocus = null;
    if (!samePane()) return;
    if (document.activeElement === terminal.textarea) terminal.blur();
    terminal.focus();
  }, options);
  function pick() {
    const samePane = capturePane();
    if (!samePane() || picker) return;
    pendingFocus = null;
    clearFeedback();
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.hidden = true;
    picker = input;
    trigger.disabled = true;
    anchor.after(input);
    const current = () => picker === input && samePane();
    function resume() {
      if (picker === input) setPicking?.(false);
      if (current()) restoreFocus(samePane);
    }
    input.oncancel = () => {
      resume();
      if (picker === input) resetPicker();
    };
    input.onchange = async () => {
      resume();
      const errors = [];
      try {
        for (const file of Array.from(input.files)) {
          if (!current()) return;
          try {
            const payload = await attachmentPayload(file, true);
            if (!current()) return;
            const { path } = await save(payload);
            if (!current()) return;
            // A malformed core reply must not inject Return or a paste delimiter.
            if (typeof path !== "string" || !path || /[\x00-\x1f\x7f-\x9f]/u.test(path)) {
              throw Error("No usable file path in the upload reply");
            }
            await terminal.paste(`${path} `, current);
          } catch (error) { errors.push(`${file.name}: ${error}`); }
        }
        if (current() && errors.length) {
          const message = errors.join("; ");
          if (notice) notice(message);
          else {
            feedback.textContent = message;
            feedback.hidden = false;
          }
        }
      } finally {
        if (picker === input) resetPicker();
      }
    };
    setPicking?.(true);
    input.click();
  }
  return {
    pick,
    restoreFocus,
    reset() { reset(); clearFeedback(); },
    dispose() { reset(); feedback?.remove(); },
  };
}
