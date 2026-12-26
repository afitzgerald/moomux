import { terminalImageUrl } from "./terminal-file.js";

const imagePath = /(?<![^\s(`"'\[<{])(?:("(?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^"\r\n]+\.(?:png|jpe?g|gif|webp)"|'(?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^'\r\n]+\.(?:png|jpe?g|gif|webp)')|((?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^\s`"'<>]+\.(?:png|jpe?g|gif|webp)))(?=$|[\s`"'<>\])},.!?;:])/gi;
// A file you attached. The core saves it here, with a number before its name.
// One with a space or the like is in quotes, with an apostrophe as '\'' (mac-terminal-drop.js).
const attachedPath = /'(\/(?:[^'\r\n]|'\\'')*\/moomux-images\/(?:[^'\/\r\n]|'\\'')+)'|"(\/[^"\r\n]*\/moomux-images\/[^"\/\r\n]+)"|(\/[^\s`"'<>]*\/moomux-images\/[^\s`"'<>/]+)/g;
// The files you attached, where `text` names them. One with words on both sides is part of what they say (`inside`).
function attachments(text) {
  const all = Array.from(text.matchAll(attachedPath), ({ 0: { length }, 1: single, 2: double, 3: plain, index }) => {
    const path = single?.replaceAll("'\\''", "'") || double || plain;
    return { index, end: index + length, path, name: path.slice(path.lastIndexOf("/") + 1).replace(/^\d+-(?=.)/, ""),
      image: /\.(?:png|jpe?g|gif|webp)$/i.test(path), inside: true };
  });
  let at = 0;
  for (const file of all) {
    if (text.slice(at, file.index).trim()) break;
    file.inside = false;
    at = file.end;
  }
  at = text.length;
  for (const file of all.toReversed()) {
    if (text.slice(file.end, at).trim()) break;
    file.inside = false;
    at = file.index;
  }
  return all;
}
const absolutePath = /^(?:\/(?!\/)|[a-z]:[\\/])/i;

export function chatImagePaths(text) {
  return Array.from(text.matchAll(imagePath), match => ({
    index: match.index, text: match[0], path: match[1] ? match[1].slice(1, -1) : match[2],
  }));
}

export function chatImageDestination(destination) {
  if (!destination) return null;
  try {
    const path = decodeURIComponent(destination);
    if (/[\0\r\n]/.test(path) || !/\.(?:png|jpe?g|gif|webp)$/i.test(path)) return null;
    return absolutePath.test(path) || /^[^\\/:?#][^:?#]*$/.test(path) ? path : null;
  } catch {
    return null;
  }
}

function worktreeImagePath(root, path) {
  if (absolutePath.test(path)) return path;
  if (!root) throw Error("Worktree unavailable");
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(root);
  const separator = windows && root.includes("\\") ? "\\" : "/";
  const parts = path.split(windows ? /[\\/]+/ : /\/+/).filter(part => part && part !== ".");
  if (parts.includes("..")) throw Error("Image path leaves the worktree");
  const base = root.replace(windows ? /[\\/]+$/ : /\/+$/, "");
  return [base, ...parts].join(separator);
}

export function chatImageReader(root, read) {
  const images = new Map();
  return source => {
    const path = worktreeImagePath(root, source);
    if (!images.has(path)) {
      if (images.size >= 8) images.delete(images.keys().next().value);
      const request = read(path).then(reply => {
        if (typeof reply?.path !== "string" || !reply.path) throw Error("File unavailable");
        return { src: terminalImageUrl(reply), name: reply.path.split(/[\\/]/).at(-1) };
      });
      images.set(path, request);
      request.catch(() => { if (images.get(path) === request) images.delete(path); });
    }
    return images.get(path);
  };
}

function mount(root, chat) {
  if (!chat?.readImage) return;
  const loads = new Map();
  // Thumbnails sit below the paragraph, list or table that names them.
  const galleries = new Map();
  // Your own message is a span. What you attached shows below its words: a picture once it is there, and the rest by
  // name. The path is on hover.
  const mine = root.matches("span");
  let chips;
  const named = (el, name, path) => Object.assign(el, { textContent: name, title: path });
  function chip(el, name, path) {
    chips ||= Object.assign(document.createElement("ul"), { className: "chat-attached", role: "list" });
    chips.append(document.createElement("li"));
    chips.lastChild.append(named(el, name, path));
  }
  function gallery(at) {
    let block = at;
    while (block !== root && block.parentNode !== root) block = block.parentNode;
    if (block === root || block.nodeType !== Node.ELEMENT_NODE || mine) block = root;
    if (!galleries.has(block)) galleries.set(block, Object.assign(document.createElement("div"), { className: "chat-gallery" }));
    return galleries.get(block);
  }
  function imageLink(path, at, title) {
    const link = document.createElement("a");
    link.className = "chat-image-link";
    link.href = "#file-sheet";
    const thumbnail = document.createElement("a");
    thumbnail.className = "chat-image-preview";
    thumbnail.href = link.href;
    thumbnail.hidden = true;
    gallery(at).append(thumbnail);
    const load = () => chat.readImage(path);
    let currentLoad;
    loads.set(link, async () => {
      try {
        const { src, name } = await (currentLoad ||= load());
        if (!link.isConnected) return;
        const image = new Image();
        image.alt = title || name;
        if (title) thumbnail.title = title;
        image.addEventListener("load", () => {
          thumbnail.hidden = false;
          // The picture says it all now.
          if (chips?.contains(link)) link.parentElement.hidden = true;
        }, { once: true });
        image.src = src;
        thumbnail.append(image);
      } catch { currentLoad = undefined; }
    });
    thumbnail.onclick = link.onclick = async event => {
      event.preventDefault();
      event.stopPropagation();
      try {
        const { src, name } = await (currentLoad ||= load());
        if (link.isConnected) chat.openImage(name, src);
      } catch {
        currentLoad = undefined;
        if (link.isConnected) chat.imageUnavailable(path);
      }
    };
    return link;
  }

  for (const marker of root.querySelectorAll("[data-chat-image-path]")) {
    if (marker.closest("a, pre, button")) continue;
    const link = imageLink(marker.dataset.chatImagePath, marker);
    link.append(...marker.childNodes);
    marker.replaceWith(link);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement.closest("a, pre, button")) continue;
    const { data } = node, files = mine ? attachments(data) : [];
    const paths = chatImagePaths(data).filter(p => files.every(f => p.index + p.text.length <= f.index || p.index >= f.end));
    if (!paths.length && !files.length) continue;
    const content = document.createDocumentFragment();
    let words = "", end = 0;
    for (const { index, text, path, name, image, inside, end: stop = index + text.length } of [...paths, ...files].sort((a, b) => a.index - b.index)) {
      words += data.slice(end, index);
      end = stop;
      const el = name && !image ? document.createElement("span") : imageLink(path, node, name);
      // What is listed below leaves no gap in the words.
      if (name && !inside) {
        chip(el, name, path);
        words = words.trimEnd();
        end += /^\s*/.exec(data.slice(end))[0].length;
        continue;
      }
      content.append(words, name ? named(el, name, path) : Object.assign(el, { textContent: text }));
      words = "";
    }
    content.append(words + data.slice(end));
    node.replaceWith(content);
  }
  // With no words of yours above them, files sit at your side of the chat.
  if (mine) root.toggleAttribute("data-wordless", !root.textContent.trim());
  if (chips) root.append(chips);
  if (!loads.size) return;
  for (const [block, thumbnails] of galleries) {
    if (block === root) root.append(thumbnails);
    else block.after(thumbnails);
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      loads.get(entry.target)?.();
      loads.delete(entry.target);
    }
  });
  for (const link of loads.keys()) observer.observe(link);
  return () => observer.disconnect();
}

const disposers = new WeakMap();
function unmount(el) {
  disposers.get(el)?.();
  disposers.delete(el);
}

export const chatImageLinks = {
  mounted(el, { value }) { disposers.set(el, mount(el, value)); },
  updated(el, { value, oldValue }, vnode, previous) {
    if (value === oldValue && vnode.props?.innerHTML === previous.props?.innerHTML &&
        vnode.props?.textContent === previous.props?.textContent) return;
    unmount(el);
    disposers.set(el, mount(el, value));
  },
  beforeUnmount: unmount,
};
