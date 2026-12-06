import { createDiffSearch } from "@afitzgerald/hunkwork-web";
import { reviewTop } from "./iphone-diff-navigation.js";
import "./iphone-reader-parity.css";

export function installDiffFind(dialog, navigation) {
  const search = createDiffSearch();
  const panel = dialog.querySelector(".diff-find");
  const open = dialog.querySelector("#diff-find-open");
  const menuFind = dialog.querySelector("#diff-reader-find");
  const more = dialog.querySelector("#diff-reader-more");
  open.setAttribute("aria-label", "Find");
  const input = panel.querySelector("input");
  const status = panel.querySelector("output");
  const [previous, next, close] = panel.querySelectorAll("button");
  let anchorPath, findInvoker = open, hadMatch = false, paintedQuery;
  panel.hidden = true;
  input.value = "";

  function paint(scroll = false) {
    const summary = search.summary();
    status.textContent = summary === "No results" ? "No matches" : summary;
    previous.disabled = next.disabled = !summary || summary === "No results";
    if (search.query || paintedQuery) {
      for (const region of dialog.querySelectorAll(".diff-lines")) search.paint(region, region.diffFile.path);
      paintedQuery = search.query;
    }
    const active = dialog.querySelector(".current-match");
    hadMatch = Boolean(active);
    if (active) {
      anchorPath = active.closest("[data-review-path]").dataset.reviewPath;
      if (scroll) {
        active.closest("[data-diff-file-body][hidden]")?.previousElementSibling.querySelector(".reader-collapse").click();
        active.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
  }
  function update() {
    search.setQuery(input.value);
    search.update(navigation ? navigation.files() :
      [...dialog.querySelectorAll(".diff-lines")].map(region => region.diffFile), dialog.querySelector("#diff-whitespace").checked);
  }
  function step(delta) {
    const match = search.step(anchorPath, delta);
    if (match) navigation?.findFile(match.path);
    paint(true);
    input.focus({ preventScroll: true });
  }
  function showFind(invoker) {
    findInvoker = invoker;
    open.hidden = true;
    panel.hidden = false;
    input.focus({ preventScroll: true });
  }
  open.onclick = () => showFind(open);
  menuFind.onclick = () => {
    menuFind.closest("[popover]").hidePopover();
    showFind(more);
  };
  close.onclick = () => {
    input.value = "";
    update();
    paint();
    panel.hidden = true;
    open.hidden = false;
    (findInvoker.hidden ? open : findInvoker).focus({ preventScroll: true });
  };
  input.oninput = () => {
    update();
    paint();
    const top = reviewTop(dialog);
    const file = Array.from(dialog.querySelectorAll("[data-review-path]")).find(row => row.getBoundingClientRect().bottom > top);
    anchorPath = file?.dataset.reviewPath;
    if (file?.querySelector(".diff-match")) step(1);
  };
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Enter") { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
    else if (event.key === "Escape") { event.preventDefault(); close.click(); }
  };
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  return mountedRow => {
    if (mountedRow) {
      const region = mountedRow.querySelector(".diff-lines");
      if (region && search.query) search.paint(region, region.diffFile.path);
      return;
    }
    const available = navigation ? navigation.files().length > 0 :
      [...dialog.querySelectorAll(".diff-lines")].some(region => region.diffFile.patch);
    menuFind.disabled = !available;
    if (!available) { panel.hidden = true; input.value = ""; }
    open.hidden = !available || !panel.hidden;
    const restoreMatch = hadMatch;
    update();
    if (restoreMatch && / matches?$/.test(search.summary())) search.step(anchorPath, 1);
    paint();
  };
}
