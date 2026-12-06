// MainActivity asks this before it lets Back reach the WebView history. Back
// closes the top open sheet the way a dismissal does: a cancelable "cancel"
// event first, so a sheet that refuses to close mid-save stays open. Returns
// false when no sheet is open, or when the top one is the Changes sheet, whose
// Back is unwound by the history entry it pushes (see popstate in app.js).
export function installAndroidBack() {
  window.moomuxAndroidBack = () => {
    const sheet = [...document.querySelectorAll("dialog[open]:modal")].pop();
    if (!sheet || sheet.id === "diff-sheet") return false;
    const cancel = new Event("cancel", { cancelable: true });
    sheet.dispatchEvent(cancel);
    if (!cancel.defaultPrevented && sheet.open) sheet.close();
    return true;
  };
}
