// Only an explicit choice can launch an agent in a parked worktree.
export function installParkedAttach(attach, call, launch, phone) {
  const picker = document.createElement("details");
  picker.className = "parked-picker";
  picker.hidden = true;
  const arrow = document.createElement("summary");
  arrow.textContent = phone ? "Start fresh with…" : "▾";
  arrow.setAttribute("aria-label", "Start fresh with an agent");
  arrow.title = "Start a fresh conversation in this worktree";
  const menu = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = "Start fresh with…";
  title.hidden = phone;
  picker.append(arrow, menu);
  attach.after(picker);
  let selected, revision = 0;
  picker.ontoggle = async () => {
    const current = ++revision;
    if (!picker.open || !selected) return;
    menu.replaceChildren(title, "Loading agents…");
    try {
      const [options, config] = await Promise.all([call("AgentOptions"), call("Config")]);
      if (!picker.open || current !== revision) return;
      const names = options.agents.map(agent => agent.name).filter(Boolean);
      const visible = names.filter(name => !config.cfg?.excluded_agents?.includes(name));
      menu.replaceChildren(title);
      for (const agent of visible.length ? visible : names.slice(0, 1)) {
        const button = document.createElement("button");
        button.textContent = agent;
        button.onclick = () => { picker.open = false; launch(agent); };
        menu.append(button);
      }
      if (!names.length) menu.append("No agents available.");
    } catch (error) {
      if (picker.open && current === revision) menu.replaceChildren(title, String(error));
    }
  };
  document.addEventListener("pointerdown", event => {
    if (picker.open && !picker.contains(event.target)) picker.open = false;
  });
  picker.onkeydown = event => {
    if (event.key === "Escape") { picker.open = false; arrow.focus(); }
  };
  return id => {
    if (selected !== id) { revision++; picker.open = false; }
    selected = id;
    picker.hidden = !id;
  };
}
