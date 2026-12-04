import { diffContextPlan, expandDiffContext, renderPatch } from "@afitzgerald/hunkwork-web";

// Worktree reads are lazy and verified against the full, unfiltered patch.
export function installHunkContext(scroll, file, readText) {
  const plan = readText && diffContextPlan(file);
  if (!plan || !plan.hunks.some(hunk => hunk.lines.length)) return;
  let worktree;
  for (const [index, gap] of plan.gaps.entries()) {
    if (!index || !gap.before || !gap.count) continue;
    const prior = plan.hunks[index - 1];
    const next = plan.hunks[index];
    if (next.left - prior.left - prior.oldCount !== gap.count) continue;
    const target = scroll.querySelector(`[data-stream-row="${gap.before}"]`);
    const body = document.createElement("section");
    body.setAttribute("aria-label", "Unchanged lines");
    target.before(body);
    const button = document.createElement("button");
    body.append(button);
    let shown = 0;
    function update() {
      const n = Math.min(100, gap.count - shown);
      button.textContent = `Show ${n} unchanged ${n === 1 ? "line" : "lines"}`;
    }
    update();
    button.onclick = async () => {
      button.disabled = true;
      try {
        worktree ??= readText(file.currentPath).then(text => expandDiffContext(plan, text));
        const expansion = await worktree;
        if (!body.closest("dialog")?.open) return;
        if (!expansion) {
          button.replaceWith("Worktree no longer matches this patch.");
          return;
        }
        const count = Math.min(100, gap.count - shown);
        const rows = Array.from({length: count}, (_, i) => {
          const right = gap.first + shown + i;
          return [{id: -right, type: "context", left: right + gap.offset, right, text: expansion.lines[right - 1]}];
        });
        button.insertAdjacentHTML("beforebegin", renderPatch(file, {rows, context: expansion.lines}));
        shown += count;
        if (shown === gap.count) button.remove();
        else { update(); button.disabled = false; }
      } catch {
        if (body.closest("dialog")?.open) button.replaceWith("Context unavailable.");
      }
    };
  }
}
