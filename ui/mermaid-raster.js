// Runs only inside the sandboxed, network-denied renderer, never in the app.
mermaid.initialize({
  startOnLoad: false, securityLevel: "strict", htmlLabels: false,
  flowchart: { htmlLabels: false, useMaxWidth: false },
  suppressErrorRendering: true, maxTextSize: 8192, maxEdges: 150,
});

async function rasterize(source, index) {
  // Untrusted files cannot configure the renderer or supply interactive/media
  // directives. Unsupported labels/directives stay readable as fenced source.
  if (typeof source !== "string" || source.length > 8192 || source.split("\n").length > 160 ||
      /%%\s*\{|^\s*---|<\/?[a-z!]|^\s*(?:click|link|style|classDef|linkStyle|callback)\b|@\{|(?:https?|javascript|data):|url\s*\(/im.test(source)) return;
  const { svg } = await mermaid.render(`diagram${index}`, source);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.querySelector("parsererror, foreignObject, a, image, script, animate, set")) return;
  const root = doc.documentElement;
  const [, , width, height] = (root.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  const scale = Math.min(2, 1200 / width, 1600 / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  root.setAttribute("width", canvas.width);
  root.setAttribute("height", canvas.height);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await image.decode();
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

addEventListener("message", async event => {
  if (event.source !== parent || !event.ports[0] || !Array.isArray(event.data)) return;
  const port = event.ports[0];
  for (const [index, source] of event.data.slice(0, 12).entries()) {
    let png;
    try { png = await rasterize(source, index); } catch { /* Keep the source. */ }
    port.postMessage({ index, png });
  }
  port.postMessage({ done: true });
  port.close();
}, { once: true });
