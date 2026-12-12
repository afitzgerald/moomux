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
  // A multi-select puts the cursor below the checkboxes after a typed answer.
  const actionRow = /^\s*❯\s*(Next|Submit)\s*$/;
  const onAction = at < 0 ? lines.findLastIndex(line => actionRow.test(line)) : -1;
  if (onAction >= 0) at = lines.slice(0, onAction).findLastIndex(line => /^\s*[1-9]\.\s+\[.\]\s/.test(line));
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
  // Enter on a checkbox toggles it. Tab moves to the action, which needs a
  // separate tap after Claude shows the selection and the cursor there.
  const canTab = /Tab\/Arrow keys to navigate|Tab to switch questions|←\/→ to switch/i.test(rest)
    || (/\[.\]/.test(lines[at]) && lines.slice(at + 1).some(line => /^\s*(Next|Submit)\s*$/.test(line)));
  const next = onAction >= 0 ? { label: actionRow.exec(lines[onAction])[1], key: "Enter" }
    : canTab ? { label: "Next", key: "Tab" } : null;
  return {
    text: head.map(line => line.slice(indent)).join("\n"),
    options,
    preview,
    // The action row sits one step below the last numbered option.
    cursor: Number(/([1-9])\./.exec(lines[at])[1]) + (onAction >= 0),
    next,
    cancel: /Esc to cancel/i.test(rest),
  };
}

const flat = text => text.replace(/\s+/g, " ").trim();

// The transcript supplies descriptions, but only the pane tells us what each
// key does. Join them only when the complete question and ordered labels agree.
export function matchingQuestion(last, menu) {
  if (!menu || menu.preview || menu.next || last?.t !== "ask" || last.plan || !last.toolId ||
      last.tail.length || last.questions.length !== 1) return null;
  const [q] = last.questions;
  if (typeof q.q !== "string" || !q.q.trim() || q.multiSelect || !q.options.length) return null;
  const text = flat(menu.text);
  if (text !== flat(q.q) && (!q.header || text !== flat(`Ask · ${q.header} ${q.q}`))) return null;
  if (menu.options.some((row, i) => row.key !== String(i + 1))) return null;
  for (const [i, option] of q.options.entries()) {
    const row = menu.options[i];
    if (!row || typeof option.label !== "string" || !option.label.trim() || option.preview ||
        flat(row.label) !== flat(`${row.key}. ${option.label}`)) return null;
  }
  const extras = menu.options.slice(q.options.length);
  if (extras.some(o => !/^\d\. (?:Type something(?: else)?\.?|Chat about this)$/.test(o.label))) return null;
  return q;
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
