import { installMacAgentPicker, agentMarkClass } from "./mac-agent-picker.js";
import { agentLabel, levelLabel } from "./labels.js";

export function installCreateFields(form, updateSubmit, call, macDesktop) {
  const get = name => form.elements.namedItem(name);
  const project = get("Project"), picker = get("Agent"), effort = get("Thinking");
  const native = get("OpenCodeAgent"), note = form.querySelector("#opencode-note");
  const base = get("BaseBranch"), branch = get("Branch");
  const face = form.querySelector("#agent-choice-face");
  const macPicker = macDesktop && installMacAgentPicker(form, picker);
  const cache = new Map();
  const modelOrder = new Intl.Collator("en", { numeric: true });
  let config, agents, agent, model, seededBase, nativeAgent, loadingToken, extra;
  const currentProject = () => config.projects[project.value] ?? {};
  const openCode = () => cache.get(project.value)?.options;
  const choiceValue = (name, id) => id === "default" ? name : JSON.stringify([name, id]);

  function models(entry) {
    const ids = entry.name === "opencode"
      ? ["default", ...(openCode()?.models ?? []).slice().sort((a, b) => modelOrder.compare(b, a))]
      : entry.models || [];
    const shown = ids.filter(id => id === "default" || !config.excluded_models?.[entry.name]?.includes(id));
    if (entry.name === "opencode" && extra?.project === project.value && !shown.includes(extra.model)) {
      shown.splice(1, 0, extra.model);
    }
    return shown;
  }
  function renderPicker() {
    const groups = agents.map(entry => {
      const group = document.createElement("optgroup");
      group.label = agentLabel(entry.name);
      group.dataset.agent = entry.name; // the label is for display; code keys on the raw name
      const ids = models(entry);
      if (!ids.length) return new Option(agentLabel(entry.name), entry.name);
      for (const id of ids) group.append(new Option(entry.model_names?.[id] || (id === "default" ? "Default" : id), choiceValue(entry.name, id)));
      return group;
    });
    picker.replaceChildren(...groups);
    if (picker.required) picker.prepend(new Option("Choose an agent…", ""));
    picker.value = choiceValue(agent, model);
    if (picker.selectedIndex < 0) {
      const entry = agents.find(a => a.name === agent);
      model = entry ? models(entry)[0] || "default" : "default";
      picker.value = choiceValue(agent, model);
    }
    const logo = agentMarkClass(agent);
    face.className = logo;
    face.textContent = logo ? "" : agent ? agentLabel(agent) : "Choose an agent";
    picker.title = agent ? `${agentLabel(agent)}, ${picker.selectedOptions[0]?.label || model}` : "Choose an agent";
    macPicker && macPicker(agent);
  }
  function effectiveModel() {
    if (model !== "default") return model;
    const options = openCode();
    const own = options?.agents?.find(a => a.id === native.value)?.model;
    return options?.models?.includes(own) ? own : options?.default_model;
  }
  function renderEfforts() {
    const entry = agents.find(a => a.name === agent);
    const levels = agent === "opencode"
      ? ["default", ...(openCode()?.variants?.[effectiveModel()] ?? [])]
      : entry?.model_thinking?.[model] ?? entry?.thinking ?? [];
    const previous = effort.value;
    const choices = levels.length ? [...new Set(["default", ...levels])] : [];
    effort.replaceChildren(...choices.map(id => new Option(levelLabel(id), id)));
    if (choices.includes(previous)) effort.value = previous;
    effort.hidden = !levels.length;
  }
  function render() {
    renderPicker();
    const oc = agent === "opencode";
    const entries = openCode()?.agents || [];
    native.parentElement.hidden = !oc || !entries.length;
    native.replaceChildren(...entries.map(({name, id}) => new Option(name || id, id)));
    if (entries.some(a => a.id === nativeAgent)) native.value = nativeAgent;
    if (oc && entries.length) nativeAgent = native.value;
    note.hidden = !oc || entries.length > 0;
    const failure = cache.get(project.value)?.error;
    note.textContent = !project.value ? "Choose a project to load OpenCode choices."
      : failure ? `OpenCode choices unavailable: ${failure} It will use its own defaults.`
      : openCode() ? "OpenCode listed no agents for this project — it will use its default."
      : "Loading OpenCode choices…";
    renderEfforts();
    updateSubmit();
  }
  async function discover() {
    const key = project.value;
    const token = loadingToken = Symbol();
    if (agent !== "opencode" || !key) return;
    if (cache.get(key)?.error) {
      cache.delete(key);
      render();
    }
    try {
      const reply = await call("OpenCodeOptions", { project: key });
      if (token !== loadingToken) return;
      const options = reply.opencode || {};
      // A refresh may withdraw a model while the draft is open. Keep the
      // selected entry in this draft only, as Swift's extra model choice.
      cache.set(key, { options });
      if (model !== "default" && !options.models?.includes(model)) extra = { project: key, model };
      render();
    } catch (e) {
      if (token !== loadingToken || openCode()) return;
      const error = /unknown method/i.test(String(e)) ? "This core is too old to list OpenCode’s choices." : String(e);
      cache.set(key, { error });
      render();
    }
  }
  function branchChanged() {
    base.disabled = currentProject().kind === "plain" || !!branch.value;
  }
  function projectChanged() {
    const p = currentProject();
    const next = p.kind === "plain" ? "" : p.base_branch || "";
    if (base.value === seededBase) base.value = next;
    seededBase = next;
    branchChanged();
    // Older cores exposed per-project agent policy.
    picker.required = !!p.prompt_agent;
    const desired = picker.required ? "" : p.agent || agent || config.last_agent;
    agent = picker.required ? "" : agents.find(a => a.name === desired)?.name || agents[0].name;
    get("Dangerous").checked = !picker.required && !!p.dangerous;
    get("Dangerous").parentElement.hidden = !picker.required;
    render();
    discover();
  }
  project.onchange = projectChanged;
  picker.onchange = () => {
    const previous = agent;
    const option = picker.selectedOptions[0];
    const group = option.parentElement;
    agent = group.tagName === "OPTGROUP" ? group.dataset.agent : option.value;
    model = option.value === agent ? "default" : JSON.parse(option.value)[1];
    render();
    if (agent !== previous) discover();
  };
  native.onchange = () => { nativeAgent = native.value; renderEfforts(); };
  branch.oninput = branchChanged;
  return {
    get agent() { return agent; },
    reset(cfg, table) {
      config = cfg;
      const all = table?.length ? table : [{name: "claude"}];
      agents = all.filter(a => !cfg.excluded_agents?.includes(a.name));
      if (!agents.length) agents = all.slice(0, 1);
      agent = cfg.last_agent === "agy" ? "antigravity" : cfg.last_agent || "claude";
      model = "default";
      extra = null;
      effort.replaceChildren();
      seededBase = nativeAgent = "";
      projectChanged();
    },
    request() {
      const req = Object.fromEntries(["Project", "Name", "Branch", "Ticket", "PR", "Prompt"].map(key => [key, get(key).value]));
      req.Name = req.Name.trim();
      req.BaseBranch = !branch.value && base.value !== seededBase ? base.value : "";
      req.Agent = agent;
      req.Model = model;
      req.Thinking = effort.value || "default";
      if (agent === "opencode") {
        if (effort.value && effort.value !== "default") req.Model = `${effectiveModel()}#${effort.value}`;
        req.Thinking = "";
        if (native.value) req.OpenCodeAgent = native.value;
      }
      req.AutoSubmit = !!config.auto_submit_default;
      if (picker.required) req.Dangerous = get("Dangerous").checked;
      return req;
    },
  };
}
