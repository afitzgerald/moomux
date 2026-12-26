<script setup>
import { computed, inject, onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from "vue";
import { highlightFile } from "@afitzgerald/hunkwork-web";
import { mountMarkdownDiagrams } from "../markdown.js";
import { chatImageLinks as vImageLinks } from "../chat-images.js";
import { markEdges } from "../chat-edges.js";
import { wrapCode } from "../chat-wrap.js";
import { stateWords, takeState } from "../chat-plan.js";
import { copyText } from "../clipboard.js";

// Assistant Markdown, as the safe markup renderSafeMarkdown serializes (markdown.js builds only
// allowlisted nodes). The markup is set whole; after it is in, each code block gets its buttons and
// each mermaid fence its diagram. The buttons answer one click listener on the message.
// `enrich` marks a reply; a plan or a subagent's report stays plainer. `draft` is a reply that is still being written: its
// markup grows, until the finished message takes its place in this same component. `wash` eases in what it starts with.
const props = defineProps({ html: String, chat: Object, diagrams: Boolean, enrich: Boolean, cut: Boolean, draft: Boolean, wash: Boolean, onTerminal: Function });
const el = useTemplateRef("el");
const addToDraft = inject("chatDraft");
const hold = inject("chatHold", null);
const opened = inject("chatOpened", null);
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
const button = (className, text) => Object.assign(document.createElement("button"), { type: "button", className, textContent: text });
// A Copy button on each code block, with the fence's language and its colors. It copies the fence's text as written,
// without the newline before the closing fence. A reply's code also gets a wrap button, and folds when it is long.
function codeBlocks(root, before = 0) {
  for (const [i, pre] of root.querySelectorAll("pre:not([data-mermaid-fence])").entries()) {
    const box = document.createElement("div");
    box.className = "chat-code";
    const { lang } = pre.dataset;
    const code = pre.firstElementChild, text = code.textContent;
    if (lang) {
      box.dataset.lang = lang;
      // highlightFile escapes the text. A very long block stays plain.
      if (text.length < 50000) code.innerHTML = highlightFile(text, lang === "dockerfile" ? lang : `code.${extensions[lang] || lang}`);
    }
    pre.replaceWith(box);
    if (!props.enrich) {
      box.append(pre, button("chat-copy", "Copy"));
      continue;
    }
    const wrap = button("chat-wrap", "Wrap lines"), copy = button("chat-copy", "Copy");
    wrap.title = "Wrap lines";
    copy.title = "Copy";
    box.append(wrap, copy, pre);
    const lines = text.replace(/\n$/, "").split("\n").length;
    if (lines > 24) {
      const fold = document.createElement("div");
      fold.className = "chat-fold";
      pre.replaceWith(fold);
      fold.append(pre);
      const more = button("chat-more", `Show all ${lines.toLocaleString()} lines`);
      more.dataset.all = more.textContent;
      more.dataset.key = `${name()}#${before + i}`;
      box.append(more);
      showFold(more);
    }
    watchWide(pre);
  }
}
// Code and tables that are wider than the chat scroll on their own, by keyboard too. What the keyboard stops at
// says what it is.
function markWide({ target: box }) {
  markEdges(box);
  if (box.scrollWidth - box.clientWidth <= 1) return ["tabindex", "role", "aria-label"].forEach(name => box.removeAttribute(name));
  const { lang } = box.dataset;
  box.tabIndex = props.draft ? -1 : 0;
  box.role = "group";
  box.ariaLabel = box.localName !== "pre" ? "Table" : lang ? `Code, ${lang}` : "Code";
}
const sizes = new ResizeObserver(entries => entries.forEach(markWide));
function watchWide(box) {
  box.addEventListener("scroll", markWide, { passive: true });
  sizes.observe(box);
}
// A number, with a sign, a currency, thousands separators, decimals, and a percent sign or a short unit.
const number = /^[-+\u2212]?\p{Sc}?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?<=\d)\s?(?:%|\p{L}{1,4})?$/u;
// A column of numbers lines up on the right, unless its Markdown says otherwise. A dash or an empty cell is no
// value. A column of short cells stays on one line, so the room goes to the columns with text to wrap.
function tableColumns(table) {
  const rows = [...table.rows];
  for (let i = 0; i < rows[0].cells.length; i++) {
    const cells = rows.map(row => row.cells[i]), texts = cells.map(cell => cell.textContent.trim());
    const values = texts.slice(1).filter(text => !/^[-\u2013\u2014]?$/.test(text));
    const short = texts.every(text => text.length <= 20);
    const numbers = values.length && values.every(text => number.test(text));
    for (const cell of cells) {
      if (short) cell.classList.add("chat-short");
      if (!numbers) continue;
      cell.classList.add("chat-number");
      cell.dataset.align ||= "right";
    }
  }
}
const node = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
};
// Enrich replies: bullets that each start with a bold
// label read as a definition list, a pull request's bare URL as a card, and a
// slash command in code as a button that puts it in the draft.
function enrichReply(root) {
  for (const ul of root.querySelectorAll("ul")) {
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
  // Bullets that start with a state get an icon for it. They report; they don't toggle.
  for (const li of root.querySelectorAll("li")) {
    const state = takeState(li);
    if (!state) continue;
    const box = node("span", `chat-check ${state}`);
    box.role = "img";
    box.ariaLabel = stateWords[state];
    li.classList.add("chat-task");
    li.prepend(box);
  }
  for (const table of root.querySelectorAll("table")) {
    const box = node("div", "chat-table");
    table.replaceWith(box);
    box.append(table);
    tableColumns(table);
    watchWide(box);
  }
  if (!props.chat.source.terminalInput) return;
  for (const code of root.querySelectorAll(":not(pre) > code")) {
    if (!/^\/[a-z][\w:-]*$/.test(code.textContent) || /^\/(tmp|etc|usr|var|opt|bin|sbin|dev|home|root|private|proc|sys|lib|mnt|srv)$/.test(code.textContent)) continue;
    const b = node("button", "chat-command");
    b.type = "button";
    b.title = `Add ${code.textContent} to draft`;
    code.replaceWith(b);
    b.append(code);
  }
}
function pullRequests() {
  for (const a of el.value.querySelectorAll("a[href]")) {
    const pr = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)\/?$/.exec(a.getAttribute("href"));
    if (!pr || a.textContent !== a.getAttribute("href")) continue;
    a.className = "chat-pr";
    a.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.7"/><circle cx="4" cy="12.5" r="1.7"/><circle cx="12" cy="12.5" r="1.7"/><path d="M4 5.2v5.6M12 10.8V7a2 2 0 0 0-2-2H8.5M10 3.3L8.3 5 10 6.7"/></svg>`;
    a.append(node("span", "chat-pr-name", `${pr[1]} #${pr[2]}`), node("span", "chat-pr-open", "View on GitHub"));
  }
}
const resets = new WeakMap();
async function copy(b) {
  // In a reply the name shows as an icon: a tick once it is copied, but words when it failed.
  const name = (text, state) => { b.textContent = text; b.dataset.copy = state; };
  try { await copyText(b.closest(".chat-code").querySelector("pre").textContent.replace(/\n$/, "")); name("Copied", "done"); }
  catch { name("Couldn’t copy", "failed"); }
  clearTimeout(resets.get(b));
  resets.set(b, setTimeout(() => name("Copy", ""), 1400));
}
// A reset builds the block again, so whether it is open is kept outside it.
function showFold(b) {
  const open = opened.has(b.dataset.key);
  b.previousElementSibling.classList.toggle("chat-fold", !open);
  b.ariaExpanded = String(open);
  b.textContent = open ? "Show less" : b.dataset.all;
}
function toggleFold(b) {
  const { key } = b.dataset, open = !opened.has(key);
  hold(open ? b.parentElement : b, () => {
    if (open) opened.add(key);
    else opened.delete(key);
    showFold(b);
  });
}
watch(wrapCode, showWrap);
function showWrap() {
  for (const b of el.value.querySelectorAll(".chat-wrap")) b.ariaPressed = String(wrapCode.value);
}
function click(event) {
  const copying = event.target.closest(".chat-copy");
  const wrapping = event.target.closest(".chat-wrap");
  const folding = event.target.closest(".chat-more");
  const command = event.target.closest(".chat-command");
  if (copying) copy(copying);
  else if (wrapping) hold(wrapping, () => { wrapCode.value = !wrapCode.value; });
  else if (folding) toggleFold(folding);
  else if (command) addToDraft.value?.(command.textContent);
  else if (event.target.closest(".chat-open-terminal")) props.onTerminal?.();
}

