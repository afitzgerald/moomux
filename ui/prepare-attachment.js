const readable = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const heifType = /^image\/hei[cf](?:-sequence)?$/i;
const rasterExtension = /^(?:heic|heif|hif|tif|tiff|bmp|avif|jp2|psd|ico)$/i;
export const uploadLimit = 32 * 1024 * 1024;

export async function attachmentPayload(source, convert) {
  if (source.size > uploadLimit) throw Error(`${source.name} is larger than 32 MB`);
  const file = convert ? await prepareAttachment(source) : source;
  if (file.size > uploadLimit) throw Error(`${file.name} is larger than 32 MB`);
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.name, data };
}

// The picker, clipboard and drop queue all provide Files. Keep the original
// on codec failure, including when a browser silently substitutes PNG for JPEG.
export async function prepareAttachment(file) {
  const dot = file.name.lastIndexOf(".");
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  if (readable.has(ext) || (!file.type.startsWith("image/") && !(rasterExtension.test(ext) && !file.type))) return file;
  const photo = heifType.test(file.type) || /^(?:heic|heif|hif)$/.test(ext);
  const type = photo ? "image/jpeg" : "image/png";
  let image, canvas;
  try {
    // Decode the first frame with its orientation. No file URL, network
    // request, or additional webview content permission is needed.
    image = await createImageBitmap(file, { imageOrientation: "from-image" });
    canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d").drawImage(image, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.9));
    if (!blob || blob.type !== type) return file;
    const signature = photo ? [0xff, 0xd8, 0xff] : [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
    const header = new Uint8Array(await blob.slice(0, signature.length).arrayBuffer());
    if (!signature.every((byte, i) => header[i] === byte)) return file;
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    return new File([blob], `${stem}.${photo ? "jpg" : "png"}`, { type });
  } catch {
    return file;
  } finally {
    image?.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
