// The agent's plan as data. Most agents write it as a list in a message; some keep one with a tool.
// An item is { text, state }, and its state is one of these.
export const stateWords = { done: "Done", now: "In progress", todo: "To do", failed: "Failed" };
export const isOpen = item => item.state === "now" || item.state === "todo";

// The state that a list item starts with ("[x]", "[ ]", "✓", "●", "○", "✗"), if any. The mark goes: an icon shows it.
export function takeState(li) {
  const first = (li.firstChild?.nodeName === "P" ? li.firstChild : li).firstChild;
  const mark = first?.nodeType === Node.TEXT_NODE && /^(\[[ x]\]|[✓✔✅☑●○☐✗✘❌])\uFE0F?\s+/i.exec(first.data);
  if (!mark) return null;
  first.data = first.data.slice(mark[0].length);
  return /[✗✘❌]/.test(mark[1]) ? "failed" : mark[1] === "●" ? "now" : /[○☐ ]/.test(mark[1]) ? "todo" : "done";
}

// Two texts name the same step when they share at least half of the shorter one's words: "Run the tests", "Ran all the tests".
const words = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [text]);
function likeness(a, b) {
  const [x, y] = [words(a), words(b)];
  return [...x].filter(word => y.has(word)).length / Math.min(x.size, y.size);
}
// Whether a list with nothing left to do finishes the plan: it has each step the plan still had open, every one an item of its own.
function finishes(items, plan) {
  const left = items.map(item => item.text), open = plan.items.filter(isOpen);
  return open.length > 0 && open.every(({ text }) => {
    const scores = left.map(other => likeness(text, other)), best = Math.max(...scores);
    if (best < .5) return false;
    left.splice(scores.indexOf(best), 1);
    return true;
  });
}

// The plan in a message, or null: its last list of three or more items that all start with a state. Only a list of
// its own counts, not one in code, in a quote or inside another list. A list with nothing left to do is a report,
// unless it finishes the plan already `shown`. A wrong plan is worse than none.
const marked = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]|[✓✔✅☑●○☐✗✘❌])/gim;
export function writtenPlan(text, html, cut, shown) {
  if ((text.match(marked) || []).length < 3) return null;
  const body = document.createElement("template");
  body.innerHTML = html;
  for (const list of [...body.content.children].reverse()) {
    // A message cut short can end in the middle of its list.
    if (!["ul", "ol"].includes(list.localName) || (cut && !list.nextElementSibling)) continue;
    const items = [...list.children].map(li => ({ state: takeState(li), text: (li.querySelector(":scope > p") || li).textContent.replace(/\s+/g, " ").trim() }));
    if (items.length < 3 || !items.every(item => item.state && item.text)) continue;
    if (items.some(isOpen) || (shown && finishes(items, shown))) return items;
  }
  return null;
}

// The plan in a call: Claude's TodoWrite, or Codex's update_plan. An empty list means there is none any more; null means
// the call says nothing about a plan, or nothing that can be read.
const toolStates = new Map([["pending", "todo"], ["in_progress", "now"], ["completed", "done"]]);
export function toolPlan(tool, args) {
  const list = tool === "TodoWrite" ? args?.todos : tool === "update_plan" ? args?.plan : null;
  if (!Array.isArray(list)) return null;
  const items = list.map(entry => {
    const text = entry?.content ?? entry?.step;
    return { text: typeof text === "string" ? text.trim() : "", state: toolStates.get(entry?.status) };
  });
  return items.every(item => item.text && item.state) ? items : null;
}
