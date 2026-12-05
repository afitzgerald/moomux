import "./phone-settings.css";
import { autofocusNewSession, mergeRightLinks } from "./mac-settings.js";
import { agentLabel } from "./labels.js";
import { installProjectSettings } from "./mac-projects.js";
import { appearanceSetting, setAppearance } from "./appearance.js";
import { applyPalette } from "./session-state.js";

const ghosttyPreference = "phoneUseGhostty";
// xterm.js by default; Ghostty when chosen in Settings.
export const phoneUsesGhostty = () => localStorage.getItem(ghosttyPreference) === "true";

export function installPhoneSettings({ $, menu, options, aside, call, connected, computer, closed, ghosttyAvailable, mergeRightAvailable, readThemes }) {
  const sheet = $("phone-settings");
  const root = $("phone-settings-root");
  const agentsPage = $("phone-settings-agents");
  const back = $("phone-settings-back");
  const message = $("phone-settings-message");
  const retry = $("phone-settings-retry");
  const projectsPage = $("phone-settings-projects");
  const send = $("send-first");
  const terminal = $("terminal-pane");
  const sortRecent = $("sort-recent");
  const theme = $("core-theme");
  const shared = [send, terminal, sortRecent, theme];
  const trigger = $("settings");
  trigger.textContent = "Settings…";
  trigger.hidden = false;
  options.querySelector("#about").before(trigger);

  function place(input, container, name) {
    const label = input.closest("label");
    label.replaceChildren(input, name);
    container.append(label);
  }
  function device(id, group, name, value, key, apply) {
    const input = $(id);
    place(input, group, name);
    input.checked = value;
    apply?.(value);
    input.onchange = () => {
      localStorage.setItem(key, String(input.checked));
      apply?.(input.checked);
    };
  }
  const defaults = $("phone-new-defaults");
  device("autofocus-new", defaults, "Open New Sessions", autofocusNewSession(), "autoFocusNewSession");
  $("autofocus-new").removeAttribute("aria-describedby");
  place(sortRecent, $("phone-core-prefs"), "Sort Sessions by Last Opened");
  place(theme, $("phone-theme-prefs"), "Theme");
  place(send, defaults, "Send First Prompt by Default");
  place(terminal, defaults, "Include a Terminal Pane");
  device("list-emoji", $("phone-device-prefs"), "Show Project Emoji",
    localStorage.getItem("showProjectEmoji") === "true", "showProjectEmoji",
    on => aside.classList.toggle("hide-project-emoji", !on));
  // The phones can tell whether MergeRight is installed and open it.
  if (mergeRightAvailable) device("mergeright-links", $("phone-device-prefs"), "Open PRs in MergeRight", mergeRightLinks(), "mergeRightLinks");
  const colorMode = $("app-appearance");
  place(colorMode, $("phone-device-prefs"), "Appearance");
  colorMode.value = appearanceSetting();
  colorMode.onchange = () => setAppearance(colorMode.value);
  if (ghosttyAvailable) {
    const ghostty = $("phone-use-ghostty");
    $("phone-renderer-prefs").hidden = false;
    ghostty.checked = phoneUsesGhostty();
    ghostty.onchange = () => localStorage.setItem(ghosttyPreference, String(ghostty.checked));
  }

  // The Mac's project list and edit form, moved here. Phones edit existing projects only: a new
  // project needs a repo path on the computer, and removal stays a computer-side decision.
  projectsPage.append($("project-settings"));
  projectsPage.querySelector(".empty-projects").textContent = "No projects yet. Add a project in Moomux on your Mac.";
  $("project-add").hidden = $("project-remove").hidden = true;
  const showProjects = installProjectSettings(call, () => load(), null);

  let appearance = "";
  function showThemes(names, selected) {
    const choices = new Set(names.length ? names : ["default"]);
    choices.add(selected);
    theme.replaceChildren(...Array.from(choices, name => new Option(name, name)));
    theme.value = selected;
  }
  let page = "root", selectedAgent, generation = 0, write, previousConnection, fromUsage = false;
  function group(title) {
    const section = document.createElement("fieldset");
    if (title) {
      const legend = document.createElement("legend");
      legend.textContent = title;
      section.append(legend);
    }
    const rows = document.createElement("div");
    rows.className = "phone-settings-rows";
    section.append(rows);
    agentsPage.append(section);
    return { section, rows };
  }
  function toggle(parent, name, shown, method, args) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = shown;
    input.onchange = () => save(method, { ...args, on: !input.checked }, name);
    label.append(input, name);
    parent.append(label);
    return input;
  }
  function note(parent, text) {
    const p = document.createElement("p");
    p.textContent = text;
    parent.append(p);
  }
  function setPage(next, agent) {
    page = next;
    selectedAgent = agent;
    agentsPage.replaceChildren();
    root.hidden = page !== "root";
    projectsPage.hidden = page !== "projects";
    agentsPage.hidden = !root.hidden || page === "projects";
    back.hidden = !root.hidden || (fromUsage && page === "agents");
    $("phone-settings-title").textContent = page === "root" ? "Settings"
      : page === "projects" ? "Projects" : page === "agents" ? "Agents & Models" : `${agentLabel(agent)} Models`;
    sheet.querySelector(".phone-settings-body").scrollTop = 0;
    return load();
  }
  function showAgents(agents, cfg) {
    agentsPage.replaceChildren();
    const controls = group(`Agents Shared on ${computer()}`);
    const hidden = cfg.excluded_agents || [];
    const visible = agents.filter(a => !hidden.includes(a.name));
    for (const { name } of agents) {
      const shown = !hidden.includes(name);
      const input = toggle(controls.rows, agentLabel(name), shown, "SetAgentExcluded", { agent: name });
      input.disabled = shown && visible.length <= 1;
    }
    note(controls.section, "Choose which agents appear in session pickers on this computer and its connected devices. Keep at least one visible.");
    const models = group(`Models Shared on ${computer()}`);
    const names = agents.filter(a => a.name === "opencode" || a.models?.some(id => id !== "default")).map(a => a.name);
    if (cfg.excluded_models?.opencode?.length && !names.includes("opencode")) names.push("opencode");
    for (const name of names) {
      const button = document.createElement("button");
      button.className = "destination";
      button.dataset.modelAgent = name;
      button.textContent = agentLabel(name);
      button.onclick = () => { setPage("models", name); back.focus(); };
      models.rows.append(button);
    }
    if (!names.length) note(models.rows, "No model lists are available yet.");
    note(models.section, "Choose which named models appear in Moomux’s pickers. The agent’s default stays available.");
  }
  async function showModels(agent, hidden, request) {
    let ids = agent?.models || [], advice = "";
    if (selectedAgent === "opencode") {
      try {
        const { opencode_catalog: catalog } = await call("OpenCodeModelCatalog");
        if (!catalog) throw Error("No OpenCode catalog in the reply.");
        ids = catalog.models || [];
        if (catalog.status === "partial") advice = "Some OpenCode models couldn’t be discovered.";
        if (catalog.status === "unavailable") advice = "The computer couldn’t discover OpenCode models.";
        if (catalog.status === "complete" && !ids.length) advice = "No OpenCode models were found.";
      } catch (error) { advice = `OpenCode model discovery unavailable: ${error}`; }
      ids = [...new Set([...ids, ...hidden])].sort();
    }
    if (request !== generation) return;
    agentsPage.replaceChildren();
    const models = group();
    if (advice) note(models.rows, advice);
    const named = ids.filter(id => id !== "default");
    if (!named.length && !advice) note(models.rows, "No named models are available.");
    for (const id of named) {
      toggle(models.rows, agent?.model_names?.[id] || id, !hidden.includes(id),
        "SetModelExcluded", { agent: selectedAgent, model: id });
    }
    note(models.section, `Model visibility is shared across projects on ${computer()}.`);
  }
  async function load(warning = "", restore = "") {
    const request = ++generation;
    retry.hidden = true;
    for (const input of shared) input.disabled = true;
    for (const control of agentsPage.querySelectorAll("input,button")) control.disabled = true;
    previousConnection = connected();
    if (!previousConnection) {
      message.textContent = `Connect to ${computer()} to edit shared settings.`;
      return;
    }
    message.textContent = "Loading shared settings…";
    try {
      // Reopening while a mutation is in flight must read after it completes.
      if (write) await write.catch(() => {});
      if (request !== generation) return;
      const [{ cfg, project_emoji }, table] = await Promise.all([
        call("Config"), ["agents", "models"].includes(page) ? call("AgentOptions") : null,
      ]);
      if (request !== generation) return;
      if (!cfg) throw Error("No configuration in the core reply.");
      send.checked = !!cfg.auto_submit_default;
      terminal.checked = !cfg.no_terminal_pane;
      sortRecent.checked = !!cfg.sort_recent_first;
      appearance = cfg.appearance || "";
      const selected = cfg.theme || "default";
      // An older core may serve Config but not Themes. Keep its stored value.
      showThemes([], selected);
      readThemes().then(themes => {
        if (request !== generation) return;
        showThemes(themes.map(t => t.name), selected);
        applyPalette(themes, selected);
      });
      for (const input of shared) input.disabled = false;
      if (page === "projects") showProjects(cfg, project_emoji || {});
      const agents = table?.agents || [];
      if (page === "agents") showAgents(agents, cfg);
      if (page === "models") {
        await showModels(agents.find(a => a.name === selectedAgent), cfg.excluded_models?.[selectedAgent] || [], request);
        if (request !== generation) return;
      }
      message.textContent = warning;
      if (restore && (document.activeElement === document.body || document.activeElement === sheet)) {
        [...sheet.querySelectorAll("label")].find(l => l.textContent === restore)?.control?.focus();
      }
    } catch (error) {
      if (request !== generation) return;
      message.textContent = [warning, `Shared settings unavailable: ${error}`].filter(Boolean).join(" ");
      retry.hidden = false;
    }
  }
  async function save(method, args, restore) {
    if (write || !connected() || !sheet.open) return;
    const request = ++generation;
    for (const input of [...shared, ...agentsPage.querySelectorAll("input")]) input.disabled = true;
    message.textContent = `Saving to ${computer()}…`;
    write = call(method, args);
    let warning = "";
    try { await write; }
    catch (error) { warning = `Couldn’t confirm setting: ${error}`; }
    finally { write = null; }
    if (request === generation) load(warning, restore);
  }
  send.onchange = () => save("SetAutoSubmitDefault", { on: send.checked }, send.labels[0].textContent);
  terminal.onchange = () => save("SetTerminalPane", { on: terminal.checked }, terminal.labels[0].textContent);
  sortRecent.onchange = () => save("SetSortRecentFirst", { on: sortRecent.checked }, sortRecent.labels[0].textContent);
  theme.onchange = () => save("SetTheme", { theme: theme.value, appearance }, theme.labels[0].textContent);
  retry.onclick = () => load();
  trigger.onclick = () => {
    fromUsage = false;
    options.hidePopover();
    sheet.querySelector(".settings-computer").textContent = computer();
    sheet.showModal();
    setPage("root");
  };
  const usageAgents = $("usage-agent-settings");
  usageAgents.hidden = false;
  usageAgents.onclick = () => {
    fromUsage = true;
    sheet.showModal();
    setPage("agents");
  };
  $("phone-agent-settings").onclick = () => { setPage("agents"); back.focus(); };
  $("phone-project-settings").onclick = () => { setPage("projects"); back.focus(); };
  back.onclick = async () => {
    if (page !== "models") {
      const from = page;
      setPage("root");
      $(from === "projects" ? "phone-project-settings" : "phone-agent-settings").focus();
      return;
    }
    const agent = selectedAgent;
    const pending = setPage("agents");
    const request = generation;
    await pending;
    if (request !== generation || !sheet.open) return;
    if ([back, sheet, document.body].includes(document.activeElement)) {
      agentsPage.querySelector(`[data-model-agent="${CSS.escape(agent)}"]`)?.focus();
    }
  };
  sheet.onclose = () => {
    generation++;
    if (fromUsage && $("phone-usage-sheet").open) usageAgents.focus();
    else menu.focus();
    closed();
  };
  return () => {
    if (sheet.open && previousConnection !== connected()) load();
  };
}
