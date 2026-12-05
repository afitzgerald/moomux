import "./phone-selection.css";

// Keep selection in xterm's buffer, not in a DOM range over recycled rows.
// Offsets are terminal cells (including the second cell of wide characters).
export function installPhoneSelection(surface, terminal, capturePane, cancelLinks, notice) {
  const screen = terminal.element.querySelector(".xterm-screen");
  const controls = document.createElement("div");
  controls.className = "phone-selection";
  controls.hidden = true;
  controls.innerHTML = `<div class="selection-menu"><button type="button">Copy</button><button type="button">Done</button></div>
    <span class="selection-grip" data-side="start" aria-hidden="true"></span>
    <span class="selection-grip" data-side="end" aria-hidden="true"></span>`;
  surface.append(controls);
  const [copy, done] = controls.querySelectorAll("button");
  const grips = controls.querySelectorAll(".selection-grip");
  const ac = new AbortController();
  const events = { capture:true, passive:false, signal:ac.signal };
  // Clicking Copy or Done must not focus a button we're about to hide.
  controls.addEventListener("mousedown", event => {
    if (event.target.closest("button")) event.preventDefault();
  }, { signal: ac.signal });
  let range, touch, previous, timer;
  // Mobile engines can synthesize a mouse press during a hold, before
  // touchend has a chance to cancel the compatibility click. Leave actual
  // pointer selection and the link recognizer's non-bubbling probe alone.
  for (const type of ["mousedown","mouseup","mousemove"]) {
    surface.addEventListener(type, e => {
      if (e.bubbles && screen.contains(e.target) && (range || terminal.modes.mouseTrackingMode !== "none") &&
          (touch || e.sourceCapabilities?.firesTouchEvents)) {
        e.stopPropagation();
        e.preventDefault();
      }
    },events);
  }
  function stop() { clearTimeout(timer); touch = null; }
  function reset() {
    stop();
    previous = null;
    if (range) terminal.clearSelection();
    range = null;
    controls.hidden = true;
  }
  function metrics() {
    const rect = screen.getBoundingClientRect();
    return {rect, w:rect.width / terminal.cols, h:rect.height / terminal.rows};
  }
  function point(x,y) {
    const {rect,w,h} = metrics();
    const col = Math.min(terminal.cols-1, Math.max(0, Math.floor((x-rect.left)/w)));
    const row = Math.min(terminal.rows-1, Math.max(0, Math.floor((y-rect.top)/h))) + terminal.buffer.active.viewportY;
    return row * terminal.cols + col;
  }
  function cell(index) {
    return terminal.buffer.active.getLine(Math.floor(index/terminal.cols))?.getCell(index % terminal.cols);
  }
  function leading(i) { return cell(i)?.getWidth() === 0 ? i-1 : i; }
  function trailing(i) { return leading(i) + (cell(leading(i))?.getWidth() || 1); }
  function draw(start,end,current) {
    range = {start,end,current};
    terminal.select(start % terminal.cols, Math.floor(start/terminal.cols), end-start);
    controls.hidden = false;
    const {rect,w,h} = metrics(), parent = surface.getBoundingClientRect();
    for (const grip of grips) {
      const first = grip.dataset.side === "start";
      const i = first ? start : end-1;
      const x = rect.left + (i % terminal.cols + (first ? 0 : 1))*w;
      // Leave the leading navigation edge unobstructed even for column zero.
      grip.style.left = `${Math.max(44, Math.min(parent.right-14,x)) - parent.left}px`;
      grip.style.top = `${rect.top-parent.top + (Math.floor(i/terminal.cols)-terminal.buffer.active.viewportY+1)*h}px`;
    }
  }
  function selectAt(i, row, current) {
    const left = Math.floor(i/terminal.cols)*terminal.cols, right = left+terminal.cols;
    let start = leading(i), end = trailing(i);
    if (row) { start = left; end = right; }
    else {
      const word = n => /[\p{L}\p{N}_]/u.test(cell(n)?.getChars() || "");
      if (word(start)) {
        while (start > left && word(leading(start-1))) start = leading(start-1);
        while (end < right && word(end)) end = trailing(end);
      }
    }
    cancelLinks();
    draw(start,end,current);
  }
  copy.onclick = async () => {
    const original = range;
    if (!original?.current()) return reset();
    try {
      // Android's WebView refuses clipboard writes outside a user gesture; the app writes it.
      const android = window.moomuxAndroidClipboard;
      if (android) android.postMessage(terminal.getSelection());
      else await navigator.clipboard.writeText(terminal.getSelection());
      if (original === range) reset();
    } catch { if (original === range && original.current()) notice("Could not copy the terminal selection."); }
  };
  done.onclick = reset;
  surface.addEventListener("touchstart", e => {
    stop();
    const f = e.touches[0];
    if (e.touches.length !== 1 || f.clientX <= 30 || surface.inert || f.touchType === "stylus") { previous = null; return; }
    const grip = e.target.closest(".selection-grip");
    if (!grip && !screen.contains(e.target)) return;
    const current = capturePane();
    if (!current() || window.getSelection()?.isCollapsed === false || (!range && terminal.hasSelection())) return;
    const i = point(f.clientX,f.clientY);
    touch = {x:f.clientX,y:f.clientY,i,current,id:f.identifier,at:e.timeStamp,side:grip?.dataset.side};
    if (grip && range) {
      touch.anchor = touch.side === "start" ? range.start : range.end-1;
      e.preventDefault();
      return;
    }
    if (range && (i < range.start || i >= range.end)) {
      terminal.clearSelection(); range = null; controls.hidden = true;
    }
    timer = setTimeout(() => {
      if (!touch?.current()) return;
      previous = null;
      selectAt(i,false,current);
      touch.held = true;
    },500);
  },events);
  surface.addEventListener("touchmove", e => {
    if (!touch) return;
    const f = e.touches[0];
    if (e.touches.length !== 1 || f.identifier !== touch.id || !touch.current()) return stop();
    if (touch.side && range) {
      e.preventDefault();
      const {w,h} = metrics();
      const first = terminal.buffer.active.viewportY;
      const col = Math.max(0, Math.min(terminal.cols-1, touch.anchor % terminal.cols + Math.round((f.clientX-touch.x)/w)));
      const row = Math.max(first, Math.min(first + terminal.rows-1, Math.floor(touch.anchor/terminal.cols) + Math.round((f.clientY-touch.y)/h)));
      const i = row*terminal.cols + col;
      if (touch.side === "start") draw(Math.min(leading(i),leading(range.end-1)),range.end,touch.current);
      else draw(range.start,Math.max(trailing(i),trailing(range.start)),touch.current);
    } else if (Math.hypot(f.clientX-touch.x,f.clientY-touch.y)>8) { previous = null; stop(); }
  },events);
  surface.addEventListener("touchend", e => {
    const tap = touch;
    stop();
    if (!tap || !tap.current() || e.touches.length || e.changedTouches[0]?.identifier !== tap.id) return;
    if (tap.side || tap.held) { e.preventDefault(); return; }
    const f = e.changedTouches[0];
    if (Math.hypot(f.clientX-tap.x,f.clientY-tap.y)>8 || e.timeStamp-tap.at>500) return;
    // Even the *first* tap of a double tap must not become a tmux mouse click.
    if (terminal.modes.mouseTrackingMode !== "none") e.preventDefault();
    const repeat = previous && tap.at-previous.at < 300 && Math.hypot(tap.x-previous.x,tap.y-previous.y)<16;
    const count = repeat ? previous.count+1 : 1;
    previous = count < 3 ? {...tap,at:e.timeStamp,count} : null;
    if (count >= 2) {
      e.preventDefault();
      selectAt(tap.i,count === 3,tap.current);
    }
  },events);
  surface.addEventListener("touchcancel", () => { stop(); previous = null; },events);
  surface.addEventListener("contextmenu", e => { if (touch && !touch.side) e.preventDefault(); },events);
  const subscriptions = [terminal.onResize(reset),terminal.onScroll(reset),terminal.buffer.onBufferChange(reset)];
  return { reset, dispose() { reset(); ac.abort(); subscriptions.forEach(s => s.dispose()); controls.remove(); } };
}
