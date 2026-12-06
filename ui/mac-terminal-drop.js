import { attachmentPayload } from "./prepare-attachment.js";

const controls = /[\x00-\x1f\x7f-\x9f]/u;
const quote = path => `'${path.replaceAll("'", "'\\''")}'`;

// OpenCode normalizes a single pasted filename before it tries parsing a
// list. Shell's concatenated apostrophe escape leaves extra quotes in that
// first pass. Escape these characters without adding quote boundaries.
function openCodeQuote(path) {
  return /['\\]/.test(path) ? path.replace(/[^/a-zA-Z0-9._-]/gu, "\\$&") : quote(path);
}

// Safe core-generated paths normally need no quoting. Preserve the original
// spelling in that case, but don't interpret shell syntax in an unusual reply.
export function remoteDropText(path, openCode = false) {
  if (typeof path !== "string" || !path.startsWith("/") || controls.test(path)) {
    throw Error("No usable absolute path in the upload reply");
  }
  return (/^[/a-zA-Z0-9._-]+$/.test(path) ? path : (openCode ? openCodeQuote : quote)(path)) + " ";
}

export async function uploadDroppedFile(file, current, save, paste, { convert = true, openCode = false } = {}) {
  const payload = await attachmentPayload(file, convert);
  if (!current()) return;
  const result = await save(payload);
  if (current()) paste(remoteDropText(result?.path, openCode));
}

// The picker twin of a drop: each chosen file goes through the same upload.
export function pickAndUploadFiles(current, save, paste, notice, options) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  input.onchange = async () => {
    const files = Array.from(input.files);
    input.remove();
    const errors = [];
    for (const file of files) {
      if (!current()) break;
      try { await uploadDroppedFile(file, current, save, paste, options); }
      catch (error) { errors.push(`${file.name}: ${error}`); }
    }
    // One alert at the end: an alert hides the pane and would drop the files still queued.
    if (errors.length) notice(errors.join("; "));
  };
  input.oncancel = () => input.remove();
  document.body.append(input);
  input.click();
}

export function installMacTerminalDrop(surface, { remote, openCode, capture, focus, paste, save, notice }) {
  const bridge = window.webkit?.messageHandlers?.moomuxDropPaths;
  const localQuote = openCode ? openCodeQuote : quote;
  let stamp;
  let pending = Promise.resolve();
  const fileDrag = event => Array.from(event.dataTransfer?.types ?? []).includes("Files") ||
    Array.from(event.dataTransfer?.items ?? []).some(item => item.kind === "file");
  const mark = event => {
    if (!remote && bridge && event.isTrusted) {
      // Scope local paths to this drag, including when a later drag has the
      // same basenames. Reading the stamp does not enumerate any files.
      stamp = bridge.postMessage({op:"stamp"}).catch(() => null);
    }
  };
  surface.addEventListener("dragenter", event => {
    if (!fileDrag(event)) return;
    event.preventDefault();
    mark(event);
  });
  surface.addEventListener("dragover", event => {
    if (!fileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!stamp) mark(event);
  });
  surface.addEventListener("drop", event => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length) {
      for (const item of Array.from(event.dataTransfer?.items ?? [])) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length && !fileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const current = capture();
    const originalStamp = stamp;
    stamp = undefined;
    if (!current() || !files.length) return;
    if (!remote && (!event.isTrusted || !bridge)) {
      notice("Finder paths are unavailable for this drop");
      return;
    }
    if (event.isTrusted) focus();

    // Resolve local drag metadata promptly; the pasteboard can change while
    // an earlier drop is still waiting to finish. The queue only orders input.
    const names = files.map(file => file.name);
    const lookup = !remote && Promise.resolve(originalStamp).then(async marker => {
      if (!current()) return {};
      const paths = Number.isSafeInteger(marker)
        ? await bridge.postMessage({op:"paths", stamp:marker, names})
        : null;
      return { paths };
    }).catch(error => ({ error }));

    // Capture File objects during the event; the DOM drag store is protected
    // afterwards. Keep multiple drops in arrival order on this surface.
    pending = pending.then(async () => {
      if (!current()) return;
      if (!remote) {
        const { paths, error } = await lookup;
        if (!current()) return;
        if (error) throw error;
        if (paths !== null) {
          if (!Array.isArray(paths) || paths.length !== names.length ||
              paths.some((p,i) => typeof p !== "string" || !p.startsWith("/") ||
                p.split("/").at(-1) !== names[i] || controls.test(p))) throw Error("Finder paths did not match the drop");
          paste(paths.map(localQuote).join(" "));
          return;
        }
      }
      const errors = [];
      for (const file of files) {
        if (!current()) break;
        try {
          await uploadDroppedFile(file, current, save, paste, {convert:remote, openCode});
        } catch (error) { errors.push(`${file.name}: ${error}`); }
      }
      if (errors.length) notice(errors.join("; "));
    }).catch(error => { if (current()) notice(String(error)); });
  });
}

// Ubuntu: the window's drag-drop event (src-tauri/tauri.linux.conf.json) carries real paths, and
// WebKitGTK then sends the page no drop. A local core gets the paths typed quoted, as on the Mac.
// A remote one gets each file uploaded, read through `upload.read` (linux_drop.rs).
// `listen` is Tauri's event listener.
export function installLocalPathDrop(surface, { openCode, capture, focus, paste, notice, listen, signal, upload }) {
  const localQuote = openCode ? openCodeQuote : quote;
  let pending = Promise.resolve();
  const stop = listen("tauri://drag-drop", ({ payload }) => {
    const { paths, position } = payload ?? {};
    const x = (position?.x ?? 0) / devicePixelRatio, y = (position?.y ?? 0) / devicePixelRatio;
    const current = capture();
    if (!current() || !surface.contains(document.elementFromPoint(x, y))) return;
    if (!Array.isArray(paths) || !paths.length) return;
    if (paths.some(p => typeof p !== "string" || !p.startsWith("/") || controls.test(p))) {
      notice("The dropped paths were not usable");
      return;
    }
    focus();
    if (!upload) {
      paste(paths.map(localQuote).join(" "));
      return;
    }
    pending = pending.then(async () => {
      const errors = [];
      for (const path of paths) {
        if (!current()) break;
        const name = path.split("/").at(-1);
        try {
          const file = new File([await upload.read(path)], name);
          await uploadDroppedFile(file, current, upload.save, paste, { openCode });
        } catch (error) { errors.push(`${name}: ${error}`); }
      }
      if (errors.length) notice(errors.join("; "));
    });
  });
  signal.addEventListener("abort", () => stop.then(unlisten => unlisten(), () => {}), { once: true });
}
