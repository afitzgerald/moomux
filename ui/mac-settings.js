import "./mac-settings.css";
import "./mac-sidebar-filters.css";
import { installSidebarResize } from "./mac-sidebar-resize.js";
import { appearanceSetting, setAppearance } from "./appearance.js";
import { maxDiffTextSize, minDiffTextSize, readDiffPreferences, writeDiffPreference } from "./desktop-diff-preferences.js";

const $ = id => document.getElementById(id);
export const autofocusNewSession = () => localStorage.getItem("autoFocusNewSession") !== "false";
export const mergeRightLinks = () => localStorage.getItem("mergeRightLinks") === "true";

function installGhosttyPreferences() {
  const bridge = window.webkit?.messageHandlers?.moomuxGhosttyPreferences;
  if (!bridge) return () => {};
  const group = $("ghostty-preferences");
  const reveal = $("ghostty-config-reveal");
  const issue = $("ghostty-config-issue");
  function showIssue(message) {
    issue.textContent = message;
    issue.hidden = !message;
  }
  reveal.onclick = () => bridge.postMessage("reveal").catch(error => showIssue(String(error)));
  return async () => {
    group.hidden = false;
    try {
      const { paths, ignored, issue } = await bridge.postMessage("read");
      $("ghostty-config-paths").textContent = paths.join("\n") || "No Ghostty config found — using built-in defaults";
      $("ghostty-config-reveal-row").hidden = !paths.length;
      $("ghostty-config-ignored").textContent = ignored.join("\n");
      $("ghostty-config-ignored-row").hidden = !ignored.length;
      showIssue(issue);
    } catch (error) { showIssue(String(error)); }
  };
}

function installDiffPreferences() {
  const layout = $("settings-diff-layout");
  const wrap = $("settings-diff-wrap");
  const size = $("settings-diff-size");
  const syntax = $("settings-diff-syntax");
  const whitespace = $("settings-diff-whitespace");
  const sample = $("settings-diff-sample");
  size.min = String(minDiffTextSize);
  size.max = String(maxDiffTextSize);
  function updateSample() {
    $("settings-diff-size-value").value = `${size.value} pt`;
    sample.style.fontSize = `${size.value}px`;
    sample.classList.toggle("diff-sample-plain", !syntax.checked);
  }
  layout.onchange = () => writeDiffPreference("layout", layout.value);
  wrap.onchange = () => writeDiffPreference("wrap", wrap.checked);
  whitespace.onchange = () => writeDiffPreference("hideWhitespace", !whitespace.checked);
  syntax.onchange = () => { writeDiffPreference("highlightsSyntax", syntax.checked); updateSample(); };
  size.oninput = () => { writeDiffPreference("codeSize", Number(size.value)); updateSample(); };
  return () => {
    const preferences = readDiffPreferences();
    layout.value = preferences.layout;
    wrap.checked = preferences.wrap;
    size.value = String(preferences.codeSize);
    syntax.checked = preferences.highlightsSyntax;
    whitespace.checked = !preferences.hideWhitespace;
    updateSample();
  };
}

