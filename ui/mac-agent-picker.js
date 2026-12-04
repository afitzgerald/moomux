export function agentMarkClass(agent) {
  return ["claude", "codex", "opencode", "antigravity"].includes(agent) ? `agent-brand brand-${agent}` : "";
}

export function installMacAgentPicker(form, select) {
  const trigger = form.querySelector("#mac-agent-model");
  const mark = trigger.firstElementChild;
  const menu = form.querySelector("#mac-agent-model-menu");
  select.closest(".agent-model-picker").hidden = true;
  trigger.setAttribute("aria-label", select.getAttribute("aria-label"));
  select.removeAttribute("aria-label");
  menu.setAttribute("aria-label", "Agent and model choices");
  trigger.hidden = false;
  trigger.setAttribute("aria-expanded", "false");
  const items = () => [...menu.querySelectorAll("button")];
  function populate() {
    const previous = document.activeElement.dataset.value;
    const groups = [];
    for (const source of select.children) {
      const options = source.tagName === "OPTGROUP" ? [...source.children] : [source];
      const name = source.tagName === "OPTGROUP" ? source.dataset.agent : source.value;
      if (!name) continue;
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", source.tagName === "OPTGROUP" ? source.label : source.textContent);
      for (const option of options) {
        const row = document.createElement("button");
        row.type = "button";
        row.tabIndex = -1;
        row.dataset.value = option.value;
        row.setAttribute("role", "menuitemradio");
        row.setAttribute("aria-checked", String(option.selected));
        const icon = document.createElement("span");
        icon.className = agentMarkClass(name) || "agent-brand brand-terminal";
        icon.setAttribute("aria-hidden", "true");
        row.append(icon, option.label);
        row.onclick = () => {
          menu.hidePopover();
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          trigger.focus();
        };
        group.append(row);
      }
      groups.push(group);
    }
    menu.replaceChildren(...groups);
    const choices = items();
    return choices.find(item => item.dataset.value === previous) ||
      choices.find(item => item.getAttribute("aria-checked") === "true") || choices[0];
  }
  menu.addEventListener("beforetoggle", event => {
    if (event.newState === "open") populate();
  });
  menu.addEventListener("pointermove", event => {
    const item = event.target.closest("button");
    if (item && item !== document.activeElement) item.focus({ preventScroll: true });
  });
  menu.addEventListener("toggle", event => {
    const open = event.newState === "open";
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      (menu.querySelector("[aria-checked=true]") || items()[0])?.focus();
    }
  });
  trigger.addEventListener("keydown", event => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key) || menu.matches(":popover-open")) return;
    event.preventDefault();
    menu.showPopover();
  });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
      menu.hidePopover();
      trigger.focus();
      return;
    }
    const choices = items();
    const index = choices.indexOf(document.activeElement);
    const target = { ArrowDown: (index + 1) % choices.length,
      ArrowUp: (index - 1 + choices.length) % choices.length, Home: 0, End: choices.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    choices[target]?.focus();
  });
  return agent => {
    mark.className = agentMarkClass(agent);
    mark.textContent = mark.className ? "" : agent || "?";
    trigger.title = select.title;
    trigger.setAttribute("aria-description", select.title);
    if (menu.matches(":popover-open")) populate()?.focus();
  };
}
