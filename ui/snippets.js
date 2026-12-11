import { nextTick } from "vue";
import "./snippet-reorder.css";
import "./prompt-snippets.css";
import { confirmInDialog } from "./pilot-confirmation.js";
import { mountPhoneRowMenu } from "glass-controls";
import { mountSnippetEditor } from "./screens/snippet-editor-entry.js";

const skills = new Set(["/kill", "/tag", "/reseed", "/spawn"]);
// Foundation's .whitespaces includes U+200B as well as space separators and tab.
const trimSpaces = text => text.replace(/^[\p{Zs}\t\u200b]+|[\p{Zs}\t\u200b]+$/gu, "");
const promptKey = "promptSnippets";
const usesAgentPrefix = item => item.skill ?? skills.has(item.text.split(/\p{White_Space}/u, 1)[0]);

// Mirrors Snippet.text(for:inTerminal:) in the Swift app.
function snippetText(item, agent, inTerminal = false) {
  if (!usesAgentPrefix(item) || !/^[/@$][^\p{White_Space}]/u.test(item.text)) return item.text;
  const prefix = {claude: "/", antigravity: "/", codex: "$", opencode: "@"};
  if (!Object.hasOwn(prefix, agent)) return item.text;
  const invocation = prefix[agent] + item.text.slice(1);
  // On Codex a space closes the skill popup so one Return submits.
  return inTerminal && agent === "codex" && !/\p{White_Space}/u.test(invocation) ? `${invocation} ` : invocation;
}

function makeSnippet(text, submit) {
  // randomUUID isn't always available on the app's URL scheme.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { id, text, submit };
}

function defaults(key) {
  if (key === promptKey) return [];
  return ["/clear", "/compact", "/model", "/kill", "/tag", "/reseed", "/spawn ", "y", "continue"]
    .map(text => makeSnippet(text, text !== "/kill" && text !== "/spawn "));
}

export const validSnippets = list => Array.isArray(list) && list.every(item => item &&
  typeof item.id === "string" && typeof item.text === "string" && typeof item.submit === "boolean" &&
  (item.skill == null || typeof item.skill === "boolean"));

function saved(key = "snippets") {
  const raw = localStorage.getItem(key);
  if (raw !== null) {
    try {
      const list = JSON.parse(raw);
      if (validSnippets(list)) return list;
    } catch { /* Preserve the unreadable value before falling back. */ }
    localStorage.setItem(`${key}.unreadable`, raw);
  }
  return defaults(key);
}

function editSnippets(list, focusTarget, key = "snippets") {
  return mountSnippetEditor({
    items: list,
    focusTarget,
    prompt: key === promptKey,
    desktop: document.documentElement.classList.contains("mac-settings"),
    createItem: () => makeSnippet("", true),
    usesAgentPrefix,
    save: items => localStorage.setItem(key, JSON.stringify(items.filter(item => trimSpaces(item.text)))),
    defaults: () => defaults(key),
    confirm: confirmInDialog,
  });
}

export function installPromptSnippets(form, getAgent) {
  const prompt = form.elements.namedItem("Prompt");
  const trigger = form.querySelector("#prompt-snippets");
  const menu = form.querySelector("#prompt-snippet-menu");
  trigger.hidden = false;
  let unmount;
  function close() { menu.hidePopover(); }
  function dismiss() {
    close();
    trigger.focus({ preventScroll: true });
  }
  menu.addEventListener("beforetoggle", event => {
    if (event.newState === "open" || !unmount) return;
    unmount();
    unmount = undefined;
  });
  menu.addEventListener("toggle", event => {
    if (event.newState !== "open" || !menu.matches(":popover-open")) return;
    const list = saved(promptKey);
    const choices = list.map(item => {
      const text = snippetText(item, getAgent());
      return {
        label: text.trim(), disabled: prompt.readOnly || prompt.disabled,
        onSelect() {
          dismiss();
          if (prompt.readOnly || prompt.disabled) return;
          const space = prompt.value && !/\p{White_Space}$/u.test(prompt.value) ? " " : "";
          prompt.value += space + text + " ";
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
        },
      };
    });
    const edit = { label: "Edit Snippets…", onSelect() { dismiss(); editSnippets(list, trigger, promptKey); } };
    if (choices.length) choices.push({ type: "separator" });
    // Keep the popover in the native create dialog's top layer. A body portal
    // would be inert, behind the dialog, and clipped if placed in its scroller.
    unmount = mountPhoneRowMenu(menu, {
      label: "Prompt snippets", items: [...choices, edit],
      onReady() {}, onClose: dismiss,
    });
  });
  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || !menu.matches(":popover-open") ||
        (event.key !== "Tab" && event.key !== "Escape")) return;
    // Keep Escape from closing the native create dialog. Tab leaves the
    // popover and continues the dialog's focus order from its invoker.
    if (event.key === "Escape") event.preventDefault();
    event.stopPropagation();
    dismiss();
  }, true);
}

export function terminalSnippets() {
  const list = saved();
  return {
    choices: list.map(item => ({
      // The title follows the agent, and "…" marks a trailing space (an argument is expected).
      title: agent => trimSpaces(snippetText(item, agent)) + (item.text.endsWith(" ") ? "…" : ""),
      textForAgent: agent => snippetText(item, agent, true),
      submit: item.submit,
      takesArgument: item.text.endsWith(" "),
    })),
    edit: focusTarget => editSnippets(list, focusTarget),
  };
}

// Shared by the key bar menu and the desktop row menu.
export function insertSnippet(terminal, { textForAgent, submit }, agent) {
  terminal.paste(textForAgent(agent));
  if (submit) terminal.input("\r", true);
  terminal.focus();
}

// The trigger and the menu are TerminalKeys.vue's; `ui.menu` is what the menu shows and `keys` its mounted elements.
export function installSnippets(keys, terminal, getAgent, options, ui) {
  // The terminal accessory keeps its input focused while showing choices.
  const trigger = keys.bar.querySelector('[data-key="Snippets"]');
  let closeEditor;
  function hide() { ui.menu.open = false; }
  document.addEventListener("pointerdown", event => {
    if (ui.menu.open && !keys.menu.contains(event.target) && !trigger.contains(event.target)) hide();
  }, options);
  window.addEventListener("blur", hide, options);
  document.addEventListener("keydown", event => {
    if (ui.menu.open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide();
      terminal.focus();
    }
  }, { ...options, capture: true });
  return {
    async toggle() {
      if (ui.menu.open) { hide(); terminal.focus(); return; }
      const { choices, edit } = terminalSnippets();
      const agent = getAgent();
      ui.menu.items = [...choices.map(choice => ({ label: choice.title(agent), run() {
        hide();
        insertSnippet(terminal, choice, agent);
      } })), { label: "Edit Snippets…", run() { hide(); closeEditor = edit(terminal); } }];
      ui.menu.anchor = `${trigger.getBoundingClientRect().left - keys.menu.parentElement.getBoundingClientRect().left}px`;
      ui.menu.open = true;
      await nextTick();
      keys.menu.scrollTop = 0;
    },
    hide,
    dispose() { closeEditor?.(); },
  };
}