export function installDesktopSettings(hideSurface, onClose, readFamilies, updateCoreSettings, updateWaitingMenuEmoji, localDiffTool, mergeRightInstalled) {
  const sheet = $("settings-sheet");
  const categories = [...$("settings-categories").querySelectorAll("button")];
  const updateGhosttyPreferences = installGhosttyPreferences();
  const updateDiffPreferences = installDiffPreferences();
  function showCategory(selected) {
    for (const button of categories) {
      $(button.getAttribute("aria-controls")).hidden = button !== selected;
      if (button === selected) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    $("settings-content").scrollTop = 0;
    if (selected.getAttribute("aria-controls") === "settings-terminal-pane") updateGhosttyPreferences();
    if (selected.getAttribute("aria-controls") === "settings-diff-pane") updateDiffPreferences();
  }
  for (const button of categories) button.onclick = () => showCategory(button);
  const autofocus = $("autofocus-new");
  const mergeRight = $("mergeright-links");
  const size = $("list-font-size-value");
  const sizeSteps = [...sheet.querySelectorAll("[data-size-step]")];
  const font = $("list-font-family");
  const emoji = $("list-emoji");
  const menuEmoji = $("menu-bar-emoji");
  font.closest("label").hidden = !readFamilies;
  $("menu-bar-settings").hidden = !updateWaitingMenuEmoji;
  // Tools: the diff tool wherever it can launch on a local worktree; MergeRight where its
  // handler is installed (the Mac, or the registered mergeright: handler). Set on every open.
  const showTools = () => {
    const merge = !!updateWaitingMenuEmoji || !!mergeRightInstalled?.();
    $("desktop-tools-settings").hidden = !merge && !localDiffTool;
    mergeRight.closest("label").hidden = !merge;
    mergeRight.closest("label").nextElementSibling.hidden = !merge;
  };
  menuEmoji.checked = localStorage.getItem("showMenuBarEmoji") !== "false";
  menuEmoji.onchange = () => {
    localStorage.setItem("showMenuBarEmoji", String(menuEmoji.checked));
    updateWaitingMenuEmoji?.();
  };
  const settings = $("settings");
  const sides = [...$("sidebar-side").querySelectorAll("input")];
  const root = document.documentElement;
  $("lens-control").title = "Group by Folder";
  $("archived").closest("label").title = "Show only archived sessions";
  const updateDivider = installSidebarResize($("sessions").closest("aside"));
  const savedFont = localStorage.getItem("listFontFamily") || "";
  if (savedFont) font.add(new Option(savedFont, savedFont));
  font.value = savedFont;
  emoji.checked = localStorage.getItem("showProjectEmoji") === "true"; // Off until chosen.
  const savedSize = Number(localStorage.getItem("listFontSize"));
  let points = Number.isInteger(savedSize) && savedSize >= 9 && savedSize <= 24 ? savedSize : 13;
  let onRight = localStorage.getItem("sidebarOnRight") === "true";
  function applyAppearance() {
    size.value = String(points);
    sizeSteps.forEach(step => { step.disabled = Number(step.dataset.sizeStep) < 0 ? points === 9 : points === 24; });
    sides[onRight ? 1 : 0].checked = true;
    root.style.setProperty("--list-font-size", `${points}px`);
    root.style.setProperty("--list-font-family", font.value ? `"${font.value.replace(/["\\]/g, "\\$&")}", system-ui` : "system-ui");
    root.classList.toggle("hide-project-emoji", !emoji.checked);
    root.classList.toggle("sidebar-right", onRight);
    updateDivider();
  }
  applyAppearance();
  const colorMode = $("app-appearance");
  colorMode.value = appearanceSetting();
  colorMode.onchange = () => setAppearance(colorMode.value);
  font.onchange = () => {
    localStorage.setItem("listFontFamily", font.value);
    applyAppearance();
  };
  emoji.onchange = () => {
    localStorage.setItem("showProjectEmoji", String(emoji.checked));
    applyAppearance();
  };
  for (const step of sizeSteps) step.onclick = () => {
    points = Math.max(9, Math.min(24, points + Number(step.dataset.sizeStep)));
    localStorage.setItem("listFontSize", String(points));
    applyAppearance();
  };
  for (const side of sides) side.onchange = () => {
    onRight = side.value === "right";
    localStorage.setItem("sidebarOnRight", String(onRight));
    applyAppearance();
  };
  // Swift's Keyboard section: macOS leaves pop-up menus and switches out of
  // the Tab chain unless Full Keyboard Access is on, which reads as a form bug.
  if (document.documentElement.classList.contains("mac-desktop")) {
    const section = document.createElement("div");
    section.className = "settings-section";
    section.innerHTML = `<h3>Keyboard</h3><fieldset aria-label="Keyboard"><div class="settings-row settings-row-actions">
      <button id="open-keyboard-settings" type="button">Open Keyboard settings</button></div></fieldset>
      <p class="settings-caption">Tab skips the pop-up menus and switches until macOS’s Full Keyboard Access is on
      (Keyboard → Keyboard navigation). With it on, Tab reaches them and Space opens a menu or flips a switch.</p>
      <p class="settings-caption" id="keyboard-settings-status" role="status"></p>`;
    $("settings-general-pane").append(section);
    $("open-keyboard-settings").onclick = () => {
      $("keyboard-settings-status").textContent = "";
      window.__TAURI__?.core.invoke("open_keyboard_settings")
        .catch(error => { $("keyboard-settings-status").textContent = String(error); });
    };
  }
  let previousFocus;
  settings.hidden = false;
  settings.onpointerdown = () => { previousFocus = document.activeElement; };
  function open() {
    previousFocus ||= document.activeElement;
    autofocus.checked = autofocusNewSession();
    mergeRight.checked = mergeRightLinks();
    showTools();
    hideSurface(true);
    showCategory(categories[0]);
    sheet.showModal();
    sheet.focus();
    updateCoreSettings();
    readFamilies?.().then(names => {
      if (!Array.isArray(names)) return;
      const selected = font.value;
      const families = [...new Set([...names, selected].filter(Boolean))].sort((a, b) => a.localeCompare(b));
      font.replaceChildren(new Option("System", ""), ...families.map(name => new Option(name, name)));
      font.value = selected;
    }).catch(console.error);
  }
  settings.onclick = open;
  autofocus.onchange = () => localStorage.setItem("autoFocusNewSession", String(autofocus.checked));
  mergeRight.onchange = () => localStorage.setItem("mergeRightLinks", String(mergeRight.checked));
  function dismiss(event) {
    event.preventDefault();
    sheet.close();
    updateCoreSettings();
    if (!document.querySelector("dialog[open]")) {
      hideSurface(false);
      if (previousFocus?.getClientRects().length && previousFocus !== document.body) previousFocus.focus();
      else if (!document.querySelector("#terminal:not([hidden])")) ($("mac-workspace-options") || $("search")).focus();
    }
    previousFocus = null;
    onClose();
  }
  sheet.addEventListener("submit", dismiss);
  sheet.addEventListener("cancel", dismiss);
  return open;
}
