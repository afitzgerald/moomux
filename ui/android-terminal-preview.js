import { decodeTerminalText, terminalFileBytes, terminalImageMime } from "./terminal-file.js";

export function installAndroidTerminalPreview() {
  const bridge = window.moomuxAndroidTerminalPreview;
  const pending = new Map();
  let next = 0;
  if (bridge) bridge.onmessage = ({ data }) => {
    const { id, error } = JSON.parse(data);
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) request.reject(Error(error));
    else request.resolve(JSON.parse(data));
  };

  async function open(destination) {
    if (!bridge) throw Error("This Android WebView cannot open terminal links or PDFs.");
    const id = ++next;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try { bridge.postMessage(JSON.stringify({ id, ...destination })); }
      catch (error) { pending.delete(id); reject(error); }
    });
  }

  const preview = ({ web, browser, file }, showFile) => {
    if (web) return open(web);
    // A dev-server link or the More sheet's Browser: MainActivity opens BrowserActivity.
    if (browser) return open({ browser });
    const { name, data } = file;
    const binary = terminalFileBytes(data);
    if (binary.startsWith("%PDF-")) return open(file);
    const mime = terminalImageMime(binary);
    if (mime) {
      const image = new Image();
      image.alt = name;
      image.addEventListener("error", () => image.replaceWith("Unable to display this image."), { once: true });
      image.src = `data:${mime};base64,${btoa(binary)}`;
      return showFile(name, image);
    }
    const text = decodeTerminalText(binary);
    // A text copy goes to whichever installed app opens text, as a PDF does.
    return showFile(name, text, () => open({ ...file, text: true }));
  };
  // Whether an installed app opens mergeright:// links (MergeRight's Android app).
  preview.mergeRightInstalled = () => open({ probe: "mergeright" }).then(answer => answer.installed === true, () => false);
  preview.openInteractive = interactive => open({ interactive });
  // The computer's live sessions, so the in-app browser can drop the others' profiles.
  preview.sweep = (host, sessions) => open({ sweep: { host, sessions } });
  return preview;
}
