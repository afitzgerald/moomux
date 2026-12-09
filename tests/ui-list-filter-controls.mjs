export async function withListFilters(page, use) {
  const options = page.getByRole("button", { name: "List options", exact: true });
  const filters = page.getByRole("group", { name: "List options", exact: true });
  if (await options.isVisible() && !await filters.isVisible()) await options.click();
  try { return await use(); }
  finally { if (await filters.isVisible()) await options.click(); }
}

export function setListFilter(page, name, checked) {
  return withListFilters(page, () => page.getByRole("checkbox", { name }).setChecked(checked));
}
