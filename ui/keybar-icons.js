// Outline symbols share the button's tint; their names belong to the buttons.
const paths = {
  Snippets: "M14 2 5 14h6l-1 8 9-13h-6z",
  Attach: "m8 13 7-7a3 3 0 0 1 4 4l-9 9a5 5 0 1 1-7-7l9-9a3 3 0 0 1 4 0 M7 15l8-8",
  Paste: "M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3 M9 3h6v4H9z",
  ArrowPad: "M10 2h4v5l-2 2-2-2z M22 10v4h-5l-2-2 2-2z M14 22h-4v-5l2-2 2 2z M2 14v-4h5l2 2-2 2z",
  Keyboard: "M3 4h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M5 8h1m3 0h1m3 0h1m3 0h1 M6 12h12",
};

export function setKeybarIcon(button, key, keyboardHidden = false) {
  const path = paths[key] + (key === "Keyboard" && !keyboardHidden ? " M8 19l4 3 4-3" : "");
  button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}
