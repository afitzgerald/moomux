// A refused action is an alert on every client (Swift `actionError` on the Mac), not a
// toast that vanishes after six seconds before the reason can be read.
export function installRefusalAlert(hidePane, record) {
  const dialog = document.createElement("dialog");
  dialog.className = "mac-compact-dialog refusal-alert";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "mac-alert-title");
  dialog.innerHTML = `<h2 id="mac-alert-title">Something went wrong</h2><p></p>
    <form method="dialog" class="buttons"><button autofocus>OK</button></form>`;
  document.body.append(dialog);
  dialog.onclose = () => { if (!document.querySelector("dialog[open]")) hidePane(false); };
  return message => {
    message = String(message);
    record?.(message);
    dialog.querySelector("p").textContent = message;
    if (dialog.open) return;
    hidePane(true);
    dialog.showModal();
  };
}

// Every client outlines the Base branch field and focuses it when the core blames it.
export function installBaseBranchBlame(sheet) {
  const error = sheet.querySelector(".error");
  const field = sheet.querySelector('input[name="BaseBranch"]');
  if (!error || !field) return;
  new MutationObserver(() => {
    const blamed = error.textContent.includes("fix the base branch field");
    if (blamed) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
    if (blamed) field.focus();
  }).observe(error, { childList: true, characterData: true, subtree: true });
}
