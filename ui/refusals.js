import { store } from "./store.js";

// A refused action is an alert on every client (Swift `actionError` on the Mac), not a
// toast that vanishes after six seconds before the reason can be read.
// A second alert replaces the open one's text, so the pane hides and unhides once per open alert.
// Returns nothing, as before: callers chain it in `.catch`, which must not wait for OK.
let waiting = 0;
export function showAlert(message) {
  if (!waiting++) store.pane?.hide?.(true);
  import("glass-controls")
    .then(({ alertAction }) => alertAction({ title: "Something went wrong", message: String(message) }))
    .catch(error => console.error("Could not show the alert", error))
    .finally(() => { if (!--waiting && !document.querySelector("dialog[open]")) store.pane?.hide?.(false); });
}
