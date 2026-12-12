const maxBytes = 8 * 1024 * 1024;
const previewPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export function interactiveHtmlDocument(text) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${previewPolicy}; script-src 'unsafe-inline'">${text}`;
}

export function terminalFileBytes(data) {
  if (data.length > Math.ceil(maxBytes / 3) * 4) throw Error("File exceeds 8 MiB.");
  const binary = atob(data);
  if (binary.length > maxBytes) throw Error("File exceeds 8 MiB.");
  return binary;
}

export function terminalImageMime(binary) {
  if (binary.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (binary.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (binary.startsWith("GIF87a") || binary.startsWith("GIF89a")) return "image/gif";
  if (binary.startsWith("RIFF") && binary.slice(8, 12) === "WEBP") return "image/webp";
}

export function terminalImageUrl(reply) {
  if (reply.truncated || typeof reply.data !== "string") throw Error("Image too large to preview");
  const mime = terminalImageMime(terminalFileBytes(reply.data));
  if (!mime) throw Error("Not a PNG, JPEG, GIF or WebP image");
  return `data:${mime};base64,${reply.data}`;
}

export function decodeTerminalText(binary) {
  if (binary.includes("\0")) throw Error("Unsupported binary file.");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw Error("Unsupported binary file."); }
}
