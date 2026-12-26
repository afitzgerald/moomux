import MarkdownIt from "markdown-it";
import { mountMarkdownDiagrams } from "./markdown-diagrams.js";
import { isMarkdownPath } from "./changed-files.js";
import { chatImageDestination } from "./chat-images.js";

export { isMarkdownPath, mountMarkdownDiagrams };

const parser = new MarkdownIt({ html: false, linkify: false });
// Chat links bare URLs too, but only ones with a scheme: fuzzy matching would link README.md.
const linkParser = new MarkdownIt({ html: false, linkify: true });
linkParser.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const fileParser = new MarkdownIt({ html: true, linkify: true });
fileParser.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const allowed = new Set("p blockquote ul ol li h1 h2 h3 h4 h5 h6 em strong s table thead tbody tr th td".split(" "));

// This module stays imperative on purpose: it renders untrusted Markdown, so it only ever
// builds allowlisted DOM nodes and serializes them (Hunkwork's comparison wants a string).
// Markdown from files and chat uses this renderer. HTML tokens become text nodes and
// Mermaid fences get a fixed marker for the separate diagram renderer.
// Chat keeps a local image destination in an inert marker until it loads the file.
function appendTokens(root, tokens, options) {
  const { links, hideComments, imageLinks } = options;
  let parent = root;
  for (const token of tokens) {
    if (token.nesting === 1) {
      const href = links && token.type === "link_open" && token.attrGet("href");
      const web = href && /^https?:\/\//i.test(href);
      const node = document.createElement(web ? "a" : allowed.has(token.tag) ? token.tag : "span");
      if (web) node.href = href;
      const image = imageLinks && chatImageDestination(href);
      if (image) node.dataset.chatImagePath = image;
      if (token.tag === "ol" && token.attrGet("start")) node.start = Number(token.attrGet("start"));
      // A table column's alignment, as a fixed word that only chat styles.
      const align = /^text-align:(left|center|right)$/.exec(token.attrGet("style"))?.[1];
      if (align) node.dataset.align = align;
      parent.append(node);
      parent = node;
    } else if (token.nesting === -1) {
      parent = parent.parentNode;
    } else if (token.type === "inline") {
      appendTokens(parent, token.children, options);
    } else if (token.type === "code_block" || token.type === "fence" || token.type === "code_inline") {
      const code = document.createElement("code");
      code.textContent = token.content;
      if (token.type === "code_inline") parent.append(code);
      else {
        const pre = document.createElement("pre");
        if (token.type === "fence" && token.info.trim().toLowerCase() === "mermaid") pre.dataset.mermaidFence = "";
        // The fence's language, for its label and colors in chat.
        const lang = token.type === "fence" && /^[\w+#.-]{1,20}(?=\s|$)/.exec(token.info.trim())?.[0].toLowerCase();
        if (lang) pre.dataset.lang = lang;
        pre.append(code);
        parent.append(pre);
      }
    } else if (token.type === "hr" || token.type === "hardbreak") {
      parent.append(document.createElement(token.type === "hr" ? "hr" : "br"));
    } else if (hideComments && (token.type === "html_block" || token.type === "html_inline") &&
        token.content.startsWith("<!--")) {
      parent.append(token.content.replace(/^<!--[\s\S]*?(?:-->|$)/, ""));
    } else {
      const image = imageLinks && token.type === "image" && chatImageDestination(token.attrGet("src"));
      if (image) {
        const marker = document.createElement("span");
        marker.dataset.chatImagePath = image;
        marker.textContent = token.content || image;
        parent.append(marker);
        continue;
      }
      parent.append(token.type === "softbreak" ? "\n" : token.content);
    }
  }
}

// Hunkwork's renderComparison calls this synchronously for each ready side.
// Serialize only nodes built by the allowlist above, never Markdown-generated HTML.
export function renderSafeMarkdown(text, { links = false, hideComments = false, imageLinks = false } = {}) {
  const content = document.createElement("div");
  if (text === "") content.textContent = "Empty file";
  else appendTokens(content, (hideComments ? fileParser : links ? linkParser : parser).parse(text, {}), { links, hideComments, imageLinks });
  return content.innerHTML;
}

export function revisionText(reply) {
  if (reply.truncated || (reply.data != null && typeof reply.data !== "string")) throw Error("Incomplete file");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(Uint8Array.from(atob(reply.data ?? ""), c => c.charCodeAt(0)));
}

export async function readWorktreeText(call, id, fullPath) {
  const reply = await call("ReadFile", { id, path: fullPath });
  if (reply.path !== fullPath) throw Error("File unavailable");
  return revisionText(reply);
}

// Resolves to null when the core has no such file at that commit.
export async function readBaseText(call, id, path, commit) {
  const reply = await call("ReadBaseFile", { id, path, commit });
  if (reply.ok !== true) return null;
  if (reply.commit !== commit) throw Error("Core did not confirm the requested commit");
  return revisionText(reply);
}
