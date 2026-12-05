// MainActivity hands over the moomux:// links the app was launched with, and
// any tapped while it runs. The page revalidates and confirms every one of
// them, exactly as it does a scanned code; a link never connects by itself.
// Returns a subscribe function, or null when the host cannot deliver links.
export function installAndroidPairingLinks() {
  const bridge = window.moomuxAndroidLinks;
  if (!bridge) return null; // Older WebViews, and the plain-browser preview.
  return deliver => {
    bridge.onmessage = ({ data }) => {
      let batch;
      try { batch = JSON.parse(data); } catch { return; }
      if (!Array.isArray(batch)) return;
      const links = batch.filter(link => typeof link === "string");
      deliver(links); // The subscribe reply may be empty.
    };
    // A reloaded document subscribes again and collects whatever is queued.
    bridge.postMessage("subscribe");
  };
}
