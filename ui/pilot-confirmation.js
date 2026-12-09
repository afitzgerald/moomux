import "./pilot-confirmation.css";

// Keep the native dialog open so desktop terminal input remains blocked.
export async function confirmInDialog(container, options) {
  const { confirmAction } = await import("glass-controls");
  if (!container.open) return false;
  if (!confirmAction) throw Error("Could not open the confirmation.");
  const visible = [...container.children].filter(child => !child.hidden);
  const focused = document.activeElement;
  for (const child of visible) child.hidden = true;
  container.classList.add("pilot-confirming");
  try {
    return await confirmAction({ ...options, container, dismissOnOutside: false });
  } finally {
    container.classList.remove("pilot-confirming");
    for (const child of visible) child.hidden = false;
    if (container.open && container.contains(focused)) focused.focus({ preventScroll: true });
  }
}
