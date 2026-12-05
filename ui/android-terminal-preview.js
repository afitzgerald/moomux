const maxBytes = 8 * 1024 * 1024;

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
    if (data.length > Math.ceil(maxBytes / 3) * 4) throw Error("File exceeds 8 MiB.");
    const binary = atob(data);
    if (binary.length > maxBytes) throw Error("File exceeds 8 MiB.");
    if (binary.startsWith("%PDF-")) return open(file);
    let mime;
    if (binary.startsWith("\x89PNG\r\n\x1a\n")) mime = "image/png";
    else if (binary.startsWith("\xff\xd8\xff")) mime = "image/jpeg";
    else if (binary.startsWith("GIF87a") || binary.startsWith("GIF89a")) mime = "image/gif";
    else if (binary.startsWith("RIFF") && binary.slice(8, 12) === "WEBP") mime = "image/webp";
    if (mime) {
      const image = new Image();
      image.alt = name;
      image.addEventListener("error", () => image.replaceWith("Unable to display this image."), { once: true });
      image.src = `data:${mime};base64,${btoa(binary)}`;
      return showFile(name, image);
    }
    if (binary.includes("\0")) throw Error("Unsupported binary file.");
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw Error("Unsupported binary file."); }
    showFile(name, text);
  };
  // Whether an installed app opens mergeright:// links (MergeRight's Android app).
  preview.mergeRightInstalled = () => open({ probe: "mergeright" }).then(answer => answer.installed === true, () => false);
  // The computer's live sessions, so the in-app browser can drop the others' profiles.
  preview.sweep = (host, sessions) => open({ sweep: { host, sessions } });
  return preview;
}
