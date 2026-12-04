import { installProjectSettings } from "./mac-projects.js";
import { installMacVisibility } from "./mac-visibility.js";
import { applyPalette } from "./session-state.js";

// Core preferences belong to the selected computer, including when it is remote.
// Re-read Config after a write: a lost reply does not prove the write failed.
export function installCoreSettings(call, readThemes, chooseProjectFolder) {
  const $ = id => document.getElementById(id);
  const controls = $("core-session-settings");
  const themeControls = $("core-theme-settings");
  const theme = $("core-theme");
  const status = $("core-settings-status");
  const retry = $("retry-core-settings");
  const settings = [
    [$("sort-recent"), "SetSortRecentFirst", cfg => !!cfg.sort_recent_first],
    [$("send-first"), "SetAutoSubmitDefault", cfg => !!cfg.auto_submit_default],
    [$("terminal-pane"), "SetTerminalPane", cfg => !cfg.no_terminal_pane],
  ];
  let currentState, generation = 0, write;
  const projects = installProjectSettings(call, load, chooseProjectFolder);
  const visibility = installMacVisibility($, call, save);
  let appearance;
  function showThemes(names, selected) {
    const choices = new Set(names.length ? names : ["default"]);
    choices.add(selected);
    theme.replaceChildren(...Array.from(choices, name => new Option(name, name)));
    theme.value = selected;
  }

  function message(text) {
    visibility.busy(controls.disabled, text);
    status.textContent = text;
    status.hidden = !text;
  }
  async function load(warning = "") {
    const request = ++generation;
    retry.hidden = true;
    controls.disabled = themeControls.disabled = true;
    message("Loading core settings…");
    if (write) await write.catch(() => {});
    if (request !== generation) return;
    try {
      const { cfg, project_emoji } = await call("Config");
      if (request !== generation) return;
      if (!cfg) throw Error("No configuration in the core reply.");
      projects(cfg, project_emoji || {});
      visibility.update(cfg);
      for (const [input, , checked] of settings) input.checked = checked(cfg);
      appearance = cfg.appearance || "";
      const selected = cfg.theme || "default";
      // An older core may serve Config but not Themes. Keep its stored value.
      showThemes([], selected);
      readThemes().then(themes => {
        if (request === generation) {
          showThemes(themes.map(t => t.name), selected);
          applyPalette(themes, selected);
        }
      });
      controls.hidden = themeControls.hidden = false;
      controls.disabled = themeControls.disabled = false;
      message(warning);
    } catch (error) {
      if (request !== generation) return;
      controls.hidden = themeControls.hidden = true;
      visibility.reset();
      projects(null);
      retry.hidden = false;
      message([warning, `Core settings unavailable: ${error}. Settings for this app are still available.`].filter(Boolean).join(" "));
    }
  }
  retry.onclick = () => load();
  async function save(method, args) {
    if (currentState !== "online" || controls.disabled) return;
    const request = ++generation;
    controls.disabled = themeControls.disabled = true;
    message("Saving to the core…");
    let warning = "";
    write = call(method, args);
    try { await write; }
    catch (error) { warning = `Could not confirm the change: ${error}`; }
    finally { write = undefined; }
    if (request === generation) load(warning);
  }
  for (const [input, method] of settings) input.onchange = () => save(method, { on: input.checked });
  theme.onchange = () => save("SetTheme", { theme: theme.value, appearance });
  return online => {
    const state = !$("settings-sheet").open ? "closed" : online ? "online" : "offline";
    if (state === currentState) return;
    currentState = state;
    visibility.reset();
    projects(null);
    generation++;
    controls.hidden = themeControls.hidden = true;
    controls.disabled = themeControls.disabled = true;
    retry.hidden = true;
    if (state === "online") load();
    if (state === "offline") message("Not connected. Start moomux serve to change core settings. Settings for this app are still available.");
  };
}
