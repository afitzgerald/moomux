import { createDiffSearch } from "@afitzgerald/hunkwork-web";
import { reviewTop } from "./iphone-diff-navigation.js";
import "./iphone-reader-parity.css";

export function installDiffFind(dialog) {
  const search = createDiffSearch();
  const panel = dialog.querySelector(".diff-find");
  const open = dialog.querySelector("#diff-find-open");
  const menuFind = dialog.querySelector("#diff-reader-find");
  const more = dialog.querySelector("#diff-reader-more");
  open.setAttribute("aria-label", "Find");
  const input = panel.querySelector("input");
  const status = panel.querySelector("output");
  const [previous, next, close] = panel.querySelectorAll("button");
  let regions = [], anchorPath, findInvoker = open;
  panel.hidden = true;
  input.value = "";

  function paint(scroll = false) {
    const summary = search.summary();
    status.textContent = summary === "No results" ? "No matches" : summary;
    previous.disabled = next.disabled = !summary || summary === "No results";
    for (const region of regions) search.paint(region, region.diffFile.path);
    const active = dialog.querySelector(".current-match");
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
    search.update(regions.map(region => region.diffFile), dialog.querySelector("#diff-whitespace").checked);
    paint();
  }
  function step(delta) {
    search.step(anchorPath, delta);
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
    panel.hidden = true;
    open.hidden = false;
    (findInvoker.hidden ? open : findInvoker).focus({ preventScroll: true });
  };
  input.oninput = () => {
    update();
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
  return () => {
    regions = Array.from(dialog.querySelectorAll(".diff-lines"));
    const available = regions.some(region => region.diffFile.patch);
    menuFind.disabled = !available;
    if (!available) { panel.hidden = true; input.value = ""; }
    open.hidden = !available || !panel.hidden;
    update();
    if (input.value && !dialog.querySelector(".current-match")) {
      search.step(anchorPath, 1);
      paint();
    }
  };
}
