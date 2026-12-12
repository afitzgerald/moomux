import { installTerminalLinkProviders, terminalLinkTarget } from "./mac-terminal-links.js";
import { decodeTerminalText, terminalFileBytes, terminalImageMime } from "./terminal-file.js";

export function iphoneTerminalText({ name, data }) {
  // Quick Look renders these formats even when the underlying bytes are text.
  if (/\.(?:html?|rtf|svg)$/i.test(name)) return null;
  const binary = terminalFileBytes(data);
  if (binary.startsWith("%PDF-") || terminalImageMime(binary)) return null;
  try { return decodeTerminalText(binary); }
  catch { return null; }
}

export function isDevServer(text) {
  try {
    const { protocol, hostname } = new URL(text);
    return ["http:", "https:"].includes(protocol) &&
      (["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(hostname) ||
      [".localhost", ".test", ".local", ".internal"].some(suffix => hostname.endsWith(suffix)));
  } catch { return false; }
}

function strippedPath(path) {
  const pairs = { ")": "(", "]": "[", "}": "{" };
  let value = path;
  while (value) {
    const last = value.at(-1);
    if (Object.hasOwn(pairs, last)) {
      if (value.split(last).length <= value.split(pairs[last]).length) break;
    } else if (!".,;:!?'\"`".includes(last)) break;
    value = value.slice(0, -1);
  }
  return value && value !== path && terminalLinkTarget(value)?.path;
}

export async function activatePhoneTerminalLink(text, { current, read, present, notice }) {
  const link = terminalLinkTarget(text);
  if (!link || !current()) return;
  try {
    if (link.url) return await present({ web: { url: link.url } });
    let file;
    try { file = await read(link.path); }
    catch (original) {
      const alternative = strippedPath(link.path);
      if (!alternative || !current()) throw original;
      try { file = await read(alternative); } catch { throw original; }
    }
    if (!current()) return;
    if (file?.truncated || (file?.data != null && typeof file.data !== "string")) {
      throw Error("Incomplete file reply.");
    }
    if (typeof file?.path !== "string" || !file.path) throw Error("Core returned no resolved filename.");
    await present({ file: { name: file.path.split("/").at(-1), data: file.data ?? "" } });
  } catch (error) { if (current()) notice(String(error)); }
}

export function installPhoneTerminalLinks(terminal, { capture, ...options }) {
  const screen = terminal.element.querySelector(".xterm-screen");
  let hovered, touch, pending, previous, latest = 0;
  installTerminalLinkProviders(terminal, {
    activate() {}, // Never also follow the compatibility mouse click.
    hover(_, text, resolve) { hovered = resolve ?? (() => text); },
    leave() { hovered = null; },
  }, true);
  function cancel() {
    clearTimeout(pending);
    pending = null;
    touch = null;
    latest++;
  }
  const selected = () => terminal.hasSelection() || window.getSelection()?.isCollapsed === false;
  // Only probe the renderer after a short stationary one-finger gesture.
  // The non-bubbling hover reaches xterm's OSC 8/implicit linkifier but not
  // its outer element's terminal mouse-reporting handler.
  const events = { capture: true, passive: false };
  terminal.element.addEventListener("touchstart", event => {
    const finger = event.touches[0];
    const secondTap = pending != null && Math.hypot(finger.clientX - previous.x, finger.clientY - previous.y) < 16;
    cancel();
    if (selected() || event.touches.length !== 1) return;
    touch = { x: finger.clientX, y: finger.clientY, at: performance.now(), secondTap };
  }, events);
  terminal.element.addEventListener("touchmove", event => {
    if (touch && Math.hypot(event.touches[0].clientX - touch.x, event.touches[0].clientY - touch.y) > 8) cancel();
  }, events);
  terminal.element.addEventListener("touchcancel", cancel, events);
  terminal.element.addEventListener("touchend", event => {
    const start = touch;
    touch = null;
    if (!start || event.touches.length || selected() || performance.now() - start.at > 450) return;
    const { clientX, clientY } = event.changedTouches[0];
    const rect = screen.getBoundingClientRect();
    if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom ||
        Math.hypot(clientX - start.x, clientY - start.y) > 8) return;
    screen.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY }));
    const text = hovered?.();
    if (!text) {
      // With tmux `mouse on`, a lone tap clicks the cell under the finger, which
      // selects that pane. Wait out the double-tap window so a double tap stays
      // a word selection and never clicks.
      if (start.secondTap || terminal.modes.mouseTrackingMode === "none") return;
      const ticket = latest;
      const current = capture();
      previous = start;
      pending = setTimeout(() => {
        pending = null;
        if (latest !== ticket || !current() || selected()) return;
        for (const type of ["mousedown", "mouseup"]) {
          screen.dispatchEvent(new MouseEvent(type, {
            clientX, clientY, button: 0, buttons: type === "mousedown" ? 1 : 0, bubbles: true, cancelable: true,
          }));
        }
      }, 300);
      return;
    }
    if (start.secondTap) {
      if (terminal.modes.mouseTrackingMode !== "none") event.preventDefault();
      return;
    }
    event.preventDefault(); // No compatibility mouse press/release into the PTY.
    if (!terminalLinkTarget(text)) return;
    const ticket = latest;
    const current = capture();
    previous = start;
    pending = setTimeout(() => {
      pending = null;
      void activatePhoneTerminalLink(text, { ...options, current: () => latest === ticket && current() && !selected() });
    }, 300);
  }, events);
  return cancel;
}
