const paths = {
  "pane-new": "M21 13a4 4 0 0 1-4 4h-5l-5 4v-4a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Zm-9-6v6m-3-3h6",
  "pane-browser": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16 8l-2 6-6 2 2-6Z",
  "pane-attach-files": "m8 15 8-8a2 2 0 1 0-3-3l-7 7a4 4 0 0 0 6 6L21 8",
  "pane-details": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10 0v5m0-10h.01",
  "manage-size": "m2 17 4-9 4 9m-7-2.5h6M10 17l6-13 6 13m-10.4-3.5h8.8",
  "phone-ticket-link": "M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4Zm10 1v2m0 2v2m0 2v2",
  "phone-pr-link": "M6 8v8m11-1v-3a5 5 0 0 0-5-5m2-3-3 3 3 3M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm11 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  "phone-merge-link": "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6m-9 1 9-9m-5 0h5v5",
  organize: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  pin: "M9 4h6m-5 0v6l-3 4v2h10v-2l-3-4V4m-2 12v5",
  "manage-protect": "M7 10V7a5 5 0 0 1 10 0v3m-10 0h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm5 5v2",
  archive: "M4 8h16v11H4Zm-1-4h18v4H3Zm7 8h4",
  "edit-session": "m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4Zm10-10 4 4",
  park: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9h6v6H9Z",
  delete: "M4 6h16m-11 0V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7",
  review: "M3 5h18v14H3Zm4 4 3 3-3 3m6 0h4",
  changes: "M2 10h7m-3.5-3.5v7m9.5-8-5 13m6-5h6",
  "pane-computer": "M3 4h18v13H3Zm9 13v4m-5 0h10",
  "pane-detach": "M12 4H4v16h8m-1-8h10m-4-4 4 4-4 4",
  "manage-reader": "M4 10H2v4h2l5 4V6Zm9-1a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12",
};

export function installTerminalActions(dialog) {
  const namespace = "http://www.w3.org/2000/svg";
  for (const [id, path] of [...Object.entries(paths), ["edit-tags", paths["phone-ticket-link"]]]) {
    const icon = document.createElementNS(namespace, "svg");
    const outline = document.createElementNS(namespace, "path");
    icon.classList.add("manage-icon");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    outline.setAttribute("d", path);
    icon.append(outline);
    dialog.querySelector(`#${id}`).prepend(icon);
  }
}
