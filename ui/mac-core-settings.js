import { reactive, computed, nextTick } from "vue";
import { store } from "./store.js";
import { settingsHooks as hooks } from "./mac-settings.js";

// Core preferences belong to the selected computer, including when it is remote.
// Re-read Config after a write: a lost reply does not prove the write failed.
// The Settings sheet and the hidden-models and project sheets all read this state.
export const core = reactive({
  hidden: true,              // the core-backed controls wait for Config
  disabled: false,           // a read or write is in flight
  status: "", retry: false,
  sortRecent: false, sendFirst: false, terminalPane: false,
  themes: [], theme: "default",
  cfg: null,                 // the core's Config; null while none is loaded
  projectEmoji: {},
  agents: null,              // AgentOptions rows, once read
  visibilityStatus: "",
  rev: 0,                    // bumped when checkboxes must be rebuilt from Config
  agentsOpen: false, modelsOpen: false,
  selectedProject: "", projectBusy: false, projectStatus: "",
  projectMode: "",           // set to "add", "edit" or "remove" to open ProjectSheet
});

export const call = (method, args) => store.dispatch(method, args);
let currentState, generation = 0, write, appearance, config, optionsRequest, restoreFocus;

export const projectNames = computed(() => core.cfg ? hooks.orderedProjectNames(core.cfg) : []);
export const hiddenModelCount = computed(() => {
  if (!core.agents || !core.cfg) return "";
  const excluded = core.cfg.excluded_models || {};
  const count = core.agents.filter(a => a.name !== "opencode")
    .flatMap(a => (a.models || []).filter(id => id !== "default" && excluded[a.name]?.includes(id))).length
    + new Set((excluded.opencode || []).filter(id => id !== "default")).size;
  return count || "none";
});

function setConfig(cfg, emoji = {}) {
  core.cfg = cfg;
  core.projectEmoji = emoji;
  if (!projectNames.value.includes(core.selectedProject)) core.selectedProject = "";
}

// The phone Settings reads the same project list.
export const showProjectConfig = setConfig;

function showThemes(names, selected) {
  core.themes = [...new Set([...(names.length ? names : ["default"]), selected])];
  core.theme = selected;
}

function message(text) {
  core.status = text;
  if (core.disabled || !restoreFocus) return;
  const { name, value } = restoreFocus;
  restoreFocus = null;
  nextTick(() => {
    const group = document.getElementById(core.modelsOpen ? "model-visibility" : "agent-visibility");
    const sheet = document.getElementById("settings-sheet");
    if (![document.body, sheet, document.getElementById("hidden-models-sheet")].includes(document.activeElement)) return;
    [...group.querySelectorAll("input")].find(input => input.name === name && input.value === value)
      ?.focus({ preventScroll: true });
  });
}

function resetVisibility() {
  optionsRequest = config = restoreFocus = null;
  core.agents = null;
  core.modelsOpen = core.agentsOpen = false;
  core.visibilityStatus = "";
}

async function updateVisibility(cfg) {
  config = cfg;
  if (core.agents) {
    core.rev++;
    return;
  }
  const request = optionsRequest ??= call("AgentOptions");
  try {
    const table = await request;
    if (optionsRequest !== request || config !== cfg) return;
    core.agents = table.agents?.length ? table.agents : [{ name: "claude" }];
    core.visibilityStatus = "";
    core.rev++;
  } catch (error) {
    if (optionsRequest !== request || config !== cfg) return;
    optionsRequest = null;
    core.visibilityStatus = `Agent and model settings unavailable: ${error}`;
  }
}

export async function load(warning = "") {
  const request = ++generation;
  core.retry = false;
  core.disabled = true;
  message("Loading core settings…");
  if (write) await write.catch(() => {});
  if (request !== generation) return;
  try {
    const { cfg, project_emoji } = await call("Config");
    if (request !== generation) return;
    if (!cfg) throw Error("No configuration in the core reply.");
    setConfig(cfg, project_emoji || {});
    updateVisibility(cfg);
    core.sortRecent = !!cfg.sort_recent_first;
    core.sendFirst = !!cfg.auto_submit_default;
    core.terminalPane = !cfg.no_terminal_pane;
    appearance = cfg.appearance || "";
    const selected = cfg.theme || "default";
    // An older core may serve Config but not Themes. Keep its stored value.
    showThemes([], selected);
    hooks.readThemes().then(themes => {
      if (request === generation) {
        showThemes(themes.map(t => t.name), selected);
        hooks.applyPalette(themes, selected);
      }
    });
    core.hidden = core.disabled = false;
    message(warning);
  } catch (error) {
    if (request !== generation) return;
    core.hidden = true;
    resetVisibility();
    setConfig(null);
    core.retry = true;
    message([warning, `Core settings unavailable: ${error}. Settings for this app are still available.`].filter(Boolean).join(" "));
  }
}

async function save(method, args) {
  if (currentState !== "online" || core.disabled) return;
  const request = ++generation;
  core.disabled = true;
  message("Saving to the core…");
  let warning = "";
  write = call(method, args);
  try { await write; }
  catch (error) { warning = `Could not confirm the change: ${error}`; }
  finally { write = undefined; }
  if (request === generation) load(warning);
}

export const savePreference = (method, on) => save(method, { on });
export const saveTheme = value => save("SetTheme", { theme: value, appearance });
// A checked toggle means visible; the core stores exclusions.
export function saveVisibility(event, method, args) {
  const { name, value, checked } = event.target;
  restoreFocus = { name, value };
  save(method, { ...args, on: !checked });
}

export async function moveProject(delta) {
  const name = core.selectedProject, order = projectNames.value;
  core.projectBusy = true;
  core.projectStatus = "";
  try {
    const { cfg } = await call("Config");
    if (!core.cfg || JSON.stringify(hooks.orderedProjectNames(cfg)) !== JSON.stringify(order)) {
      throw Error("Project order changed. Review the current order before moving it.");
    }
    await call("MoveProject", { name, delta });
  } catch (error) {
    core.projectStatus = String(error);
  } finally {
    try { await load(); } finally { core.projectBusy = false; }
  }
}

// Follows the sheet being open and the connection; reads Config when both hold.
export function syncCore(open, online) {
  const state = !open ? "closed" : online ? "online" : "offline";
  if (state === currentState) return;
  currentState = state;
  resetVisibility();
  setConfig(null);
  generation++;
  core.hidden = core.disabled = true;
  core.retry = false;
  if (state === "online") load();
  if (state === "offline") message("Not connected. Start moomux serve to change core settings. Settings for this app are still available.");
}
