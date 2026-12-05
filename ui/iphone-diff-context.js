import { diffContextPlan, expandDiffContext, patchLines, renderPatch, sourceLines } from "@afitzgerald/hunkwork-web";

// Context is read on demand and verified against the full, unfiltered patch.
export function installHunkContext(scroll, file, readContext, { guard, fullContext, historical }) {
  const plan = readContext && diffContextPlan(file);
  if (!plan || !plan.hunks.some(hunk => hunk.lines.length)) return;
  let pending;
  for (const [index, gap] of plan.gaps.entries()) {
    if (!fullContext && (!index || !gap.before || !gap.count)) continue;
    if (gap.count === 0) continue;
    const prior = plan.hunks[index - 1];
    const next = plan.hunks[index];
    if (prior && next && next.left - prior.left - prior.oldCount !== gap.count) continue;
    const body = document.createElement("section");
    body.setAttribute("aria-label", "Unchanged lines");
    if (gap.before) scroll.querySelector(`[data-stream-row="${gap.before}"]`).before(body);
    else scroll.append(body);
    const button = document.createElement("button");
    body.append(button);
    let shown = 0;
    let total = gap.count;
    function update() {
      const n = total === null ? null : Math.min(100, total - shown);
      button.textContent = n === null ? "Show unchanged lines below" :
        `Show ${n} unchanged ${n === 1 ? "line" : "lines"}`;
    }
    update();
    button.onclick = async () => {
      const sameReview = guard?.(file);
      const current = () => body.closest("dialog")?.open && (!sameReview || sameReview());
      button.disabled = true;
      try {
        pending ??= readContext(file).then(data => {
          const expansion = expandDiffContext(plan, data?.after ?? data);
          const left = typeof data?.before === "string" ? sourceLines(data.before) : null;
          if (!expansion || (left && patchLines(file.patch).some(line =>
            line.left != null && left[line.left - 1] !== line.text))) return null;
          return { expansion, left };
        }).catch(error => { pending = undefined; throw error; });
        const context = await pending;
        if (!current()) return;
        const { expansion, left } = context ?? {};
        if (!expansion) {
          button.replaceWith(historical ? "Revision no longer matches this patch." : "Worktree no longer matches this patch.");
          return;
        }
        total = expansion.gaps[index].count;
        const count = Math.min(100, total - shown);
        if (!count) {
          button.replaceWith("No more unchanged lines.");
          return;
        }
        const rows = Array.from({length: count}, (_, i) => {
          const right = gap.first + shown + i;
          const leftLine = right + gap.offset;
          const text = expansion.lines[right - 1];
          if (left && left[leftLine - 1] !== text) throw Error("Context does not match both sides.");
          return [{id: -right, type: "context", left: leftLine, right, text}];
        });
        button.insertAdjacentHTML("beforebegin", renderPatch(file, {rows, context: expansion.lines}));
        shown += count;
        if (shown === total) button.remove();
        else update();
      } catch {
        if (current()) button.replaceWith("Context unavailable.");
      } finally {
        button.disabled = false;
      }
    };
  }
}
