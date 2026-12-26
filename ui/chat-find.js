// Search the rendered words, so a phrase can cross inline Markdown without
// including formatting, a Copy button or text inside a collapsed paste.
// A reply that is still being written is not a message yet.
export function findMessages(list, query) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "giu");
  const matches = [];
  // A `!` command you ran is yours, like a message: its command and output are searched too.
  for (const message of list.querySelectorAll(":scope > :is(.chat-msg:not([data-draft]), .chat-shell)")) {
    let text = "", spans = [], occurrence = 0;
    function flush() {
      let i = 0;
      for (const match of text.matchAll(pattern)) {
        const end = match.index + match[0].length;
        while (spans[i].end <= match.index) i++;
        const range = document.createRange();
        range.setStart(spans[i].node, match.index - spans[i].start);
        while (spans[i].end < end) i++;
        range.setEnd(spans[i].node, end - spans[i].start);
        matches.push({ range, message, id: message.dataset.chatId, occurrence: occurrence++ });
      }
      text = "";
      spans = [];
    }
    function visit(parent) {
      for (const node of parent.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          spans.push({ node, start: text.length, end: text.length + node.length });
          text += node.data;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const skip = node.matches("[hidden], svg, summary, details:not([open]), button:not(.chat-command), .chat-cut, .chat-pr-open");
          const boundary = skip || !node.matches("a, strong, em, s, code, span, .chat-command");
          if (boundary) flush();
          if (!skip) visit(node);
          if (boundary) flush();
        }
      }
    }
    visit(message);
    flush();
  }
  return matches;
}

export function revealMatch(scroll, match, boxPositions) {
  if (!match.message.isConnected) return;
  // Only scroll inside Chat. The page itself must stay put above the keyboard.
  function center(box) {
    const rect = match.range.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (rect.top < view.top + 12 || rect.bottom > view.bottom - 12) {
      box.scrollTop += rect.top - view.top - Math.max(0, (box.clientHeight - rect.height) / 2);
    }
    // The edges of a box that scrolls sideways fade over 24px.
    if (rect.left < view.left + 24 || rect.right > view.right - 24) {
      box.scrollLeft += rect.left - view.left - Math.max(0, (box.clientWidth - rect.width) / 2);
    }
  }
  const box = match.range.startContainer.parentElement.closest("pre, .chat-table");
  if (box) {
    if (boxPositions && !boxPositions.has(box)) boxPositions.set(box, [box.scrollLeft, box.scrollTop]);
    center(box);
  }
  center(scroll);
}
