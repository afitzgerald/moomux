// Search the rendered words, so a phrase can cross inline Markdown without
// including formatting, a Copy button or text inside a collapsed paste.
export function findMessages(list, query) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "giu");
  const matches = [];
  // A `!` command you ran is yours, like a message: its command and output are searched too.
  for (const message of list.querySelectorAll(":scope > :is(.chat-msg, .chat-shell)")) {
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

export function revealMatch(scroll, match, codePositions) {
  if (!match.message.isConnected) return;
  // Only scroll inside Chat. The page itself must stay put above the keyboard.
  function center(box) {
    const rect = match.range.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (rect.top >= view.top + 12 && rect.bottom <= view.bottom - 12) return;
    box.scrollTop += rect.top - view.top - Math.max(0, (box.clientHeight - rect.height) / 2);
  }
  const code = match.range.startContainer.parentElement.closest("pre");
  if (code) {
    if (codePositions && !codePositions.has(code)) codePositions.set(code, code.scrollTop);
    center(code);
  }
  center(scroll);
}
