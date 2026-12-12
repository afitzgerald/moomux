import { terminalImageUrl } from "./terminal-file.js";

const imagePath = /(?<![^\s(`"'\[<{])(?:("(?:\/(?!\/)|[a-z]:[\\/])[^"\r\n]+\.(?:png|jpe?g|gif|webp)"|'(?:\/(?!\/)|[a-z]:[\\/])[^'\r\n]+\.(?:png|jpe?g|gif|webp)')|((?:\/(?!\/)|[a-z]:[\\/])[^\s`"'<>]+\.(?:png|jpe?g|gif|webp)))(?=$|[\s`"'<>\])},.!?;:])/gi;

export function chatImagePaths(text) {
  return Array.from(text.matchAll(imagePath), match => ({
    index: match.index, text: match[0], path: match[1] ? match[1].slice(1, -1) : match[2],
  }));
}

export function chatImageReader(read) {
  const images = new Map();
  return path => {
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
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const loads = new Map();
  const previews = document.createDocumentFragment();
  for (const node of nodes) {
    if (node.parentElement.closest("a, pre, button")) continue;
    const paths = chatImagePaths(node.data);
    if (!paths.length) continue;
    const content = document.createDocumentFragment();
    let end = 0;
    for (const { index, text, path } of paths) {
      content.append(node.data.slice(end, index));
      end = index + text.length;
      const link = document.createElement("a");
      link.className = "chat-image-link";
      link.href = "#file-sheet";
      link.textContent = text;
      content.append(link);
      const thumbnail = document.createElement("a");
      thumbnail.className = "chat-image-preview";
      thumbnail.href = link.href;
      thumbnail.hidden = true;
      previews.append(thumbnail);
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
    }
    content.append(node.data.slice(end));
    node.replaceWith(content);
  }
  if (!loads.size) return;
  root.append(previews);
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
