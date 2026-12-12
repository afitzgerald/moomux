import assert from "node:assert/strict";
import test from "node:test";
import { matchingQuestion, readMenu } from "../ui/chat-menu.js";

const menu = readMenu("───────\n ☐ Time\n│ Which\n│ delay?\n❯ 1. One second\n  2. Backoff\n  3. Type something.\n  4. Chat about this\nEsc to cancel");
const question = { header: "Time", q: "Which delay?", options: [{ label: "One second" }, { label: "Backoff" }] };
const ask = { t: "ask", toolId: "q1", questions: [question], tail: [] };

test("a matching single choice accepts wrapped questions and the current Ask header", () => {
  assert.equal(matchingQuestion(ask, menu), question);
  assert.equal(matchingQuestion(ask, { ...menu, text: "Ask · Time\nWhich delay?" }), question);
});

test("only an unanswered, unambiguous single choice may replace its transcript card", () => {
  for (const change of [
    { plan: true }, { toolId: null }, { tail: [{ k: "answer" }] }, { tail: [{ k: "cut" }] },
    { questions: [question, question] }, { questions: [{ ...question, multiSelect: true }] },
    { questions: [{ ...question, q: 123 }] },
    { questions: [{ ...question, options: [{ label: "One second", preview: "example" }, question.options[1]] }] },
  ]) assert.ok(!matchingQuestion({ ...ask, ...change }, menu), JSON.stringify(change));

  for (const change of [
    { preview: true }, { next: { label: "Next", key: "Tab" } }, { text: "Proceed?" },
    { text: "Other question: Which delay?" }, { text: "Ask · Other\nWhich delay?" },
    { options: menu.options.slice(0, 1) }, { options: [...menu.options].reverse() },
    { options: [...menu.options, { key: "5", label: "5. Allow" }] },
    { options: [...menu.options, { key: "1", label: "1. Chat about this" }] },
    { options: [{ key: "1", label: "1. [ ] One second" }, menu.options[1]] },
  ]) assert.ok(!matchingQuestion(ask, { ...menu, ...change }), JSON.stringify(change));
});
