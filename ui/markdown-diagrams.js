// Post-mount companion to Hunkwork's synchronous renderMarkdown callback.
// The only render result accepted by the host is a bounded, passive PNG.
export function mountMarkdownDiagrams(root) {
  const fences = Array.from(root.querySelectorAll("pre[data-mermaid-fence]")).filter(pre =>
    pre.textContent.length <= 8192).slice(0, 12);
  if (!fences.length) return () => {};
  const channel = new MessageChannel();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.inert = true;
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-10000px;width:600px;height:400px;border:0;pointer-events:none";
  const timeout = setTimeout(dispose, 8000);
  function dispose() {
    clearTimeout(timeout);
    frame.remove();
    channel.port1.close();
    channel.port2.close();
  }
  channel.port1.onmessage = ({ data }) => {
    if (data?.done === true) { dispose(); return; }
    const fence = fences[data?.index];
    if (!fence?.isConnected || typeof data.png !== "string" || data.png.length > 12_000_000 ||
        !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data.png)) return;
    const image = document.createElement("img");
    image.alt = "Mermaid diagram";
    image.style.maxWidth = "100%";
    image.onload = () => { if (fence.isConnected) fence.replaceWith(image); };
    image.src = data.png;
  };
  // The sandbox gives the receiver an opaque origin. Transfer its one private
  // port on the initial local load only; don't resend source on navigation.
  frame.addEventListener("load", () => {
    frame.contentWindow.postMessage(fences.map(pre => pre.textContent), "*", [channel.port2]);
  }, { once: true });
  frame.onerror = dispose;
  frame.src = "./mermaid-frame.html";
  root.append(frame);
  return dispose;
}
