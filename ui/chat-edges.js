// Which sides of a scrolling box have more beyond them. The CSS fades those sides. The classes go on only then,
// because a masked box costs more to draw.
export function markEdges(box) {
  const { scrollLeft: left, scrollTop: above } = box;
  const sides = { left, above, right: box.scrollWidth - box.clientWidth - left, below: box.scrollHeight - box.clientHeight - above };
  for (const [side, more] of Object.entries(sides)) box.classList.toggle(`more-${side}`, more > 1);
}

// Keeps them right as the box scrolls, changes its size or gets other contents. Returns what ends that.
export function watchEdges(box) {
  const mark = () => markEdges(box);
  const size = new ResizeObserver(mark), contents = new MutationObserver(mark);
  size.observe(box);
  contents.observe(box, { childList: true, characterData: true, subtree: true });
  box.addEventListener("scroll", mark, { passive: true });
  return () => { size.disconnect(); contents.disconnect(); };
}
