import "./snippet-reorder.css";
import "./prompt-snippets.css";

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

function defaults() {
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
  return key === promptKey ? [] : defaults();
}

function button(label, action, accessibleLabel) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.onclick = action;
  if (accessibleLabel) element.setAttribute("aria-label", accessibleLabel);
  return element;
}

function editSnippets(list, focusTarget, key = "snippets") {
  const dialog = document.getElementById("snippet-editor").content.firstElementChild.cloneNode(true);
  const rows = dialog.querySelector(".snippet-rows");
  const promptList = key === promptKey;
  const mac = document.documentElement.classList.contains("mac-settings");
  const header = dialog.querySelector("header");
  const add = dialog.querySelector(".add");
  const help = dialog.querySelector("p");
  const done = dialog.querySelector(".done");
  let content, empty;
  if (promptList) {
    help.textContent = "@ adjusts a skill’s leading /, $ or @ to match the agent. Added to the end of the prompt.";
    dialog.querySelector(".restore").hidden = true;
  } else {
    help.textContent = "@ adjusts a skill’s leading /, $ or @ to match the agent. ↵ sends Return after pasting. " +
      "Turn it off for a command you want to finish yourself; a trailing space is kept.";
  }
  if (mac) {
    done.classList.add("mac-dialog-primary");
    content = document.createElement("section");
    content.className = "snippet-content";
    const group = document.createElement("div");
    group.className = "snippet-group";
    empty = document.createElement("p");
    empty.textContent = "No snippets yet.";
    group.append(empty, rows, add);
    if (promptList) {
      help.replaceChildren("@ adjusts a skill’s leading /, $ or @ to match the agent.",
        document.createElement("br"), "Added to the end of the prompt.");
    }
    content.append(header, group, help);
    const footer = document.createElement("footer");
    footer.append(dialog.querySelector(".restore"), done);
    dialog.prepend(content);
    dialog.append(footer);
    dialog.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey || event.target.closest("button") ||
          !dialog.querySelector(".confirm").hidden) return;
      event.preventDefault();
      done.click();
    });
  }
  const save = () => localStorage.setItem(key, JSON.stringify(list.filter(item => trimSpaces(item.text))));
  // Saved on every edit, like the Swift sheet, so closing the sheet by any route keeps them.
  const changed = save;
  function move(from, to, direction) {
    list.splice(to, 0, ...list.splice(from, 1));
    changed();
    render();
    if (direction) {
      const row = rows.children[to];
      const next = row.querySelector(`.${direction}:enabled`) || row.querySelector(".up:enabled, .down:enabled");
      next?.focus();
    }
  }
  // Capture on the grip, leaving text selection and scrolling elsewhere alone.
  let drag;
  let frame;
  function rowAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    // The space between two rows is also a natural place to drop.
    if (hit === rows) {
      return Array.from(rows.children).find(row => row.getBoundingClientRect().bottom >= y) || rows.lastElementChild;
    }
    const row = hit?.closest(".snippet-rows > div");
    return row?.parentElement === rows ? row : null;
  }
  function trackDrop() {
    if (!drag || !drag.source.isConnected) return;
    const scroller = content || dialog;
    const bounds = scroller.getBoundingClientRect();
    const { x, y } = drag;
    const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    if (drag.target) delete drag.target.dataset.drop;
    drag.target = rowAt(x, y);
    if (drag.target && drag.target !== drag.source) {
      drag.target.dataset.drop = drag.target.offsetTop > drag.source.offsetTop ? "after" : "before";
    }
    const scroll = y < bounds.top + 32 ? -8 : y > bounds.bottom - 32 ? 8 : 0;
    if (inside && scroll) {
      const before = scroller.scrollTop;
      scroller.scrollTop += scroll;
      if (before !== scroller.scrollTop) frame = requestAnimationFrame(trackDrop);
    }
  }
  rows.onpointerdown = event => {
    const grip = event.target.closest(".snippet-grip");
    if (!grip || drag || !event.isPrimary || event.button !== 0) return;
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, source: grip.parentElement };
  };
  rows.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    cancelAnimationFrame(frame);
    trackDrop();
  };
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    cancelAnimationFrame(frame);
    const { source } = drag;
    if (drag.target) delete drag.target.dataset.drop;
    drag = null;
    const target = event.type === "pointerup" && rowAt(event.clientX, event.clientY);
    if (source.parentElement === rows && target && source !== target) {
      const order = Array.from(rows.children);
      move(order.indexOf(source), order.indexOf(target));
    }
  }
  rows.onpointerup = rows.onlostpointercapture = rows.onpointercancel = finish;
  function render() {
    cancelAnimationFrame(frame);
    drag = null;
    if (mac) empty.hidden = list.length !== 0;
    rows.replaceChildren(...list.map((item, index) => {
      const row = document.createElement("div");
      const input = document.createElement("input");
      input.placeholder = "Text";
      input.setAttribute("aria-label", "Text");
      input.setAttribute("autocapitalize", "none");
      input.setAttribute("autocorrect", "off");
      input.spellcheck = false;
      input.value = item.text;
      const setting = button("@", () => {
        item.skill = !usesAgentPrefix(item);
        setting.setAttribute("aria-pressed", String(item.skill));
        changed();
      }, "Use agent’s skill prefix");
      setting.title = setting.getAttribute("aria-label");
      setting.setAttribute("aria-pressed", String(usesAgentPrefix(item)));
      // Only the key bar sends Return; a prompt snippet is just text.
      const returns = !promptList && button("↵", () => {
        item.submit = !item.submit;
        returns.setAttribute("aria-pressed", String(item.submit));
        changed();
      }, "Send Return");
      if (returns) {
        returns.title = "Send Return";
        returns.setAttribute("aria-pressed", String(item.submit));
      }
      input.oninput = () => {
        item.text = input.value;
        setting.setAttribute("aria-pressed", String(usesAgentPrefix(item)));
        changed();
      };
      const up = button("↑", () => move(index, index - 1, "up"), "Move up");
      up.className = "up";
      up.disabled = index === 0;
      const down = button("↓", () => move(index, index + 1, "down"), "Move down");
      down.className = "down";
      down.disabled = index === list.length - 1;
      const grip = document.createElement("span");
      grip.className = "snippet-grip";
      grip.title = "Drag to reorder";
      grip.textContent = "☰";
      grip.setAttribute("aria-hidden", "true"); // Move up/down are the accessible equivalent.
      const remove = button("−", () => { list.splice(index, 1); changed(); render(); }, "Delete snippet");
      remove.className = "snippet-delete";
      const toggles = returns ? [setting, returns] : [setting];
      if (mac) row.append(input, up, down, grip, ...toggles, remove);
      else row.append(remove, input, ...toggles, up, down, grip);
      return row;
    }));
  }
  add.onclick = () => {
    list.push(makeSnippet("", true));
    changed();
    render();
    rows.lastElementChild.querySelector("input").focus();
  };
  const confirm = dialog.querySelector(".confirm");
  const restore = dialog.querySelector(".restore");
  restore.onclick = () => { confirm.hidden = false; restore.hidden = true; };
  const endConfirm = () => { confirm.hidden = true; restore.hidden = false; };
  dialog.querySelector(".cancel").onclick = endConfirm;
  dialog.querySelector(".replace").onclick = () => { list = defaults(); changed(); render(); endConfirm(); };
  function dismiss() {
    save();
    dialog.close();
    dialog.remove();
    // WKWebView restores the software keyboard only during the dismissal gesture.
    focusTarget.focus();
  }
  done.onclick = dismiss;
  dialog.oncancel = event => { event.preventDefault(); dismiss(); };
  // Match the Swift sheet's swipe-to-save without taking over scrolling or
  // text selection in the editable rows.
  let swipe;
  header.onpointerdown = event => {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button")) return;
    header.setPointerCapture(event.pointerId);
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  header.onpointerup = event => {
    if (swipe?.id !== event.pointerId) return;
    const dy = event.clientY - swipe.y;
    const dx = Math.abs(event.clientX - swipe.x);
    swipe = null;
    if (dy >= 56 && dy > dx) dismiss();
  };
  header.onlostpointercapture = event => { if (swipe?.id === event.pointerId) swipe = null; };
  render();
  document.body.append(dialog);
  if (mac) dialog.tabIndex = -1;
  dialog.showModal();
  if (mac) {
    const first = rows.querySelector("input");
    (first || dialog).focus();
    first?.select();
  }
  return () => { if (dialog.isConnected) { save(); dialog.remove(); } };
}

