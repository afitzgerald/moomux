// The clipboard, one way on every platform. Android's WebView refuses page reads, and writes
// outside a gesture, so MainActivity's bridges do both there. Desktops and the iPhone can write
// natively (write_clipboard) when no gesture is behind the copy.

// A copy behind a click or a key press.
export function copyText(value) {
  const android = window.moomuxAndroidClipboard;
  if (android) return Promise.resolve(android.postMessage(value));
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const copy = event => {
    event.clipboardData.setData("text/plain", value);
    event.preventDefault();
  };
  document.addEventListener("copy", copy, { once: true });
  try {
    if (!document.execCommand("copy")) throw Error("Clipboard unavailable");
  } finally {
    document.removeEventListener("copy", copy);
  }
  return Promise.resolve();
}

// A copy a terminal program asked for (OSC 52): no gesture is behind it.
export function copyFromTerminal(value, invoke) {
  if (window.moomuxAndroidClipboard) return copyText(value);
  return invoke("write_clipboard", { text: value }).catch(() => copyText(value));
}

export function readClipboard() {
  const android = window.moomuxAndroidPaste;
  if (!android) return navigator.clipboard.readText();
  return new Promise(resolve => {
    android.onmessage = ({ data }) => resolve(data);
    android.postMessage("read");
  });
}