// The markup goes in whole, once. A reply being written gets the rest block by block: what did not change stays as it is,
// with its selection, its place and its motion, and only a new block eases in. The finished message does the same, so
// nothing moves when it comes.
const first = markup.value;
const id = useId();
// What names this message's code. A draft has no ID of its own yet.
const name = () => el.value.dataset.chatId ?? id;
const parsed = html => [...Object.assign(document.createElement("template"), { innerHTML: html }).content.children];
let blocks;
function grow() {
  if (!blocks) return;
  const next = parsed(markup.value), html = next.map(block => block.outerHTML);
  let same = 0;
  while (same < html.length && blocks[same]?.html === html[same]) same++;
  const old = blocks.splice(same), made = document.createElement("div");
  made.append(...next.slice(same));
  codeBlocks(made, [...el.value.querySelectorAll(".chat-code")].filter(box => blocks.some(block => block.el.contains(box))).length);
  if (props.enrich) enrichReply(made);
  for (const [i, block] of [...made.children].entries()) blocks.push({ html: html[same + i], el: place(block, html[same + i], old[i]) });
  for (const block of old.slice(html.length - same)) block.el.remove();
  showWrap();
}
// A block that got longer stays the same one, with other contents.
function place(block, html, was) {
  if (!was) {
    block.dataset.new = "";
    el.value.append(block);
    return block;
  }
  const tag = html => html.slice(0, html.indexOf(">"));
  if (tag(was.html) !== tag(html) || was.el.localName !== block.localName) {
    was.el.replaceWith(block);
    return block;
  }
  const left = was.el.querySelector("pre")?.scrollLeft;
  was.el.replaceChildren(...block.childNodes);
  if (left) was.el.querySelector("pre").scrollLeft = left;
  // More rows can be wider, and that is no change in the size of the box around them.
  if (was.el.matches(".chat-table")) markWide({ target: was.el });
  return was.el;
}
// A draft is hidden from screen readers, which hear the message once it is whole. So the keyboard passes it by too. A caret
// after its last words says that more is coming.
const caret = Object.assign(document.createElement("span"), { className: "chat-caret" });
function drafting() {
  caret.remove();
  for (const target of el.value.querySelectorAll("a[href], button")) target.tabIndex = -1;
  if (props.cut) return;
  let last = el.value;
  while (last.lastElementChild?.matches("p, ul, ol, li, blockquote, h1, h2, h3, h4, h5, h6, div, dl, dd, table, tbody, thead, tr, th, td, pre, pre > code, .chat-more")) last = last.lastElementChild;
  // Under a long block that is open there is "Show less", which is not where the words end.
  if (last.ariaExpanded === "true") last = last.previousElementSibling.querySelector("code");
  if (last === el.value) return;
  last.append(caret);
  // Code ends with a new line, and the caret belongs before it.
  if (last.localName !== "code") return;
  const end = document.createTreeWalker(last, NodeFilter.SHOW_TEXT).lastChild();
  if (end?.data.endsWith("\n")) end.splitText(end.length - 1).before(caret);
}
// What only a whole message has.
let dispose = () => {};
function finish() {
  if (props.enrich) pullRequests();
  if (props.diagrams) dispose = mountMarkdownDiagrams(el.value);
}
watch(() => [markup.value, props.draft], (_, [, wasDraft]) => {
  const finished = wasDraft && !props.draft;
  // What the reader opened stays open under the message's own ID.
  if (finished) for (const b of el.value.querySelectorAll(".chat-more")) {
    const key = b.dataset.key.replace(id, name());
    if (opened.delete(b.dataset.key)) opened.add(key);
    b.dataset.key = key;
  }
  grow();
  if (props.draft) return drafting();
  if (!finished) return;
  caret.remove();
  for (const target of el.value.querySelectorAll("[tabindex]")) target.removeAttribute("tabindex");
  for (const target of el.value.querySelectorAll(".chat-code pre, .chat-table")) markWide({ target });
  finish();
}, { flush: "post" });
onMounted(() => {
  codeBlocks(el.value);
  if (props.enrich) enrichReply(el.value);
  showWrap();
  if (!props.draft) return finish();
  blocks = parsed(first).map((block, i) => ({ html: block.outerHTML, el: el.value.children[i] }));
  if (props.wash) for (const block of blocks) block.el.dataset.new = "";
  drafting();
});
onBeforeUnmount(() => { sizes.disconnect(); dispose(); });
</script>

<template><div ref="el" class="chat-msg assistant" :data-draft="draft || null" :aria-hidden="draft || null" @click="click" v-image-links="draft ? null : chat" v-html="first"></div></template>