export function installPromptSnippets(form, getAgent) {
  const prompt = form.elements.namedItem("Prompt");
  const trigger = form.querySelector("#prompt-snippets");
  const menu = form.querySelector("#prompt-snippet-menu");
  trigger.hidden = false;
  menu.addEventListener("beforetoggle", event => {
    if (event.newState !== "open") return;
    const list = saved(promptKey);
    const choices = list.map(item => {
      const text = snippetText(item, getAgent());
      const choice = button(text.trim(), () => {
        menu.hidePopover();
        if (prompt.readOnly) return;
        const space = prompt.value && !/\p{White_Space}$/u.test(prompt.value) ? " " : "";
        prompt.value += space + text + " ";
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
      });
      choice.disabled = prompt.readOnly;
      return choice;
    });
    menu.replaceChildren(...choices, button("Edit Snippets…", () => {
      menu.hidePopover();
      editSnippets(list, trigger, promptKey);
    }));
  });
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

export function installSnippets(bar, terminal, getAgent, options) {
  const trigger = button("ϟ", null, "Snippets");
  trigger.dataset.key = "Snippets";
  trigger.setAttribute("aria-expanded", "false");
  bar.append(trigger);
  const menu = document.createElement("div");
  menu.className = "snippet-menu";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Snippets");
  menu.hidden = true;
  document.getElementById("terminal").append(menu);
  let closeEditor;
  function hide() {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  menu.addEventListener("mousedown", event => event.preventDefault(), options);
  document.addEventListener("pointerdown", event => {
    if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) hide();
  }, options);
  document.addEventListener("keydown", event => {
    if (!menu.hidden && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide();
      terminal.focus();
    }
  }, { ...options, capture: true });
  return {
    toggle() {
      if (!menu.hidden) { hide(); terminal.focus(); return; }
      const { choices, edit } = terminalSnippets();
      const agent = getAgent();
      menu.replaceChildren(...choices.map(choice => button(choice.title(agent), () => {
        hide();
        insertSnippet(terminal, choice, agent);
      })), button("Edit Snippets…", () => { hide(); closeEditor = edit(terminal); }));
      menu.hidden = false;
      menu.style.setProperty("--snippet-anchor", `${trigger.getBoundingClientRect().left - menu.parentElement.getBoundingClientRect().left}px`);
      menu.scrollTop = 0;
      trigger.setAttribute("aria-expanded", "true");
    },
    hide,
    dispose() { closeEditor?.(); menu.remove(); },
  };
}
