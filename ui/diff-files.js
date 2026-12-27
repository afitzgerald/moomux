import { fileOrder, patchLines } from "@afitzgerald/hunkwork-web";
import { hunkworkFile, patchPaths, unifiedFiles } from "./changed-files.js";

export const statusMark = { added: "A", modified: "M", removed: "D", renamed: "R", copied: "C", changed: "M" };
const largeDiffLines = 1_500;

export function defaultCollapseNote(file) {
  if (file.status === "removed") return "Deleted file";
  const count = (file.additions ?? 0) + (file.deletions ?? 0);
  if (count > largeDiffLines) return `Large diff — ${count.toLocaleString()} changed lines`;
}

// The files of one Changes reply, in review order. A reply Git could not parse keeps each file's raw patch.
export function patchFiles(result) {
  if (result.hunkwork_files?.length) return fileOrder(result.hunkwork_files);
  const patch = result.patch || "";
  const unified = unifiedFiles(patch, { truncated: Boolean(result.truncated) });
  if (unified) return fileOrder(unified.map(hunkworkFile));
  return fileOrder(patchPaths(patch).map(file => {
    const lines = patchLines(file.patch);
    return {
      ...file,
      raw: true,
      status: file.currentPath ? undefined : "removed",
      additions: lines.filter(line => line.type === "added").length,
      deletions: lines.filter(line => line.type === "removed").length,
    };
  }));
}
