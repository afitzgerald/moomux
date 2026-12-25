<script setup>
import { computed, inject, onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { highlightFile } from "@afitzgerald/hunkwork-web";
import { mountMarkdownDiagrams } from "../markdown.js";
import { chatImageLinks as vImageLinks } from "../chat-images.js";
import { copyText } from "../clipboard.js";

// Assistant Markdown, as the safe markup renderSafeMarkdown serializes (markdown.js builds only
// allowlisted nodes). The markup is set whole; after it is in, each code block gets a Copy button and
// each mermaid fence its diagram. The buttons answer one click listener on the message.
const props = defineProps({ html: String, chat: Object, diagrams: Boolean, enrich: Boolean, cut: Boolean, onTerminal: Function });
const el = useTemplateRef("el");
const addToDraft = inject("chatDraft");
const markup = computed(() => {
  if (!props.cut) return props.html;
  const hint = props.onTerminal
    ? 'Shortened. Open in terminal for all of it. <button type="button" class="chat-open-terminal">Open in terminal</button>'
    : "Message shortened.";
  return `${props.html}<p class="chat-cut">${hint}</p>`;
});

// Hunkwork picks the language from a file name, so a fence's name becomes an extension.
const extensions = { typescript: "ts", javascript: "js", python: "py", ruby: "rb", rust: "rs", golang: "go", kotlin: "kt",
  csharp: "cs", "c#": "cs", "c++": "cpp", shell: "sh", console: "sh", "objective-c": "m" };
// A Copy button on each code block, with the fence's language and its colors. It copies the fence's text as written,
// without the newline before the closing fence.
function copyButtons() {
  for (const pre of el.value.querySelectorAll("pre:not([data-mermaid-fence])")) {
    const box = document.createElement("div");
    box.className = "chat-code";
    const { lang } = pre.dataset;
    if (lang) {
      box.dataset.lang = lang;
      const code = pre.firstElementChild, text = code.textContent;
      // highlightFile escapes the text. A very long block stays plain.
      if (text.length < 50000) code.innerHTML = highlightFile(text, lang === "dockerfile" ? lang : `code.${extensions[lang] || lang}`);
    }
    const b = document.createElement("button");
    b.className = "chat-copy";
    b.type = "button";
    b.textContent = "Copy";
    pre.replaceWith(box);
    box.append(pre, b);
  }
}
// Enrich replies: bullets that each start with a bold
// label read as a definition list, a pull request's bare URL as a card, and a
// slash command in code as a button that puts it in the draft.
function enrichReply() {
  const node = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  for (const ul of el.value.querySelectorAll("ul")) {
    const items = [...ul.children];
    const labels = items.map(li => {
      const b = (li.firstElementChild?.tagName === "P" ? li.firstElementChild : li).firstChild;
      return b?.nodeName === "STRONG" && (/:$/.test(b.textContent) || /^:/.test(b.nextSibling?.textContent || "")) ? b : null;
    });
    if (!labels.every(Boolean)) continue;
    const dl = node("dl", "chat-defs");
    items.forEach((li, i) => {
      const b = labels[i], rest = b.nextSibling;
      b.remove();
      if (rest?.nodeType === Node.TEXT_NODE) rest.textContent = rest.textContent.replace(/^:?\s*/, "");
      const dd = node("dd");
      const only = li.children.length === 1 && li.firstElementChild.tagName === "P" ? li.firstElementChild : li;
      dd.append(...only.childNodes);
      dl.append(node("dt", "", b.textContent.replace(/:$/, "")), dd);
    });
    ul.replaceWith(dl);
  }
  // Bullets that start with a state ("[x]", "[ ]", "✓", "●", "○", "✗") get an icon for it. They report; they don't toggle.
  for (const li of el.value.querySelectorAll("li")) {
    const first = (li.firstChild?.nodeName === "P" ? li.firstChild : li).firstChild;
    const mark = first?.nodeType === Node.TEXT_NODE && /^(\[[ x]\]|[✓✔✅☑●○☐✗✘❌])\uFE0F?\s+/i.exec(first.data);
    if (!mark) continue;
    first.data = first.data.slice(mark[0].length);
    const [state, label] = /[✗✘❌]/.test(mark[1]) ? ["failed", "Failed"] : mark[1] === "●" ? ["now", "In progress"]
      : /[○☐ ]/.test(mark[1]) ? ["todo", "To do"] : ["done", "Done"];
    const box = node("span", `chat-check ${state}`);
    box.role = "img";
    box.ariaLabel = label;
    li.classList.add("chat-task");
    li.prepend(box);
  }
  // A table wider than the chat scrolls on its own.
  for (const table of el.value.querySelectorAll("table")) {
    const box = node("div", "chat-table");
    table.replaceWith(box);
    box.append(table);
    if (box.scrollWidth > box.clientWidth) box.tabIndex = 0;
  }
  for (const a of el.value.querySelectorAll("a[href]")) {
    const pr = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)\/?$/.exec(a.getAttribute("href"));
    if (!pr || a.textContent !== a.getAttribute("href")) continue;
    a.className = "chat-pr";
    a.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.7"/><circle cx="4" cy="12.5" r="1.7"/><circle cx="12" cy="12.5" r="1.7"/><path d="M4 5.2v5.6M12 10.8V7a2 2 0 0 0-2-2H8.5M10 3.3L8.3 5 10 6.7"/></svg>`;
    a.append(node("span", "chat-pr-name", `${pr[1]} #${pr[2]}`), node("span", "chat-pr-open", "View on GitHub"));
  }
  if (!props.chat.source.terminalInput) return;
  for (const code of el.value.querySelectorAll(":not(pre) > code")) {
    if (!/^\/[a-z][\w:-]*$/.test(code.textContent) || /^\/(tmp|etc|usr|var|opt|bin|sbin|dev|home|root|private|proc|sys|lib|mnt|srv)$/.test(code.textContent)) continue;
    const b = node("button", "chat-command");
    b.type = "button";
    b.title = `Add ${code.textContent} to draft`;
    code.replaceWith(b);
    b.append(code);
  }
}
const resets = new WeakMap();
async function copy(b) {
  try { await copyText(b.previousElementSibling.textContent.replace(/\n$/, "")); b.textContent = "Copied"; }
  catch { b.textContent = "Couldn’t copy"; }
  clearTimeout(resets.get(b));
  resets.set(b, setTimeout(() => { b.textContent = "Copy"; }, 1500));
}
function click(event) {
  const copying = event.target.closest(".chat-copy");
  const command = event.target.closest(".chat-command");
  if (copying) copy(copying);
  else if (command) addToDraft.value?.(command.textContent);
  else if (event.target.closest(".chat-open-terminal")) props.onTerminal?.();
}

let dispose = () => {};
onMounted(() => {
  copyButtons();
  if (props.enrich) enrichReply();
  if (props.diagrams) dispose = mountMarkdownDiagrams(el.value);
});
onBeforeUnmount(() => dispose());
</script>

<template><div ref="el" class="chat-msg assistant" @click="click" v-image-links="chat" v-html="markup"></div></template>
