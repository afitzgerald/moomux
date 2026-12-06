// OpenCode's model list in Settings, on the Mac and the phones. The core discovers the models
// across projects; hidden models stay listed so they can be shown again.

// Newest first: "v6.10" before "v6.2".
export function openCodeModelIds(discovered, hidden) {
  return [...new Set([...discovered, ...hidden])].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

// Never throws. `status` is the note to show above the list, or "" when the list is complete.
export async function readOpenCodeCatalog(call) {
  try {
    const { opencode_catalog: catalog } = await call("OpenCodeModelCatalog");
    if (!catalog) throw Error("No OpenCode catalog in the reply.");
    const models = catalog.models || [];
    const status = catalog.status === "partial" ? "OpenCode model discovery could not read every project."
      : catalog.status === "unavailable" ? "Could not discover OpenCode models in any project."
      : models.length ? "" : "No OpenCode models were found across projects.";
    return { models, status };
  } catch (error) {
    const status = /unknown method/i.test(String(error))
      ? "This core is too old to list OpenCode models across projects." : String(error);
    return { models: [], status };
  }
}
