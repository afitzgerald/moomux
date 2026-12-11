<script setup>
import { computed, onMounted, reactive, ref, watch, watchEffect } from "vue";
import { store } from "../store.js";
import { appearanceSetting, setAppearance } from "../appearance.js";
import { solidChrome, systemSolid } from "../chrome-pref.js";
import { installSidebarResize } from "../mac-sidebar-resize.js";
import { setCollapsed } from "../mac-toolbar.js";
import { autofocusNewSession, mergeRightLinks, settingsHooks as hooks } from "../mac-settings.js";
import { core, load, hiddenModelCount, saveTheme, saveVisibility, savePreference, syncCore } from "../mac-core-settings.js";
import { setFreeQuota, usageAdvice } from "../usage.js";
import { maxDiffTextSize, minDiffTextSize, readDiffPreferences, writeDiffPreference } from "../desktop-diff-preferences.js";
import PairCore from "./PairCore.vue";
import ProjectList from "./ProjectList.vue";

import { desktop, macDesktop, phoneClient, phoneListToolbar } from "../platform.js";
const remember = (key, value) => localStorage.setItem(key, String(value));
const root = document.documentElement;

const usageCommand = ref();
async function copyUsageCommand() {
  try { await navigator.clipboard.writeText(usageCommand.value.textContent); }
  catch {
    const range = document.createRange();
    range.selectNodeContents(usageCommand.value);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
}
const sheet = ref();
const content = ref();
const open = ref(false);
const category = ref("settings-projects-pane");
const connected = computed(() => store.online && !store.switching);
let previousFocus;

// This device's preferences. The Mac sidebar reads them through root styles.
const autofocus = ref(autofocusNewSession());
const mergeRight = ref(mergeRightLinks());
const menuEmoji = ref(localStorage.getItem("showMenuBarEmoji") !== "false");
const colorMode = ref(appearanceSetting());
const glass = ref(solidChrome.level());
const savedFont = localStorage.getItem("listFontFamily") || "";
const font = ref(savedFont);
const families = ref(savedFont ? [savedFont] : []);
const emoji = ref(localStorage.getItem("showProjectEmoji") === "true"); // Off until chosen.
const savedSize = Number(localStorage.getItem("listFontSize"));
const points = ref(Number.isInteger(savedSize) && savedSize >= 9 && savedSize <= 24 ? savedSize : 13);
const side = ref(localStorage.getItem("sidebarOnRight") === "true" ? "right" : "left");
let updateDivider;
if (desktop) {
  watchEffect(() => {
    root.style.setProperty("--list-font-size", `${points.value}px`);
    root.style.setProperty("--list-font-family", font.value ? `"${font.value.replace(/["\\]/g, "\\$&")}", system-ui` : "system-ui");
    root.classList.toggle("hide-project-emoji", !emoji.value);
    root.classList.toggle("sidebar-right", side.value === "right");
    // A compact sidebar on the right opens its shelf towards the workspace (glass-controls sidebar.css).
    document.querySelector("main > aside")?.setAttribute("data-side", side.value === "right" ? "end" : "start");
    updateDivider?.();
  });
  watch([open, connected], ([isOpen, online]) => syncCore(isOpen, online), { immediate: true, flush: "sync" });
}
// The desktop sidebar: icons (glass-controls' compact sidebar) or the full list, whether hovering the
// icons shows the full list, and after how long. Each applies at once and is kept on this device.
function setShelf(on) {
  store.sidebarShelf = on;
  remember("sidebarShelf", on);
}
function setShelfDelay(ms) {
  store.shelfDelayMs = Number(ms);
  remember("sidebarShelfDelay", ms);
}
function step(delta) {
  points.value = Math.max(9, Math.min(24, points.value + delta));
  remember("listFontSize", points.value);
}
function menuEmojiChanged(event) {
  remember("showMenuBarEmoji", event.target.checked);
  hooks.updateWaitingMenuEmoji?.();
}

// The Ghostty config lives behind a native bridge, present in the Mac app only.
const bridge = window.webkit?.messageHandlers?.moomuxGhosttyPreferences;
const ghostty = reactive({ shown: false, paths: [], ignored: [], issue: "" });
async function readGhostty() {
  if (!bridge) return;
  ghostty.shown = true;
  try {
    const { paths, ignored, issue } = await bridge.postMessage("read");
    Object.assign(ghostty, { paths, ignored, issue });
  } catch (error) { ghostty.issue = String(error); }
}
const revealGhostty = () => bridge.postMessage("reveal").catch(error => { ghostty.issue = String(error); });

// Swift's Keyboard section: macOS leaves pop-up menus and switches out of
// the Tab chain unless Full Keyboard Access is on, which reads as a form bug.
const keyboardStatus = ref("");
function openKeyboardSettings() {
  keyboardStatus.value = "";
  window.__TAURI__?.core.invoke("open_keyboard_settings")
    .catch(error => { keyboardStatus.value = String(error); });
}

// The Diff pane edits the same preferences the Changes window reads.
const diff = reactive(readDiffPreferences());
function setDiff(key, value) {
  diff[key] = value;
  writeDiffPreference(key, value);
}

// Tools: the diff tool wherever it can launch on a local worktree; MergeRight where its
// handler is installed (the Mac, or the registered mergeright: handler). Set on every open.
const toolsMerge = ref(false);

function showCategory(id) {
  category.value = id;
  content.value.scrollTop = 0;
  if (id === "settings-terminal-pane") readGhostty();
  if (id === "settings-diff-pane") Object.assign(diff, readDiffPreferences());
}
function openSheet() {
  previousFocus ||= document.activeElement;
  autofocus.value = autofocusNewSession();
  mergeRight.value = mergeRightLinks();
  toolsMerge.value = !!hooks.updateWaitingMenuEmoji || !!hooks.mergeRightInstalled?.();
  store.pane?.hide(true);
  showCategory("settings-projects-pane");
  sheet.value.showModal();
  sheet.value.focus();
  open.value = true;
  hooks.readFamilies?.().then(names => {
    if (!Array.isArray(names)) return;
    families.value = [...new Set([...names, font.value].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }).catch(console.error);
}
function dismiss() {
  sheet.value.close();
  open.value = false;
  if (!document.querySelector("dialog[open]")) {
    store.pane?.hide(false);
    if (previousFocus?.getClientRects().length && previousFocus !== document.body) previousFocus.focus();
    else if (!document.querySelector("#terminal:not([hidden])")) (document.getElementById("mac-workspace-options") || document.getElementById("search")).focus();
  }
  previousFocus = null;
  hooks.onClose();
}
hooks.open = openSheet;

onMounted(() => {
  if (!desktop) return;
  const $ = id => document.getElementById(id);
  updateDivider = installSidebarResize($("sessions").closest("aside"));
  updateDivider();
  $("lens-control").title = "Group by Folder";
  $("archived").closest("label").title = "Show only archived sessions";
  const button = $("settings");
  button.hidden = false;
  button.onpointerdown = () => { previousFocus = document.activeElement; };
  button.onclick = openSheet;
});
</script>

<template>
<dialog id="settings-sheet" ref="sheet" aria-label="Settings" @submit.prevent="dismiss" @cancel.prevent="dismiss">
  <form method="dialog">
    <nav id="settings-categories" aria-label="Settings categories">
      <button type="button" aria-controls="settings-projects-pane" :aria-current="category === 'settings-projects-pane' ? 'true' : null" @click="showCategory('settings-projects-pane')"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 15.5v-11h6l2 2h8v9z"/></svg>Projects</button>
      <button type="button" aria-controls="settings-general-pane" :aria-current="category === 'settings-general-pane' ? 'true' : null" @click="showCategory('settings-general-pane')"><span aria-hidden="true">⚙︎</span>General</button>
      <button type="button" aria-controls="settings-appearance-pane" :aria-current="category === 'settings-appearance-pane' ? 'true' : null" @click="showCategory('settings-appearance-pane')"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="m8 11 7-8c1-1 3 0 2 2l-7 8zM9 13c-1-2-4-2-4 1 0 1-1 2-3 2 3 2 8 1 7-3z"/></svg>Appearance</button>
      <button type="button" aria-controls="settings-terminal-pane" :aria-current="category === 'settings-terminal-pane' ? 'true' : null" @click="showCategory('settings-terminal-pane')"><svg aria-hidden="true" viewBox="0 0 20 20"><rect x="2" y="3" width="16" height="14" rx="2"/><path d="m5 7 3 3-3 3m5 0h4"/></svg>Terminal</button>
      <button type="button" aria-controls="settings-diff-pane" :aria-current="category === 'settings-diff-pane' ? 'true' : null" @click="showCategory('settings-diff-pane')"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M5 2v7M1.5 5.5h7m3 8h7M2 16.5h6"/></svg>Diff</button>
    </nav>
    <div id="settings-content" ref="content">
    <p id="core-settings-status" role="status" :hidden="!core.status">{{ core.status }}</p>
    <button id="retry-core-settings" type="button" :hidden="!core.retry" @click="load()">Reload core settings</button>
    <section id="settings-projects-pane" aria-label="Projects" :hidden="category !== 'settings-projects-pane'">
    <ProjectList v-if="desktop" />
    </section>
    <section id="settings-general-pane" aria-label="General" :hidden="category !== 'settings-general-pane'">
    <PairCore :open="open" :connected="connected" />
    <div class="settings-section" id="usage-settings" :hidden="!desktop"><h3>Agent usage</h3>
      <fieldset aria-label="Agent usage">
        <label class="settings-row">Quota display<select id="quota-display" :value="store.freeQuota ? 'free' : 'used'" @change="setFreeQuota($event.target.value === 'free')"><option value="used">Used</option><option value="free">Free</option></select></label>
        <div class="settings-row" id="usage-advice">{{ usageAdvice.status }}</div>
        <div class="settings-row" id="usage-install" :hidden="!usageAdvice.command"><code id="usage-command" ref="usageCommand">{{ usageAdvice.command }}</code> <button type="button" id="copy-usage-command" @click="copyUsageCommand">Copy</button></div>
      </fieldset>
      <p class="settings-caption">Claude and Codex quota and local token totals, in the toolbar. Codex requires agent-usage 0.1.3 or later.</p>
    </div>
    <div class="settings-section"><h3>Sessions</h3>
    <fieldset aria-label="Sessions">
    <fieldset id="core-session-settings" aria-label="Sessions on this core" :hidden="core.hidden" :disabled="core.disabled">
      <details id="hidden-agents" :open="core.agentsOpen" @toggle="core.agentsOpen = $event.target.open"><summary>Hidden Agents</summary>
        <div id="agent-visibility">
          <label v-for="{ name } in core.agents" :key="`${name}:${core.rev}`">{{ name }}<input type="checkbox" switch :name="name" value="" :checked="!core.cfg.excluded_agents?.includes(name)" @change="saveVisibility($event, 'SetAgentExcluded', { agent: name })"></label>
        </div>
        <p>Turn off an agent to hide it from session pickers on this core. At least one agent must stay visible.</p>
      </details>
      <label title="Turns manual reordering off"><input id="sort-recent" v-model="core.sortRecent" type="checkbox" switch @change="desktop && savePreference('SetSortRecentFirst', $event.target.checked)"> Sort Sessions by Last Opened</label>
      <label v-if="!phoneClient" title="The starting state of the new-session form’s send toggle"><input id="send-first" v-model="core.sendFirst" type="checkbox" switch @change="desktop && savePreference('SetAutoSubmitDefault', $event.target.checked)"> Send First Prompt by Default</label>
      <label v-if="!phoneClient" title="Open a shell beside the agent in new sessions unless the project overrides it"><input id="terminal-pane" v-model="core.terminalPane" type="checkbox" switch @change="desktop && savePreference('SetTerminalPane', $event.target.checked)"> Include a Terminal Pane</label>
      <div id="hidden-models-row" title="Models left out of the model pickers">Hidden Models <span id="hidden-model-count">{{ hiddenModelCount }}</span><button type="button" id="choose-models" :disabled="!core.agents" @click="core.modelsOpen = true">Choose…</button></div>
      <p id="visibility-status" role="status">{{ core.visibilityStatus }}</p>
    </fieldset>
      <label v-if="!phoneClient"><input id="autofocus-new" v-model="autofocus" type="checkbox" switch aria-describedby="autofocus-help" @change="remember('autoFocusNewSession', $event.target.checked)"> Open New Sessions</label>
    </fieldset>
    <p class="settings-caption" id="autofocus-help">Off leaves the sidebar selection where it was.</p></div>
    <div class="settings-section" id="desktop-tools-settings" :hidden="!toolsMerge && !hooks.localDiffTool"><h3>Tools</h3>
    <fieldset aria-label="Tools">
      <label>Diff tool executable<input id="diff-tool-path" placeholder="None" spellcheck="false"></label>
      <label>Diff tool arguments (one per line)<textarea id="diff-tool-args" rows="2" spellcheck="false"></textarea></label>
      <p>Enter an absolute executable path or command name. The selected local worktree is passed as the final argument.</p>
      <label v-if="!phoneClient" :hidden="!toolsMerge"><input id="mergeright-links" v-model="mergeRight" type="checkbox" switch @change="remember('mergeRightLinks', $event.target.checked)"> Open PRs in MergeRight</label>
      <p :hidden="!toolsMerge">Open GitHub pull requests and Asana task links from session details in MergeRight when installed.</p>
    </fieldset></div>
    <div v-if="macDesktop" class="settings-section"><h3>Keyboard</h3><fieldset aria-label="Keyboard"><div class="settings-row settings-row-actions">
      <button id="open-keyboard-settings" type="button" @click="openKeyboardSettings">Open Keyboard settings</button></div></fieldset>
      <p class="settings-caption">Tab skips the pop-up menus and switches until macOS’s Full Keyboard Access is on
      (Keyboard → Keyboard navigation). With it on, Tab reaches them and Space opens a menu or flips a switch.</p>
      <p class="settings-caption" id="keyboard-settings-status" role="status">{{ keyboardStatus }}</p></div>
    </section>
    <section id="settings-appearance-pane" aria-label="Appearance" :hidden="category !== 'settings-appearance-pane'">
    <div class="settings-section"><h3>Appearance</h3>
      <fieldset aria-label="Appearance">
        <label v-if="!phoneClient" class="settings-row">Appearance<select id="app-appearance" v-model="colorMode" aria-label="Appearance" @change="desktop && setAppearance($event.target.value)">
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
        <label class="settings-row" title="How much the glass panels let through">Transparency<select id="mac-chrome-level" v-model="glass" aria-label="Transparency" @change="solidChrome.setLevel(glass)">
          <option value="default">Default</option><option value="tinted">More Opaque</option><option value="solid">Solid</option>
        </select></label>
      </fieldset>
      <p class="settings-caption">System follows this computer’s light or dark setting. This setting applies to this app, and to terminal themes that have a light and a dark variant.</p>
      <p v-if="systemSolid" id="mac-chrome-note" class="settings-caption">Transparency is solid while the system reduces transparency.</p>
    </div>
    <div class="settings-section"><h3>Session List</h3>
      <fieldset aria-label="Session List">
        <label class="settings-row" :hidden="!hooks.readFamilies">Font<select id="list-font-family" v-model="font" aria-label="Font" @change="remember('listFontFamily', $event.target.value)"><option value="">System</option><option v-for="name in families" :key="name" :value="name">{{ name }}</option></select></label>
        <div class="settings-row"><span>Text Size: <output id="list-font-size-value">{{ points }}</output> pt</span>
          <div class="settings-stepper" role="group" aria-label="Text size">
            <button type="button" aria-label="Increase text size" data-size-step="1" :disabled="points === 24" @click="step(1)">⌃</button>
            <button type="button" aria-label="Decrease text size" data-size-step="-1" :disabled="points === 9" @click="step(-1)">⌄</button>
          </div>
        </div>
        <div class="settings-row"><span id="settings-side-label">Side</span>
          <div id="sidebar-side" class="settings-segments" role="radiogroup" aria-labelledby="settings-side-label">
            <label><input v-model="side" type="radio" name="sidebar-position" value="left" @change="remember('sidebarOnRight', 'false')"><span>Left</span></label>
            <label><input v-model="side" type="radio" name="sidebar-position" value="right" @change="remember('sidebarOnRight', 'true')"><span>Right</span></label>
          </div>
        </div>
        <label v-if="!phoneClient" class="settings-row"><input id="list-emoji" v-model="emoji" type="checkbox" switch @change="remember('showProjectEmoji', $event.target.checked)"> Show Project Emoji</label>
        <label v-if="!phoneListToolbar" class="settings-row"><input id="folder-projects" type="checkbox" switch v-model="store.folderProjects" :disabled="store.list.folderProjectsDisabled"> Projects in Folders</label>
      </fieldset>
      <p class="settings-caption">Font and size set the whole sidebar, headers included; Side puts it on either edge of the window. These settings apply to this app. Projects in Folders applies when the list is grouped by folder.</p>
    </div>
    <div v-if="desktop" class="settings-section" id="sidebar-settings"><h3>Sidebar</h3>
      <fieldset aria-label="Sidebar">
        <div class="settings-row"><span id="settings-sidebar-label">Sidebar</span>
          <div id="sidebar-style" class="settings-segments" role="radiogroup" aria-labelledby="settings-sidebar-label">
            <label><input type="radio" name="sidebar-style" :checked="store.sidebarCollapsed" @change="setCollapsed(true)"><span>Icons</span></label>
            <label><input type="radio" name="sidebar-style" :checked="!store.sidebarCollapsed" @change="setCollapsed(false)"><span>Full List</span></label>
          </div>
        </div>
        <label class="settings-row"><input id="sidebar-shelf" type="checkbox" switch :checked="store.sidebarShelf" :disabled="!store.sidebarCollapsed"
          @change="setShelf($event.target.checked)"> Show the Full List on Hover</label>
        <label class="settings-row">Hover Delay<select id="sidebar-shelf-delay" aria-label="Hover Delay" :value="store.shelfDelayMs"
          :disabled="!store.sidebarCollapsed || !store.sidebarShelf" @change="setShelfDelay($event.target.value)">
          <option :value="0">None</option><option :value="150">150 ms</option><option :value="300">300 ms</option><option :value="600">600 ms</option>
        </select></label>
      </fieldset>
      <p class="settings-caption">Icons narrows the sidebar to a column of icons; resting the pointer on it shows the full list over the workspace. The toolbar’s sidebar button switches between the two. These settings apply to this app.</p>
    </div>
    <div class="settings-section" id="menu-bar-settings" :hidden="!macDesktop"><h3>Menu Bar</h3>
      <fieldset aria-label="Menu Bar">
        <label class="settings-row"><input id="menu-bar-emoji" v-model="menuEmoji" type="checkbox" switch @change="menuEmojiChanged"> Show Project Emoji <span class="settings-accessible">in Menu Bar</span></label>
      </fieldset>
      <p class="settings-caption">Separate from the session list’s switch. With it off, each waiting session is shown as project · name.</p>
    </div>
    <div class="settings-section" id="core-theme-settings" :hidden="core.hidden"><h3>Theme</h3>
      <fieldset><label class="settings-row">Theme<select id="core-theme" v-model="core.theme" aria-label="Theme" @change="saveTheme($event.target.value)"><option v-for="name in core.themes" :key="name" :value="name">{{ name }}</option></select></label></fieldset>
      <p class="settings-caption">The session palette is shared with the terminal UI.</p>
    </div>
    </section>
    <section id="settings-terminal-pane" aria-label="Terminal" :hidden="category !== 'settings-terminal-pane'">
      <div class="settings-section"><h3>Terminal renderer</h3>
      <fieldset aria-label="Terminal renderer">
        <label class="settings-row">Renderer<select id="renderer" aria-label="Terminal renderer">
          <option value="web">xterm.js (default)</option><option value="native">Ghostty</option>
        </select></label>
      </fieldset>
      <p class="settings-caption" id="settings-renderer"></p></div>
      <div class="settings-section" id="terminal-colors"><h3>Terminal Colors</h3>
        <p class="settings-caption">Every renderer uses the same colors. They come from the Ghostty config file on the connected computer, so you do not need Ghostty installed or selected. The theme, colors, palette, cursor, minimum contrast and background opacity all apply to xterm.js too. Write <code>theme = light:Name,dark:Name</code> to follow Appearance.</p>
      </div>
      <div class="settings-section" id="ghostty-preferences" :hidden="!ghostty.shown">
        <fieldset aria-label="Ghostty configuration">
          <div class="settings-row"><span>Config</span><span id="ghostty-config-paths" class="settings-value">{{ ghostty.paths.join("\n") || "No Ghostty config found — using built-in defaults" }}</span></div>
          <div class="settings-row" id="ghostty-config-reveal-row" :hidden="!ghostty.paths.length"><button id="ghostty-config-reveal" type="button" @click="revealGhostty">Reveal in Finder</button></div>
          <div class="settings-row" id="ghostty-config-ignored-row" :hidden="!ghostty.ignored.length"><span>Ignored</span>
            <div class="settings-value"><div id="ghostty-config-ignored" class="ghostty-diagnostic">{{ ghostty.ignored.join("\n") }}</div>
              <small>Ghostty rejected these; the rest of the config loaded.</small>
            </div>
          </div>
          <p id="ghostty-config-issue" class="ghostty-diagnostic" role="status" :hidden="!ghostty.issue">{{ ghostty.issue }}</p>
        </fieldset>
        <p class="settings-caption">The Ghostty renderer reads this file on this Mac, for colors and its other settings. When another computer is connected, xterm.js uses that computer’s file. Changes apply after restarting Moomux. Use a Nerd Font to display icons in prompts and status lines.</p>
      </div>
    </section>
    <section id="settings-diff-pane" aria-label="Diff preferences" :hidden="category !== 'settings-diff-pane'">
      <div class="settings-section"><h3>Layout</h3>
        <fieldset aria-label="Diff layout">
          <label class="settings-row">Layout<select id="settings-diff-layout" :value="diff.layout" @change="setDiff('layout', $event.target.value)">
            <option value="unified">Unified</option><option value="split">Side by side</option>
          </select></label>
          <label class="settings-row">Wrap long lines<input id="settings-diff-wrap" type="checkbox" switch :checked="diff.wrap" @change="setDiff('wrap', $event.target.checked)"></label>
        </fieldset>
      </div>
      <div class="settings-section"><h3>Text</h3>
        <fieldset aria-label="Diff text">
          <label class="settings-row">Font size <span class="settings-diff-size"><input id="settings-diff-size" type="range" step="1" aria-label="Diff font size" :min="minDiffTextSize" :max="maxDiffTextSize" :value="diff.codeSize" @input="setDiff('codeSize', Number($event.target.value))">
            <output for="settings-diff-size" id="settings-diff-size-value">{{ diff.codeSize }} pt</output></span></label>
          <pre id="settings-diff-sample" :class="{ 'diff-sample-plain': !diff.highlightsSyntax }" :style="{ fontSize: `${diff.codeSize}px` }"><code><span class="syntax-keyword">let</span> sample = <span class="syntax-string">"the quick brown fox"</span></code></pre>
          <label class="settings-row">Syntax highlighting<input id="settings-diff-syntax" type="checkbox" switch :checked="diff.highlightsSyntax" @change="setDiff('highlightsSyntax', $event.target.checked)"></label>
        </fieldset>
      </div>
      <div class="settings-section"><h3>Contents</h3>
        <fieldset aria-label="Diff contents">
          <label class="settings-row">Show whitespace-only changes<input id="settings-diff-whitespace" type="checkbox" switch :checked="!diff.hideWhitespace" @change="setDiff('hideWhitespace', !$event.target.checked)"></label>
        </fieldset>
      </div>
    </section>
    </div>
    <div class="buttons"><button>Done</button></div>
  </form>
</dialog>
</template>
