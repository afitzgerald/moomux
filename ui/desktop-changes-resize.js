import { bindSeparator } from "glass-controls";

// A drag saves its size when it ends; a key press saves at once.
export function installChangesResize(body, afterResize) {
  function attach(grip, pane, { axis, key, min, max, measure, set }) {
    const saved = Number(localStorage.getItem(key));
    if (saved >= min) set(saved);
    const save = value => {
      localStorage.setItem(key, String(value));
      afterResize();
    };
    const size = () => Math.round(pane.getBoundingClientRect()[axis === "x" ? "width" : "height"]);
    let drag;
    const sync = bindSeparator(grip, {
      get: size,
      set: value => {
        set(value);
        if (drag) drag.value = value;
        else save(value);
      },
      min, max: () => max(body[measure]), axis,
      valueText: value => `${value} points`,
      onStart: () => { drag = { start: size() }; },
      onEnd: cancelled => {
        const { start, value } = drag;
        drag = undefined;
        if (value === undefined || value === start) return;
        if (cancelled) set(start);
        else save(value);
      },
    });
    const observer = new ResizeObserver(() => { if (grip.getClientRects().length) sync(); });
    observer.observe(body);
    observer.observe(pane);
  }

  attach(body.querySelector("[data-files-divider]"), body.querySelector(".changes-sidebar"), {
    axis: "x", key: "desktopDiffFileListWidth", min: 128, max: width => Math.min(640, width - 150),
    measure: "clientWidth",
    set: width => body.style.setProperty("--changes-files-width", `${width}px`),
  });
  attach(body.querySelector("[data-history-divider]"), body.querySelector("[data-commit-section]"), {
    axis: "y", key: "desktopDiffHistoryHeight", min: 90, max: height => Math.min(720, height - 138),
    measure: "clientHeight",
    set: height => body.style.setProperty("--changes-history-track",
      `clamp(90px, ${height}px, max(90px, calc(100% - 138px)))`),
  });
}
