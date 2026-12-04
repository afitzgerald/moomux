// Android has no scan_pairing_qr command: MainActivity bridges ZXing over the
// same web message channel the appearance listener uses.
// Returns a scan function, or null when the host cannot scan at all.
export function installAndroidScanner() {
  const bridge = window.moomuxAndroidScanner;
  if (!bridge) return null; // Older WebViews, and the plain-browser preview.
  let pending = null;
  bridge.onmessage = ({ data }) => {
    const settle = pending;
    if (!settle) return; // A reply that outlived its scan, after a reload.
    pending = null;
    let answer;
    try { answer = JSON.parse(data); } catch { answer = null; }
    if (!answer || typeof answer !== "object") {
      settle.reject(Error("The scanner returned an unreadable reply."));
    } else if (typeof answer.error === "string") {
      settle.reject(Error(answer.error));
    } else {
      // A cancel reads as no code, like the iPhone's dismissed sheet.
      settle.resolve(typeof answer.text === "string" ? answer.text : null);
    }
  };
  return () => new Promise((resolve, reject) => {
    if (pending) { reject(Error("A scan is already in progress.")); return; }
    pending = { resolve, reject };
    try {
      bridge.postMessage("scan");
    } catch (error) {
      pending = null;
      reject(Error(String(error)));
    }
  });
}
