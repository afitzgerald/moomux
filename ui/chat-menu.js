// A Claude Code menu read off its pane: a question, a permission prompt, a
// plan to approve. A digit key picks an option, so each numbered option is a
// button. The options share the column of the selected one (❯ 1.), which
// keeps numbered lines above them, such as a plan's steps, out.
const rule = line => /^\s*─/.test(line);

export function readMenu(screen) {
  const lines = String(screen || "").replace(/\s+$/, "").split("\n");
  const at = lines.findLastIndex(line => /^\s*❯\s*[1-9]\.\s/.test(line));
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
    else if (!options.length && !rule(line) && !/^\s*╌+\s*$/.test(line)) head.push(line.trimEnd());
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
    next: /Tab\/Arrow keys to navigate|Tab to switch questions/.test(rest),
    cancel: /Esc to cancel/.test(rest),
  };
}
