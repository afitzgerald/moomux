// The patch's code size, written by a pinch. Swift keeps it as diffCodeSize (default 12).
const codeSizeKey = "diffCodeSize";
export const clampCode = size => Math.min(28, Math.max(8, Math.round(size)));
export function savedDiffCodeSize() {
  const value = localStorage.getItem(codeSizeKey);
  return value?.trim() && Number.isFinite(Number(value)) ? clampCode(Number(value)) : 12;
}
const pinchable = new WeakSet();
// Two fingers on the container change --diff-code-size; the touch listeners must be non-passive to cancel scrolling.
export function installDiffPinch(container) {
  if (pinchable.has(container)) return;
  pinchable.add(container);
  let size = savedDiffCodeSize(), pinch;
  const apply = next => {
    size = clampCode(next);
    container.style.setProperty("--diff-code-size", `${size}px`);
  };
  apply(size);
  const distance = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const options = { passive: false };
  container.addEventListener("touchstart", event => {
    if (event.touches.length !== 2 || !distance(event.touches)) return;
    pinch = { start: distance(event.touches), scale: 1 };
    event.preventDefault();
  }, options);
  container.addEventListener("touchmove", event => {
    if (!pinch) return;
    event.preventDefault();
    if (event.touches.length !== 2) return;
    // One point per 0.1 of scale, like the terminal pinch.
    const steps = Math.trunc((distance(event.touches) / pinch.start - pinch.scale) * 10);
    if (!steps) return;
    pinch.scale += steps / 10;
    apply(size + steps);
  }, options);
  const finish = event => {
    if (!pinch || event.touches.length >= 2) return;
    pinch = null;
    try { localStorage.setItem(codeSizeKey, String(size)); } catch { /* Keep the live size. */ }
  };
  container.addEventListener("touchend", finish);
  container.addEventListener("touchcancel", finish);
}
