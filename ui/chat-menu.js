// A Claude Code menu read off its pane: a question, a permission prompt, a
// plan to approve. A digit key picks an option, so each numbered option is a
// button. The options share the column of the selected one (❯ 1.), which
// keeps numbered lines above them, such as a plan's steps, out.
const rule = line => /^\s*─/.test(line);
// The question tabs across the top of an AskUserQuestion ("←  ☐ Size  ✔ Submit  →"): the
// chat shows each question's header in its card instead.
const tabs = line => /^[\s←→]*(?:[☐☒✔✓]\s*[^☐☒✔✓←→]+)+[\s←→]*$/.test(line);
// A question's text, drawn with a bar down its left side.
const unbar = line => line.replace(/^(\s*)│ ?/, "$1");

export function readMenu(screen) {
  const lines = String(screen || "").replace(/\s+$/, "").split("\n");
  let at = lines.findLastIndex(line => /^\s*❯\s*[1-9]\.\s/.test(line));
  // A multi-select's cursor can sit on its Next row, below the options.
  const onNext = at < 0 ? lines.findLastIndex(line => /^\s*❯\s*Next\s*$/.test(line)) : -1;
  if (onNext >= 0) at = lines.slice(0, onNext).findLastIndex(line => /^\s*[1-9]\.\s/.test(line));
  if (at < 0) return null;
  const column = lines[at].search(/[1-9]\./);
  let start = at;
  while (start > 0 && !rule(lines[start - 1])) start--;
  const options = [], head = [];
  let preview = false;
  for (const line of lines.slice(start)) {
    const option = /^[\s❯]*([1-9])\.\s+(.*?)\s*$/.exec(line);
    // A preview box can sit to the right of the options, on the same lines.
    // There a digit only moves the cursor, and Enter picks.
    const label = option?.[2].replace(/\s+[│┌└├╭╰].*$/, "");
    if (option && line.search(/[1-9]\./) === column) {
      options.push({ key: option[1], label: `${option[1]}. ${label}` });
      preview ||= label !== option[2];
    }
    // The ╌ lines frame a permission prompt's command; on a phone they only wrap.
    else if (!options.length && !rule(line) && !/^\s*╌+\s*$/.test(line) && !tabs(line)) head.push(unbar(line).trimEnd());
  }
  while (head.length && !head[0].trim()) head.shift();
  while (head.length && !head.at(-1).trim()) head.pop();
  const indent = Math.min(...head.filter(line => line.trim()).map(line => line.search(/\S/)));
  // The footer can wrap ("Esc to" / "cancel"), so its words are read as one line.
  const rest = lines.slice(at).join(" ").replace(/\s+/g, " ");
  return {
    text: head.map(line => line.slice(indent)).join("\n"),
    options,
    preview,
    // The option the cursor is on; the Next row counts as the one after the option above it.
    cursor: Number(/([1-9])\./.exec(lines[at])[1]) + (onNext >= 0),
    // The key that moves to the next question: Enter on the Next row, Tab elsewhere.
    next: onNext >= 0 ? "Enter" : /Tab\/Arrow keys to navigate|Tab to switch questions|←\/→ to switch/.test(rest) ? "Tab" : "",
    cancel: /Esc to cancel/.test(rest),
  };
}

// The next message Claude Code suggests after a reply: dim text in its input box, the ❯ line
// between the last two rules ("✻ Worked for 16s", rule, "❯ commit and push", rule, footer).
// A plain screen has no dim, so it is read only while the session is idle; in the chat
// nothing is typed into the terminal's box, so text there is the suggestion.
export function readSuggestion(screen) {
  const lines = String(screen || "").replace(/\s+$/, "").split("\n");
  const at = lines.findLastIndex(line => /^\s*❯(\s|$)/.test(line));
  if (at < 1 || !rule(lines[at - 1]) || /^\s*❯\s*[1-9]\.\s/.test(lines[at])) return "";
  const parts = [lines[at].replace(/^\s*❯\s?/, "")];
  let end = at + 1;
  while (end < lines.length && !rule(lines[end])) parts.push(lines[end++]);
  if (end >= lines.length) return "";
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
