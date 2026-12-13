// A fresh page can continue a conversation only when its prefix matches
// the entire end of the previous page. The caller checks the source first.
export function appendedItems(previous, page, keepEarlier, sameItem) {
  const first = page.items?.[0]?.id;
  if (!first) return null;
  const start = previous.items.findIndex(item => item.id === first);
  if (start < 0 || (start > 0 && (!keepEarlier || !page.more || (previous.before && !page.before)))) return null;
  // Claude can repeat an ID when an entry has no UUID. There must be
  // exactly one boundary where the two pages could join.
  if (previous.items.some((item, i) => i > start && item.id === first)) return null;
  // A changed cursor at the same boundary can mean the host restarted.
  if (!start && previous.more != null && (previous.before !== page.before || previous.more !== page.more)) return null;
  const overlap = previous.items.length - start;
  if (overlap > page.items.length) return null;
  for (let i = 0; i < overlap; i++) {
    const item = page.items[i], old = previous.items[start + i];
    if (!item.id || item.id !== old.id || !sameItem(item, old)) return null;
  }
  return page.items.slice(overlap);
}
