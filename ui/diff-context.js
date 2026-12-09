import { diffContextPlan, expandDiffContext, patchLines, sourceLines } from "@afitzgerald/hunkwork-web";

// Context is read on demand and verified against the full, unfiltered patch.
// Hunkwork renders the rows as markup, so each expandable gap gets an empty host
// section placed before its row; DiffContext.vue teleports its button into it.
// Returns the hosts and one shared, memoized read of the file.
export function placeContextHosts(scroll, file, readContext, { fullContext } = {}) {
  const plan = readContext && diffContextPlan(file);
  if (!plan || !plan.hunks.some(hunk => hunk.lines.length)) return { plan, hosts: [], load: null };
  let pending;
  const load = () => pending ??= readContext(file).then(data => {
    const expansion = expandDiffContext(plan, data?.after ?? data);
    const left = typeof data?.before === "string" ? sourceLines(data.before) : null;
    if (!expansion || (left && patchLines(file.patch).some(line =>
      line.left != null && left[line.left - 1] !== line.text))) return null;
    return { expansion, left };
  }).catch(error => { pending = undefined; throw error; });
  const hosts = [];
  for (const [index, gap] of plan.gaps.entries()) {
    if (!fullContext && (!index || !gap.before || !gap.count)) continue;
    if (gap.count === 0) continue;
    const prior = plan.hunks[index - 1];
    const next = plan.hunks[index];
    if (prior && next && next.left - prior.left - prior.oldCount !== gap.count) continue;
    const host = document.createElement("section");
    host.setAttribute("aria-label", "Unchanged lines");
    if (gap.before) scroll.querySelector(`[data-stream-row="${gap.before}"]`).before(host);
    else scroll.append(host);
    hosts.push({ gap, index, host });
  }
  return { hosts, load };
}
