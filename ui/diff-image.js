import { terminalFileBytes, terminalImageMime } from "./terminal-file.js";

// Binary image files in Changes show the image itself instead of "Binary file.".
export const isImagePath = path => /\.(png|jpe?g|gif|webp)$/i.test(path ?? "");
export const showsImage = (file, readImage) => Boolean(readImage && file.binary && isImagePath(file.path));

function imageUrl(reply) {
  if (reply.truncated || typeof reply.data !== "string") throw Error("Image too large to preview");
  const mime = terminalImageMime(terminalFileBytes(reply.data));
  if (!mime) throw Error("Not a PNG, JPEG, GIF or WebP image");
  return `data:${mime};base64,${reply.data}`;
}

// (file, side) => a data URL, or null when that side has no file. The old side is the file at
// `base`; the new side is the file at `revision`, or the working file under `root`.
export function imageReader(call, id, { base, revision, root }) {
  const pinned = async (path, commit) => {
    const reply = await call("ReadBaseFile", { id, path, commit });
    if (reply.ok !== true) return null;
    if (reply.commit !== commit) throw Error("Core did not confirm the requested commit");
    return imageUrl(reply);
  };
  return (file, side) => {
    if (side === "before") {
      if (file.status === "added" || file.addedFile) return Promise.resolve(null);
      return base ? pinned(file.previousPath || file.path, base) : Promise.reject(Error("Old image unavailable"));
    }
    if (file.status === "removed") return Promise.resolve(null);
    if (revision) return pinned(file.path, revision);
    if (!root) return Promise.reject(Error("Working file unavailable"));
    const path = `${root}/${file.path}`;
    return call("ReadFile", { id, path }).then(reply => {
      if (reply.path !== path) throw Error("Working file unavailable");
      return imageUrl(reply);
    });
  };
}

// Reads each side once per file, even when the virtual list remounts the row.
const loaded = new WeakMap();
function load(file, readImage) {
  if (!loaded.has(file)) {
    const sides = Promise.all(["before", "after"].map(side => readImage(file, side).then(
      url => ({ side, url }), error => ({ side, error: error.message || "Image unavailable" }))));
    sides.then(list => { if (list.some(entry => entry.error)) loaded.delete(file); });
    loaded.set(file, sides);
  }
  return loaded.get(file);
}

// Fills `node` with the file's old and new image once the node is on screen, so a collapsed or
// scrolled-away file reads nothing. Returns a cleanup for the observer.
export function mountDiffImage(node, file, readImage) {
  const box = document.createElement("div");
  box.className = "diff-image";
  box.setAttribute("role", "status");
  box.textContent = "Loading image…";
  node.replaceChildren(box);
  let live = true;
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    load(file, readImage).then(sides => {
      if (!live) return;
      box.removeAttribute("role");
      box.replaceChildren(...sides.filter(entry => entry.url !== null).map(({ side, url, error }) => {
        const figure = document.createElement("figure");
        figure.dataset.side = side;
        const caption = document.createElement("figcaption");
        caption.textContent = side === "before" ? "Before" : "After";
        figure.append(caption);
        if (url) {
          const image = new Image();
          image.alt = `${caption.textContent}: ${file.path}`;
          image.src = url;
          image.addEventListener("error", () => image.replaceWith("Unable to display this image."), { once: true });
          figure.append(image);
        } else figure.append(error);
        return figure;
      }));
      if (!box.childElementCount) box.textContent = "Image unavailable.";
    });
  });
  observer.observe(box);
  return () => { live = false; observer.disconnect(); };
}
