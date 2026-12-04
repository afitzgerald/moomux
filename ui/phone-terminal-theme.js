import palettes from "./ghostty-palettes.json";
import { isDark } from "./appearance.js";

const colors = new Map(Object.entries({
  background: "background", foreground: "foreground", "cursor-color": "cursor",
  "cursor-text": "cursorAccent", "selection-background": "selectionBackground",
  "selection-foreground": "selectionForeground",
}));
const ansi = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];
const fallback = { background: "#1a1b26", foreground: "#c0cbf4", green: "#b4bd68" };

function assignments(text) {
  const entries = [];
  for (const line of text.split("\n")) {
    const match = /^\s*([a-z-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) entries.push([match[1], match[2].replace(/^"(.*)"$/, "$1")]);
  }
  return entries;
}

// Ghostty colors: #rrggbb, #rgb (with or without #) or an X11 name. The page's CSS
// names stand in for X11's; the two lists differ only for gray, green, maroon and purple.
let probe;
function color(value) {
  const hex = /^#?([\da-f]{6}|[\da-f]{3})$/i.exec(value)?.[1];
  if (hex) return `#${hex.length === 3 ? hex.replace(/./g, c => c + c) : hex}`.toLowerCase();
  if (!/^[a-z][a-z\d ]*$/i.test(value)) return null;
  probe ??= document.createElement("canvas").getContext("2d");
  if (!probe) return null;
  probe.fillStyle = "#010203";
  probe.fillStyle = value.replace(/\s+/g, "");
  return probe.fillStyle === "#010203" ? null : probe.fillStyle;
}

const number = (value, min, max) => {
  const n = Number(value);
  return value !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};

function appearance(text, dark) {
  const explicit = assignments(text);
  let name = "";
  for (const [key, value] of explicit) {
    if (key !== "theme") continue;
    const variant = value.split(",").map(s => s.trim()).find(s => s.startsWith(dark ? "dark:" : "light:"));
    name = variant ? variant.slice(variant.indexOf(":") + 1).trim() : value;
  }
  // Ghostty loads the theme as a base, even for explicit settings written
  // *before* the theme directive. Names are static resources, never paths.
  const base = Object.hasOwn(palettes, name) ? assignments(palettes[name]) : [];
  const theme = { ...fallback };
  // Ghostty's defaults: no contrast floor, bold keeps its color, opaque.
  let cursorStyle = "block", cursorBlink = false, minimumContrast = 1, boldIsBright = false, backgroundOpacity = 1;
  for (const [key, value] of [...base, ...explicit]) {
    if (colors.has(key) && color(value)) theme[colors.get(key)] = color(value);
    if (key === "palette") {
      const pair = /^(\d{1,3})\s*=\s*(.+)$/.exec(value);
      const rgb = pair && color(pair[2]);
      if (!rgb || Number(pair[1]) > 255) continue;
      const index = Number(pair[1]);
      if (index < 16) theme[ansi[index]] = rgb;
      else (theme.extendedAnsi ??= [])[index - 16] = rgb;
    }
    if (key === "cursor-style" && ["block", "bar", "underline"].includes(value)) cursorStyle = value;
    if (key === "cursor-style-blink" && /^(true|false)$/.test(value)) cursorBlink = value === "true";
    if (key === "minimum-contrast") minimumContrast = number(value, 1, 21) ?? minimumContrast;
    // Newer Ghostty spells bold-is-bright as `bold-color = bright`.
    if (key === "bold-is-bright" && /^(true|false)$/.test(value)) boldIsBright = value === "true";
    if (key === "bold-color") boldIsBright = value === "bright";
    if (key === "background-opacity") backgroundOpacity = number(value, 0, 1) ?? backgroundOpacity;
  }
  theme.cursor ??= theme.foreground;
  return { theme, cursorStyle, cursorBlink, minimumContrast, boldIsBright, backgroundOpacity };
}

const alpha = opacity => opacity < 1 ? Math.round(opacity * 255).toString(16).padStart(2, "0") : "";

// The same settings in xterm.js's names. An opaque terminal keeps transparency off,
// which leaves xterm.js its faster opaque drawing.
export function xtermOptions({ theme, cursorStyle, cursorBlink, minimumContrast, boldIsBright, backgroundOpacity }) {
  return {
    theme: { ...theme, background: theme.background + alpha(backgroundOpacity) },
    cursorStyle, cursorBlink, minimumContrastRatio: minimumContrast,
    drawBoldTextInBrightColors: boldIsBright, allowTransparency: backgroundOpacity < 1,
  };
}

export function nativePhoneTheme({ theme, cursorStyle, cursorBlink, minimumContrast, boldIsBright, backgroundOpacity }) {
  const lines = [];
  for (const [key, color] of colors) {
    if (theme[color]) lines.push(`${key} = ${theme[color]}`);
  }
  ansi.forEach((color, index) => {
    if (theme[color]) lines.push(`palette = ${index}=${theme[color]}`);
  });
  theme.extendedAnsi?.forEach((color, index) => lines.push(`palette = ${index + 16}=${color}`));
  lines.push(`cursor-style = ${cursorStyle}`, `cursor-style-blink = ${cursorBlink}`,
    `minimum-contrast = ${minimumContrast}`, `bold-is-bright = ${boldIsBright}`, `background-opacity = ${backgroundOpacity}`);
  return lines.join("\n");
}

// One lazy read per connection, for every open terminal: the one on screen and
// those kept behind other sessions. Do not delay Attach. Retry transport failures, not old cores.
export function terminalThemes(read) {
  const terminals = new Map();
  let text = "", loaded = false, pending = false, connected = false, generation = 0, retry;
  const container = () => document.getElementById("terminal");
  function apply() {
    if (!terminals.size) return;
    const options = appearance(text, isDark());
    for (const render of terminals.values()) render(options);
    container().style.backgroundColor = options.theme.background + alpha(options.backgroundOpacity);
  }
  async function load() {
    if (!connected || !terminals.size || loaded || pending) return;
    const connection = generation;
    pending = true;
    try {
      const result = await read();
      if (connection !== generation) return;
      text = typeof result?.ghostty?.text === "string" ? result.ghostty.text : "";
      loaded = true;
      apply();
    } catch (error) {
      if (connection !== generation) return;
      if (/^(?:Error: )?unknown method\b/i.test(String(error))) loaded = true;
      else if (terminals.size) retry = setTimeout(load, 2000);
    } finally {
      if (connection === generation) pending = false;
    }
  }
  window.addEventListener("moomux-appearance", apply);
  return {
    attach(pane, update = options => { pane.options = xtermOptions(options); }) {
      terminals.set(pane, update);
      apply();
      clearTimeout(retry);
      load();
    },
    detach(pane) {
      if (!terminals.delete(pane)) return;
      if (!terminals.size) {
        container().style.removeProperty("background-color");
        clearTimeout(retry);
      }
    },
    disconnect() {
      generation++;
      clearTimeout(retry);
      connected = false;
      loaded = pending = false;
    },
    reconnect() {
      connected = true;
      text = "";
      apply();
      load();
    },
  };
}
