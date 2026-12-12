// Sample sessions for the in-app demo (demo-core.js). Invented projects and names only.
const minutes = n => new Date(Date.now() - n * 60000).toISOString();
const root = "/home/demo/work";

export const config = {
  project_emoji: { "shop-web": "🛒", "billing-api": "🧾" },
  cfg: {
    projects: { "shop-web": { base_branch: "main", agent: "claude" }, "billing-api": { base_branch: "main", agent: "claude" } },
    order: ["shop-web", "billing-api"], auto_submit_default: true,
  },
};
export const agents = { agents: [{ name: "claude", thinking: ["high"] }, { name: "codex" }] };

// state, quip, pr: the Watch view. files: path -> [before, after]; local: the uncommitted paths.
// story: the prompt and the agent's steps, shown in both the terminal and the chat.
const samples = [
  {
    project: "shop-web", name: "Fix checkout total rounding", branch: "fix/checkout-rounding", agent: "claude",
    ticket: "SHOP-212", pr: "https://example.com/shop-web/pull/128", state: "needs-input",
    quip: "Round half-up or to even?",
    view: { pr: { state: "OPEN", mergeable: "MERGEABLE", ci: "PASSING", unresolved: 1, checks: [
      { workflow: "CI", name: "unit tests", started_at: minutes(42), completed_at: minutes(39) },
      { workflow: "CI", name: "lint", started_at: minutes(42), completed_at: minutes(41) },
      { workflow: "Preview", name: "deploy", started_at: minutes(42), completed_at: minutes(37) },
    ] } },
    files: {
      "src/cart/total.ts": [
        "export function cartTotal(lines: Line[]): number {\n  let total = 0;\n  for (const line of lines) {\n    total += Math.round(line.price * line.quantity * 100) / 100;\n  }\n  return total;\n}\n",
        "export function cartTotal(lines: Line[]): number {\n  let cents = 0;\n  for (const line of lines) {\n    cents += line.priceCents * line.quantity;\n  }\n  return roundCents(cents) / 100;\n}\n",
      ],
      "src/cart/total.test.ts": [
        "test(\"sums lines\", () => {\n  expect(cartTotal([line(1.1, 3)])).toBe(3.3);\n});\n",
        "test(\"sums lines\", () => {\n  expect(cartTotal([line(110, 3)])).toBe(3.3);\n});\n\ntest(\"rounds once, at the end\", () => {\n  expect(cartTotal([line(33, 1), line(33, 2)])).toBe(0.99);\n});\n",
      ],
    },
    local: ["src/cart/total.test.ts"], commits: 2,
    story: {
      prompt: "The checkout total is off by a cent on some carts. Fix it.",
      steps: [
        { tool: "Read", summary: "src/cart/total.ts", result: "Read 7 lines" },
        { text: "Each line is rounded before the sum, so small errors add up. I'll keep cents as integers and round once." },
        { tool: "Edit", summary: "src/cart/total.ts", result: "Updated with 3 additions and 3 removals" },
        { tool: "Bash", summary: "npm test -- cart", result: "2 passed" },
        { text: "Tests pass. One question before I push: should half a cent round **half-up** or **to even**?" },
      ],
    },
  },
  {
    project: "shop-web", name: "Dark mode for product cards", branch: "feat/dark-product-cards", agent: "claude",
    state: "working", quip: "Restyling the price badge",
    files: {
      "src/components/ProductCard.css": [
        ".card {\n  background: #fff;\n  color: #1d1d1f;\n}\n\n.price {\n  color: #0a7d32;\n}\n",
        ".card {\n  background: var(--surface);\n  color: var(--text);\n}\n\n.price {\n  color: var(--positive);\n}\n",
      ],
    },
    local: ["src/components/ProductCard.css"], commits: 0,
    story: {
      prompt: "Add dark mode to the product cards. Use the theme variables.",
      steps: [
        { tool: "Grep", summary: "#fff in src/components", result: "Found 4 files" },
        { tool: "Edit", summary: "src/components/ProductCard.css", result: "Updated with 3 additions and 3 removals" },
        { text: "Cards now follow the theme. Next: the price badge, which still has a fixed green." },
      ],
    },
  },
  {
    project: "shop-web", name: "Faster search suggestions", branch: "perf/search-suggest", agent: "codex",
    pr: "https://example.com/shop-web/pull/131", state: "done", quip: "p95 down from 480 ms to 90 ms",
    view: { pr: { state: "OPEN", mergeable: "MERGEABLE", ci: "PENDING", unresolved: 0, checks: [
      { workflow: "CI", name: "unit tests", started_at: minutes(6), completed_at: minutes(3) },
      { workflow: "CI", name: "e2e", started_at: minutes(6), completed_at: null },
    ] } },
    files: {
      "src/search/suggest.ts": [
        "export async function suggest(query: string) {\n  const rows = await db.products.findAll();\n  return rows.filter(p => p.name.includes(query)).slice(0, 8);\n}\n",
        "export async function suggest(query: string) {\n  if (query.length < 2) return [];\n  return db.products.search(query, { limit: 8 });\n}\n",
      ],
    },
    local: [], commits: 1,
    story: {
      prompt: "Search suggestions feel slow. Find out why and fix it.",
      steps: [
        { tool: "Bash", summary: "npm run bench -- suggest", result: "p95 480 ms" },
        { text: "It loads every product and filters in memory. The index can do this." },
        { tool: "Edit", summary: "src/search/suggest.ts", result: "Updated with 2 additions and 2 removals" },
        { tool: "Bash", summary: "npm run bench -- suggest", result: "p95 90 ms" },
        { text: "Done: p95 is down from 480 ms to 90 ms. I opened pull request #131." },
      ],
    },
  },
  {
    project: "shop-web", name: "Upgrade the image client", branch: "chore/image-client", agent: "claude",
    state: "parked", quip: "", files: {}, local: [], commits: 0,
  },
  {
    project: "billing-api", name: "Retry failed webhooks", branch: "fix/webhook-retry", agent: "claude",
    state: "working", quip: "Writing the backoff test",
    files: {
      "app/webhooks/deliver.py": [
        "def deliver(event):\n    response = post(event.url, event.payload)\n    response.raise_for_status()\n",
        "def deliver(event, attempt=0):\n    response = post(event.url, event.payload)\n    if response.status_code >= 500 and attempt < 5:\n        schedule(deliver, event, attempt + 1, delay=2 ** attempt)\n        return\n    response.raise_for_status()\n",
      ],
    },
    local: ["app/webhooks/deliver.py"], commits: 0,
    story: {
      prompt: "Webhook deliveries fail for good on one 502. Retry them with backoff.",
      steps: [
        { tool: "Read", summary: "app/webhooks/deliver.py", result: "Read 3 lines" },
        { tool: "Edit", summary: "app/webhooks/deliver.py", result: "Updated with 4 additions and 1 removal" },
        { text: "Retries now back off 1, 2, 4, 8 and 16 seconds. Writing a test for the backoff next." },
      ],
    },
  },
  {
    project: "billing-api", name: "Invoice PDF footer", branch: "feat/invoice-footer", agent: "claude",
    ticket: "BILL-87", state: "needs-input", quip: "Which tax line goes in the footer?",
    files: {
      "app/invoices/footer.html": [
        "<footer>\n  <p>Thank you for your business.</p>\n</footer>\n",
        "<footer>\n  <p>Thank you for your business.</p>\n  <p>{{ tax_line }}</p>\n</footer>\n",
      ],
    },
    local: ["app/invoices/footer.html"], commits: 0,
    story: {
      prompt: "Add the tax registration line to the invoice PDF footer.",
      steps: [
        { tool: "Read", summary: "app/invoices/footer.html", result: "Read 3 lines" },
        { text: "The settings have two tax lines: the VAT number and the local sales tax ID. Which one should the footer show?" },
      ],
      question: { header: "Tax registration", question: "Which tax ID should the footer show?", options: [
        { label: "VAT number", description: "Use the VAT registration number from the invoice settings." },
        { label: "Local sales tax ID", description: "Use the registration for the invoice’s local tax jurisdiction." },
      ] },
    },
  },
  {
    project: "billing-api", name: "Plan price migration", branch: "chore/plan-prices", agent: "codex",
    pr: "https://example.com/billing-api/pull/64", state: "done", quip: "Merged; old prices kept for current customers",
    view: { pr: { state: "MERGED", mergeable: "MERGEABLE", ci: "PASSING", unresolved: 0 } },
    files: {}, local: [], commits: 0,
    story: {
      prompt: "Move plan prices into the plans table. Keep current customers on their price.",
      steps: [
        { tool: "Bash", summary: "alembic revision -m \"plan prices\"", result: "Generated migration 0042" },
        { text: "The migration copies prices into the table and keeps each subscription's current price. Merged." },
      ],
    },
  },
  {
    project: "billing-api", name: "Proration spike", branch: "spike/proration", agent: "claude",
    archived: true, state: "parked", quip: "", files: {}, local: [], commits: 0,
  },
  {
    project: "shop-web", name: "Explore Chat features", branch: "demo/chat", agent: "claude",
    state: "done", quip: "Review a patch, a diagram, and an image",
    pr: "https://example.com/shop-web/pull/132",
    view: { pr: { state: "OPEN", mergeable: "MERGEABLE", ci: "PASSING", unresolved: 0 } },
    files: { "src/cart/format.ts": ["export const format = cents => '$' + cents / 100;\n",
      "export const format = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);\n"] },
    local: ["src/cart/format.ts"], commits: 0,
    story: {
      prompt: "Make checkout totals easier to scan and show me how to review the change.",
      earlier: [
        { role: "user", text: "Can we display every checkout total with two decimal places?" },
        { role: "assistant", text: "Yes. The formatter can change while the cart still stores whole cents." },
      ],
      recap: { request: "Make checkout totals easier to scan.", latest: "The formatter and sample preview are ready.", files: ["src/cart/format.ts"] },
      suggestion: "Show me the updated total.",
      steps: [
        { tool: "ExitPlanMode", input: { plan: "# Checkout display\n\n1. Keep the cart in cents.\n2. Format the total when drawing the checkout." }, result: "User approved your plan." },
        { text: "I’ll keep calculations separate from formatting.\n\n```mermaid\nflowchart LR\n  Cents --> Formatter --> Checkout\n```" },
        { tool: "Edit", summary: "src/cart/format.ts", result: "Updated the total formatter.", patch: [{
          file: "src/cart/format.ts", hunks: [{ old_start: 1, new_start: 1, lines: [
            "-export const format = cents => '$' + cents / 100;",
            "+export const format = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);",
          ] }],
        }] },
        { tool: "Bash", summary: "Run checkout tests", input: { description: "Run checkout tests", command: "npm test -- checkout" }, result: "3 checks passed." },
        { text: "The **checkout tests passed**.\n\n| Cents | Display |\n| ---: | ---: |\n| 5 | $0.05 |\n| 1299 | $12.99 |\n\n```js\nformat(1299) // $12.99\n```" },
        { text: "Here’s a sample image to open and zoom.\n\n![Sample image](./sample.png)\n\nUse **Quote** to turn part of this reply into a draft, or send a message to try delivery. The Invoice PDF footer chat has a question waiting for an answer." },
      ],
    },
  },
];

export const sessions = [], views = {}, git = {}, stories = {};
samples.forEach((s, i) => {
  const id = `demo-${i + 1}`;
  const worktree = `${root}/${s.project}/${s.branch.split("/").pop()}`;
  sessions.push({ id, project: s.project, name: s.name, branch: s.branch, agent: s.agent, worktree_path: worktree,
    tmux_session: `${s.project}-${i + 1}`, created_at: minutes(60 * (i + 2)),
    ...(s.ticket && { ticket: s.ticket }), ...(s.pr && { pr: s.pr }), ...(s.archived && { archived: true }) });
  views[id] = { id, state: s.state, quip: s.quip, git_ok: true, dirty: s.local.length > 0, unpushed: s.commits > 0, ...s.view };
  git[id] = { files: s.files, local: s.local, commits: s.commits };
  if (s.story) stories[id] = s.story;
});
