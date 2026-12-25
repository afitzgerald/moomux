import { terminalImageUrl } from "./terminal-file.js";

const imagePath = /(?<![^\s(`"'\[<{])(?:("(?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^"\r\n]+\.(?:png|jpe?g|gif|webp)"|'(?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^'\r\n]+\.(?:png|jpe?g|gif|webp)')|((?:\/(?!\/)|[a-z]:[\\/]|\.[\\/])[^\s`"'<>]+\.(?:png|jpe?g|gif|webp)))(?=$|[\s`"'<>\])},.!?;:])/gi;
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
  function gallery(at) {
    let block = at;
    while (block !== root && block.parentNode !== root) block = block.parentNode;
    if (block === root || block.nodeType !== Node.ELEMENT_NODE || root.matches("span")) block = root;
    if (!galleries.has(block)) galleries.set(block, Object.assign(document.createElement("div"), { className: "chat-gallery" }));
    return galleries.get(block);
  }
  function imageLink(path, at) {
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
        image.alt = name;
        image.addEventListener("load", () => { thumbnail.hidden = false; }, { once: true });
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
    const paths = chatImagePaths(node.data);
    if (!paths.length) continue;
    const content = document.createDocumentFragment();
    let end = 0;
    for (const { index, text, path } of paths) {
      content.append(node.data.slice(end, index));
      end = index + text.length;
      const link = imageLink(path, node);
      link.textContent = text;
      content.append(link);
    }
    content.append(node.data.slice(end));
    node.replaceWith(content);
  }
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
  updated(el, { value }, vnode, previous) {
    if (vnode.props?.innerHTML === previous.props?.innerHTML &&
        vnode.props?.textContent === previous.props?.textContent) return;
    unmount(el);
    disposers.set(el, mount(el, value));
  },
  beforeUnmount: unmount,
};
