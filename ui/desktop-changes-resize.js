// As in the workspace sidebar, pointer capture keeps dragging active when
// the cursor outruns the narrow divider.
export function installChangesResize(body, afterResize) {
  function attach(grip, pane, { axis, key, min, max, measure, position, set, arrows }) {
    const size = () => Math.round(pane.getBoundingClientRect()[axis]);
    const maximum = () => Math.max(min, max(body[measure]));
    const bounded = value => Math.max(min, Math.min(maximum(), value));
    const saved = Number(localStorage.getItem(key));
    if (saved >= min) set(saved);

    function update() {
      if (!grip.getClientRects().length) return;
      const current = size();
      grip.setAttribute("aria-valuenow", String(current));
      grip.setAttribute("aria-valuetext", `${current} points`);
      grip.setAttribute("aria-valuemin", String(min));
      grip.setAttribute("aria-valuemax", String(maximum()));
    }

    let drag;
    grip.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      drag = { id: event.pointerId, start: event[position], size: size() };
      grip.setPointerCapture(drag.id);
      grip.dataset.dragging = "";
      grip.focus({ preventScroll: true });
      event.preventDefault();
    };
    grip.onpointermove = event => {
      if (drag?.id !== event.pointerId || event[position] === drag.start && drag.value === undefined) return;
      drag.value = bounded(drag.size + event[position] - drag.start);
      set(drag.value);
      update();
    };
    grip.onlostpointercapture = () => {
      if (!drag) return;
      if (drag.value !== undefined) {
        localStorage.setItem(key, String(drag.value));
        afterResize();
      }
      delete grip.dataset.dragging;
      drag = undefined;
    };
    grip.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let value;
      switch (event.key) {
        case arrows[0]: value = size() - 10; break;
        case arrows[1]: value = size() + 10; break;
        case "Home": value = min; break;
        case "End": value = maximum(); break;
        default: return;
      }
      event.preventDefault();
      value = bounded(value);
      set(value);
      localStorage.setItem(key, String(value));
      update();
      afterResize();
    };
    const observer = new ResizeObserver(update);
    observer.observe(body);
    observer.observe(pane);
  }

  attach(body.querySelector("[data-files-divider]"), body.querySelector(".changes-sidebar"), {
    axis: "width", key: "desktopDiffFileListWidth", min: 128, max: width => Math.min(640, width - 150),
    measure: "clientWidth", position: "clientX", arrows: ["ArrowLeft", "ArrowRight"],
    set: width => body.style.setProperty("--changes-files-width", `${width}px`),
  });
  attach(body.querySelector("[data-history-divider]"), body.querySelector("[data-commit-section]"), {
    axis: "height", key: "desktopDiffHistoryHeight", min: 90, max: height => Math.min(720, height - 138),
    measure: "clientHeight", position: "clientY", arrows: ["ArrowUp", "ArrowDown"],
    set: height => body.style.setProperty("--changes-history-track",
      `clamp(90px, ${height}px, max(90px, calc(100% - 138px)))`),
  });
}
