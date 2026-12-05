export const defaultDiffTextSize = 12;
export const minDiffTextSize = 8;
export const maxDiffTextSize = 28;

const keys = {
  layout: "desktopDiffLayout",
  wrap: "desktopDiffWrapLines",
  codeSize: "desktopDiffCodeSize",
  highlightsSyntax: "desktopDiffHighlightSyntax",
  hideWhitespace: "hidesWhitespaceChanges",
};

export function readDiffPreferences() {
  const read = key => localStorage.getItem(keys[key]);
  const size = Number(read("codeSize"));
  return {
    layout: read("layout") === "unified" ? "unified" : "split",
    wrap: read("wrap") === "true",
    codeSize: Number.isInteger(size) && size >= minDiffTextSize && size <= maxDiffTextSize ? size : defaultDiffTextSize,
    highlightsSyntax: read("highlightsSyntax") !== "false",
    hideWhitespace: read("hideWhitespace") === "true",
  };
}

export function writeDiffPreference(key, value) {
  localStorage.setItem(keys[key], String(value));
}
