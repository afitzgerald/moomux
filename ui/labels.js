// Display names for core identifiers shown in pickers and settings.
export const agentLabel = name => name === "opencode" ? "OpenCode" : name.charAt(0).toUpperCase() + name.slice(1);

// Thinking levels: "xhigh" reads as "Extra High"; the rest are capitalized.
export const levelLabel = id => id === "xhigh" ? "Extra High" : id.charAt(0).toUpperCase() + id.slice(1);

export function agentMarkClass(agent) {
  return ["claude", "codex", "opencode", "antigravity"].includes(agent) ? `agent-brand brand-${agent}` : "";
}
