// The core stores exclusions; a checked Settings toggle means visible.
export function installMacVisibility($, call, save) {
  const sheet = $("hidden-models-sheet");
  const models = $("model-visibility");
  const choose = $("choose-models");
  let agents, config, optionsRequest, catalogRequest, restoreFocus, discovered = [], catalogStatus = "";

  function toggle(name, shown, method, args) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = args.agent;
    input.value = args.model || "";
    input.checked = shown;
    input.onchange = () => {
      restoreFocus = { name: input.name, value: input.value };
      save(method, { ...args, on: !input.checked });
    };
    label.append(name, input);
    return label;
  }
  function modelIds(agent) {
    const ids = agent.name === "opencode"
      ? [...new Set([...discovered, ...(config.excluded_models?.opencode || [])])]
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      : agent.models || [];
    return ids.filter(id => id !== "default");
  }
  function catalogAgent() {
    return agents.find(a => a.name === "opencode") ||
      (config.excluded_models?.opencode?.some(id => id !== "default") && { name: "opencode" });
  }
  function renderModels() {
    models.replaceChildren();
    const openCode = catalogAgent();
    const sections = agents.filter(a => a.name !== "opencode");
    if (openCode) sections.push(openCode);
    for (const agent of sections) {
      const isCatalog = agent.name === "opencode";
      const ids = modelIds(agent);
      if (!ids.length && !isCatalog) continue;
      const group = document.createElement("fieldset");
      const title = document.createElement("legend");
      title.textContent = isCatalog ? "OpenCode" : agent.name;
      group.append(title);
      if (isCatalog && catalogStatus) group.append(catalogStatus);
      for (const id of ids) {
        group.append(toggle(agent.model_names?.[id] || id, !config.excluded_models?.[agent.name]?.includes(id),
          "SetModelExcluded", { agent: agent.name, model: id }));
      }
      if (isCatalog) {
        const footer = document.createElement("p");
        footer.textContent = "Models are discovered across projects on this core. Hiding a model applies to all projects.";
        group.append(footer);
      }
      models.append(group);
    }
    if (!models.childElementCount) models.textContent = "No model lists yet. They come from agent-usage.";
  }
  choose.onclick = async () => {
    discovered = [];
    catalogStatus = "Finding OpenCode models…";
    renderModels();
    sheet.showModal();
    if (!catalogAgent()) return;
    const request = catalogRequest = call("OpenCodeModelCatalog");
    try {
      const { opencode_catalog: catalog } = await request;
      if (request !== catalogRequest || !sheet.open) return;
      discovered = catalog.models || [];
      catalogStatus = catalog.status === "partial" ? "OpenCode model discovery could not read every project."
        : catalog.status === "unavailable" ? "Could not discover OpenCode models in any project."
        : discovered.length ? "" : "No OpenCode models were found across projects.";
    } catch (error) {
      if (request !== catalogRequest || !sheet.open) return;
      catalogStatus = /unknown method/i.test(String(error))
        ? "This core is too old to list OpenCode models across projects." : String(error);
    }
    renderModels();
  };
  function render(cfg) {
    config = cfg;
    const hidden = cfg.excluded_agents || [];
    $("agent-visibility").replaceChildren(...agents.map(({ name }) =>
      toggle(name, !hidden.includes(name), "SetAgentExcluded", { agent: name })));
    const count = agents.filter(a => a.name !== "opencode")
      .flatMap(a => modelIds(a).filter(id => cfg.excluded_models?.[a.name]?.includes(id))).length
      + new Set((cfg.excluded_models?.opencode || []).filter(id => id !== "default")).size;
    $("hidden-model-count").textContent = count || "none";
    choose.disabled = false;
    if (sheet.open) renderModels();
  }
  return {
    async update(cfg) {
      config = cfg;
      if (agents) return render(cfg);
      choose.disabled = true;
      const request = optionsRequest ??= call("AgentOptions");
      try {
        const table = await request;
        if (optionsRequest !== request || config !== cfg) return;
        agents = table.agents?.length ? table.agents : [{ name: "claude" }];
        $("visibility-status").textContent = "";
        render(cfg);
      } catch (error) {
        if (optionsRequest !== request || config !== cfg) return;
        optionsRequest = null;
        $("visibility-status").textContent = `Agent and model settings unavailable: ${error}`;
      }
    },
    busy(on, message) {
      models.disabled = on;
      $("model-settings-status").textContent = message;
      if (!on && restoreFocus) {
        const group = sheet.open ? models : $("agent-visibility");
        if ([document.body, sheet, $("settings-sheet")].includes(document.activeElement)) {
          [...group.querySelectorAll("input")].find(input =>
            input.name === restoreFocus.name && input.value === restoreFocus.value)?.focus({ preventScroll: true });
        }
        restoreFocus = null;
      }
    },
    reset() {
      optionsRequest = catalogRequest = agents = config = restoreFocus = null;
      if (sheet.open) sheet.close();
      $("hidden-agents").open = false;
      $("agent-visibility").replaceChildren();
      $("hidden-model-count").textContent = $("visibility-status").textContent = "";
      choose.disabled = true;
    },
  };
}
