import MarkdownIt from "markdown-it";
import { renderComparison } from "@afitzgerald/hunkwork-web";
import "@afitzgerald/hunkwork-web/comparison.css";
import { mountMarkdownDiagrams } from "./markdown-diagrams.js";
import { safeCurrentPath } from "./changed-files.js";

export { mountMarkdownDiagrams };

const parser = new MarkdownIt({ html: false, linkify: false });
// Chat links bare URLs too, but only ones with a scheme: fuzzy matching would link README.md.
const linkParser = new MarkdownIt({ html: false, linkify: true });
linkParser.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const allowed = new Set("p blockquote ul ol li h1 h2 h3 h4 h5 h6 em strong s table thead tbody tr th td".split(" "));

// Build only inert nodes. Markdown destinations, attributes and fence
// languages never become DOM attributes or executable diagram definitions.
// With links, an http or https destination becomes an href and nothing else;
// the page that shows it opens it in the system browser.
function appendTokens(root, tokens, links) {
  let parent = root;
  for (const token of tokens) {
    if (token.nesting === 1) {
      const href = links && token.type === "link_open" && token.attrGet("href");
      const web = href && /^https?:\/\//i.test(href);
      const node = document.createElement(web ? "a" : allowed.has(token.tag) ? token.tag : "span");
      if (web) node.href = href;
      if (token.tag === "ol" && token.attrGet("start")) node.start = Number(token.attrGet("start"));
      parent.append(node);
      parent = node;
    } else if (token.nesting === -1) {
      parent = parent.parentNode;
    } else if (token.type === "inline") {
      appendTokens(parent, token.children, links);
    } else if (token.type === "code_block" || token.type === "fence" || token.type === "code_inline") {
      const code = document.createElement("code");
      code.textContent = token.content;
      if (token.type === "code_inline") parent.append(code);
      else {
        const pre = document.createElement("pre");
        if (token.type === "fence" && token.info.trim().toLowerCase() === "mermaid") pre.dataset.mermaidFence = "";
        pre.append(code);
        parent.append(pre);
      }
    } else if (token.type === "hr" || token.type === "hardbreak") {
      parent.append(document.createElement(token.type === "hr" ? "hr" : "br"));
    } else {
      parent.append(token.type === "softbreak" ? "\n" : token.content);
    }
  }
}

// Hunkwork's renderComparison calls this synchronously for each ready side.
// Serialize only nodes built by the allowlist above, never Markdown-generated HTML.
export function renderSafeMarkdown(text, { links = false } = {}) {
  const content = document.createElement("div");
  if (text === "") content.textContent = "Empty file";
  else appendTokens(content, (links ? linkParser : parser).parse(text, {}), links);
  return content.innerHTML;
}

export const isMarkdownPath = path => /\.(?:md|markdown|mdown|mkd)$/i.test(path);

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

export function previewMarkdown(file, { base, revision, readBefore, readAfter, current = () => true }) {
  const dialog = document.createElement("dialog");
  dialog.className = "file-reader markdown-revisions";
  dialog.setAttribute("aria-label", file.path);
  const header = document.createElement("header");
  const title = document.createElement("h2");
  title.textContent = file.path;
  title.title = file.path;
  const back = document.createElement("button");
  back.textContent = "Back to diff";
  back.autofocus = true;
  back.onclick = () => dialog.close();
  header.append(back);
  const disposers = [];
  dialog.onclose = () => { disposers.forEach(dispose => dispose()); dialog.remove(); };
  const comparison = document.createElement("div");
  comparison.className = "file-reader-body";
  comparison.tabIndex = 0;
  comparison.setAttribute("role", "region");
  comparison.setAttribute("aria-label", "Rendered Markdown");
  const deleted = !file.currentPath;
  dialog.dataset.revision = deleted ? "before" : "after";
  if (file.addedFile || deleted) {
    const status = document.createElement("p");
    status.className = "markdown-revision-status";
    status.textContent = file.addedFile ? "Added file" : "Deleted file";
    header.append(status);
  } else {
    const controls = document.createElement("div");
    controls.className = "markdown-revision-controls";
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "Markdown revision");
    for (const [key, label] of [["before", "Before"], ["after", "After"]]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.setAttribute("aria-pressed", String(key === dialog.dataset.revision));
      button.onclick = () => {
        if (key === dialog.dataset.revision) return;
        controls.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        dialog.dataset.revision = key;
        comparison.scrollTop = 0;
      };
      controls.append(button);
    }
    header.append(controls);
  }
  header.append(title);
  const pinned = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(base || "");
  const options = { path: file.path, kind: "markdown", renderMarkdown: renderSafeMarkdown,
    before: { ref: pinned ? base.slice(0, 12) : "", missing: "Loading…" },
    after: { ref: revision ? revision.slice(0, 12) : "Working tree", missing: "Loading…" } };
  comparison.innerHTML = renderComparison(options);
  dialog.append(header, comparison);
  document.body.append(dialog);
  dialog.showModal();
  async function side(key, unavailable, read) {
    const side = options[key];
    try {
      if (unavailable) side.missing = unavailable;
      else {
        const text = await read();
        if (text == null) side.missing = "File not present at this commit.";
        else Object.assign(side, { status: "ready", text });
      }
    } catch (error) {
      side.missing = `Revision unavailable: ${error.message || error}`;
    }
    if (!dialog.open || !current()) return;
    // Refresh just this pane; a late reply must not restart the other's diagrams.
    const template = document.createElement("template");
    template.innerHTML = renderComparison({ ...options, [key === "before" ? "after" : "before"]: null });
    const selector = `.file-preview-pane.${key}`;
    const pane = template.content.querySelector(selector);
    comparison.querySelector(selector).replaceWith(pane);
    disposers.push(mountMarkdownDiagrams(pane));
  }
  const old = file.previousPath || file.path;
  if (!file.addedFile) side("before",
    !pinned ? "Base commit unavailable" : !safeCurrentPath(old) ? "Invalid base path" : "",
    () => readBefore(old, base));
  if (!deleted) side("after",
    !readAfter || !safeCurrentPath(file.currentPath) ? (revision ? "Revision unavailable" : "Worktree unavailable") : "",
    () => readAfter(file.currentPath));
}
