export const curve = "cubic-bezier(.22, 1, .36, 1)";
export const still = matchMedia("(prefers-reduced-motion: reduce)");

// A line over the message box takes its room from the chat, or gives it back, as it fades: from where it is now, so one
// that turns around does not jump. `margin` is what is left below a closed one.
export function slideLine(el, open, done, margin = "0px") {
  const now = () => { const { height, marginBottom, opacity } = getComputedStyle(el); return { height, minHeight: height, marginBottom, opacity }; };
  const shut = { height: "0px", minHeight: "0px", marginBottom: margin, opacity: 0 };
  const [running] = el.getAnimations(), from = running || !open ? now() : shut;
  running?.cancel();
  el.style.overflow = "";
  if (still.matches) return done();
  const to = open ? now() : shut;
  el.style.overflow = "clip";
  el.animate([from, to], { duration: 220, easing: curve }).onfinish = () => { el.style.overflow = ""; done(); };
}
