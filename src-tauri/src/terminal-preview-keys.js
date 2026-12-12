window.addEventListener("keydown", event => {
  if (!event.isTrusted || event.key !== "Escape") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  window.location.assign(new URL("/close", window.location.href));
}, true);
