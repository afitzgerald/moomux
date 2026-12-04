const preference = "terminalFontSize";
const presets = [8, 9, 10, 11, 12, 14, 16];
const clamp = size => Math.min(24, Math.max(6, Math.round(size)));

export function savedPhoneTerminalSize() {
  const value = localStorage.getItem(preference);
  return value?.trim() && Number.isFinite(Number(value)) ? clamp(Number(value)) : 11;
}

// Calibrate xterm's Menlo advance to the Swift pane's 8⅔-point cells at 11 pt.
export const phoneTerminalFont = points => points * (14.4 / 11);

const changed = "phone-terminal-size";
let users = 0;

function updateMenu(size) {
  const select = document.getElementById("phone-terminal-size");
  const choices = [...new Set([...presets, size])].sort((a, b) => a - b);
  select.replaceChildren(...choices.map(n => new Option(`${n} pt`, String(n))));
  select.value = String(size);
}

// Save a size chosen from the menu or by a pinch and tell every live pane.
export function setPhoneTerminalSize(value) {
  const size = clamp(value);
  if (size === savedPhoneTerminalSize()) return;
  localStorage.setItem(preference, String(size));
  updateMenu(size);
  window.dispatchEvent(new CustomEvent(changed, { detail: size }));
}

// The renderer-agnostic Text Size row: `apply(points)` runs for every change.
export function installPhoneTerminalSizeMenu(apply) {
  const select = document.getElementById("phone-terminal-size");
  const listener = event => apply(event.detail);
  window.addEventListener(changed, listener);
  users++;
  select.onchange = () => setPhoneTerminalSize(Number(select.value));
  select.parentElement.hidden = false;
  updateMenu(savedPhoneTerminalSize());
  return () => {
    window.removeEventListener(changed, listener);
    if (--users) return;
    select.onchange = null;
    select.parentElement.hidden = true;
  };
}

export function installPhoneTerminalSize(terminal, fit, surface) {
  let size = savedPhoneTerminalSize();
  function apply(value) {
    const next = clamp(value);
    if (next === size) return;
    size = next;
    terminal.options.fontSize = phoneTerminalFont(size);
    fit.fit();
    updateMenu(size);
  }
  const disposeMenu = installPhoneTerminalSizeMenu(apply);
  function save() { setPhoneTerminalSize(size); }

  const controller = new AbortController();
  const options = { capture: true, passive: false, signal: controller.signal };
  const distance = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  let pinch, draining = false, gesture;
  function consume(event) {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation(); // xterm's one-finger scroll handler must not see a pinch.
  }
  surface.addEventListener("touchstart", event => {
    if (pinch || draining) { consume(event); return; }
    if (event.touches.length !== 2 || !Array.from(event.touches).every(t => surface.contains(t.target)) || terminal.hasSelection() ||
        window.getSelection()?.isCollapsed === false) return;
    const start = distance(event.touches);
    if (!start) return;
    pinch = { start, scale: 1, original: size };
    // Reflow can replace the row/span under either finger. Touch events still
    // target that original node, even after it no longer bubbles to the pane.
    gesture = new AbortController();
    for (const target of new Set(Array.from(event.touches, t => t.target))) {
      const local = { ...options, signal: gesture.signal };
      target.addEventListener("touchmove", move, local);
      target.addEventListener("touchend", finish, local);
      target.addEventListener("touchcancel", finish, local);
    }
    consume(event);
  }, options);
  function move(event) {
    if (!pinch && !draining) return;
    consume(event);
    if (!pinch || event.touches.length !== 2) return;
    const scale = distance(event.touches) / pinch.start;
    const steps = Math.trunc((scale - pinch.scale) * 10);
    if (steps) {
      pinch.scale += steps / 10;
      apply(size + steps);
    }
  }
  surface.addEventListener("touchmove", move, options);
  function finish(event) {
    if (!pinch && !draining) return;
    consume(event);
    if (pinch && event.touches.length >= 2 && event.type !== "touchcancel") return;
    if (pinch) {
      if (event.type === "touchcancel") apply(pinch.original);
      else save();
    }
    pinch = null;
    draining = event.touches.length > 0;
    if (!draining) gesture.abort();
  }
  surface.addEventListener("touchend", finish, options);
  surface.addEventListener("touchcancel", finish, options);
  return () => { gesture?.abort(); controller.abort(); disposeMenu(); };
}
