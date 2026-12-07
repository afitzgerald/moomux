const positionKey = "arrowPadOffset";
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const clamp = (value, max) => Math.min(Math.max(0, value), Math.max(0, max));
const keys = [
  ["Backspace", "Backspace", '<path d="M9 5h12v14H9l-7-7z M11 9l6 6m0-6-6 6"/>'],
  ["ArrowUp", "Up Arrow", '<path fill="currentColor" d="m12 5 8 13H4z"/>'],
  ["ClearLine", "Clear Line", '<path d="m4 13 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-7 7H9z M8 9l8 7m-6 5h7m3 0h2"/>'],
  ["ArrowLeft", "Left Arrow", '<path fill="currentColor" d="m5 12 13-8v16z"/>'],
  ["Enter", "Return", '<path d="M21 5v8H4m6-6-6 6 6 6"/>'],
  ["ArrowRight", "Right Arrow", '<path fill="currentColor" d="m19 12-13 8V4z"/>'],
  ["ArrowDown", "Down Arrow", '<path fill="currentColor" d="m12 19-8-13h16z"/>'],
];

export function installArrowPad(row, terminal, { press, repeat, stop }) {
  const trigger = document.createElement("button");
  trigger.dataset.key = "ArrowPad";
  trigger.textContent = "✥";
  trigger.setAttribute("aria-label", "Arrow Pad");
  trigger.setAttribute("aria-expanded", "false");
  row.append(trigger);
  const host = terminal.element.closest("#terminal");
  const pad = document.createElement("div");
  pad.className = "arrow-pad";
  pad.hidden = true;
  pad.setAttribute("role", "group");
  pad.setAttribute("aria-label", "Terminal arrow pad");
  host.append(pad);
  // The pointer handlers own pad gestures. Suppress WebKit's synthesized
  // button focus so a tile tap leaves the terminal's keyboard in place.
  pad.addEventListener("mousedown", event => event.preventDefault());
  for (const type of ["touchstart", "touchend"]) {
    pad.addEventListener(type, event => event.preventDefault(), { passive: false });
  }
  function button(label) {
    const button = document.createElement("button");
    button.setAttribute("aria-label", label);
    pad.append(button);
    return button;
  }
  const grip = button("Move Arrow Pad");
  grip.className = "arrow-pad-grip";
  grip.title = "Drag or use arrow keys to move. Tap or press Enter to reset position.";
  grip.setAttribute("aria-description", grip.title);
  let offset = [0, 0], drag, keyPointer;
  const landscape = matchMedia("(orientation: landscape) and (max-height: 480px)");
  const bottomGap = () => host.clientHeight < 220 ? 4 : 12;
  function base() {
    return [(host.clientWidth - pad.offsetWidth) / 2, host.clientHeight - pad.offsetHeight - bottomGap()];
  }
  function layout() {
    if (pad.hidden) return;
    const height = Math.max(0, host.clientHeight - bottomGap());
    const compact = landscape.matches && document.documentElement.classList.contains("docked-keyboard") && height < 172;
    pad.classList.toggle("compact", compact);
    pad.style.setProperty("--pad-available-height", `${height}px`);
    const scale = Math.min(1, host.clientWidth / 196, height / 220);
    pad.style.setProperty("--pad-scale", scale);
    const [x, y] = base();
    pad.style.left = clamp(x + offset[0], host.clientWidth - pad.offsetWidth) + "px";
    pad.style.top = clamp(y + offset[1], host.clientHeight - pad.offsetHeight) + "px";
  }
  function move(left, top) {
    const [x, y] = base();
    offset = [clamp(left, host.clientWidth - pad.offsetWidth) - x, clamp(top, host.clientHeight - pad.offsetHeight) - y];
    layout();
  }
  function save() {
    try { localStorage.setItem(positionKey, JSON.stringify(offset)); } catch { /* storage may be disabled */ }
  }
  grip.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: pad.offsetLeft, top: pad.offsetTop, moved: false };
  };
  grip.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) > 3) drag.moved = true;
    if (drag.moved) move(drag.left + dx, drag.top + dy);
  };
  grip.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    if (!drag.moved) { offset = [0, 0]; layout(); }
    drag = null;
    save();
  };
  grip.onlostpointercapture = () => { drag = null; };
  grip.onkeydown = event => {
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    move(pad.offsetLeft + 16 * delta[0], pad.offsetTop + 16 * delta[1]);
    save();
  };
  grip.onclick = event => {
    if (event.detail === 0) { offset = [0, 0]; layout(); save(); }
  };
  for (const [key, label, icon] of keys) {
    const tile = button(label);
    tile.dataset.key = key;
    tile.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`;
    tile.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      tile.setPointerCapture(event.pointerId);
      keyPointer = event.pointerId;
      repeat(key);
    };
    tile.onpointermove = event => {
      if (event.pointerId !== keyPointer) return;
      const rect = tile.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) {
        keyPointer = null;
        stop();
      }
    };
    tile.onlostpointercapture = tile.onpointerup = tile.onpointercancel = event => {
      if (event.pointerId === keyPointer) { keyPointer = null; stop(); }
    };
    tile.onclick = event => { if (event.detail === 0) press(key); };
  }
  const observer = new ResizeObserver(layout);
  observer.observe(host);
  function close() {
    keyPointer = null;
    drag = null;
    stop();
    pad.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  return {
    toggle() {
      if (!pad.hidden) { close(); return; }
      try {
        const value = JSON.parse(localStorage.getItem(positionKey));
        if (Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)) offset = value;
      } catch { /* use current position */ }
      pad.hidden = false;
      layout();
      trigger.setAttribute("aria-expanded", "true");
    },
    close,
    dispose() { close(); observer.disconnect(); pad.remove(); },
  };
}
