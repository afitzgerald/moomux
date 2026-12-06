import "./session-state.css";
import { isDark } from "./appearance.js";

const states = new Map([
  ["working", "working"], ["background", "background shell"], ["needs-input", "needs input"],
  ["parked", "parked"], ["done", "done"], ["unknown", "unknown"],
]);
export const knownState = value => states.has(value) ? value : "unknown";
export const stateLabel = view => view?.label || states.get(knownState(view?.state));

export function stateIcon(state, label) {
  const icon = document.createElement("span");
  icon.className = `agent-state state-${state}`;
  icon.setAttribute("aria-hidden", "true");
  icon.title = label;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#glyph-${state}`);
  svg.append(use);
  icon.append(svg);
  return icon;
}

const systemColors = new Map([["accent", "AccentColor"], ["green", "#34a853"], ["teal", "#188e92"],
  ["orange", "#d47900"], ["secondary", "GrayText"]]);

let palette;
window.addEventListener("moomux-appearance", paintPalette);
export function applyPalette(themes, name) {
  const chosen = themes.find(t => t.name === name) || themes[0];
  palette = chosen?.ansi ? themes[0] : chosen;
  paintPalette();
}
// Settings' theme picker on the Mac and the phones. An older core may serve Config but not
// Themes: the stored name stays. `current` says whether the read that asked is still the latest.
export function showCoreThemes(select, readThemes, selected, current) {
  const show = names => {
    const choices = new Set(names.length ? names : ["default"]);
    choices.add(selected);
    select.replaceChildren(...Array.from(choices, name => new Option(name, name)));
    select.value = selected;
  };
  show([]);
  readThemes().then(themes => {
    if (!current()) return;
    show(themes.map(t => t.name));
    applyPalette(themes, selected);
  });
}
function paintPalette() {
  const dark = isDark();
  for (const key of ["working", "done", "background", "needs_input", "parked", "warn", "danger"]) {
    const entry = palette?.[key];
    const system = systemColors.get(entry?.system);
    const pair = [entry?.light, entry?.dark];
    const property = `--session-${key.replace("_", "-")}`;
    const root = document.documentElement.style;
    if (system) root.setProperty(property, system);
    else if (pair.every(c => /^#[0-9a-f]{6}$/i.test(c))) root.setProperty(property, dark ? entry.dark : entry.light);
    else root.removeProperty(property);
  }
}
