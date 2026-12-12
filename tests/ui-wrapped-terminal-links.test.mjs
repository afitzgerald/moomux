import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, phoneUserAgents, touchscreen } from "./ui-browser.mjs";

const layouts = [
  ...phoneUserAgents.map(([name, userAgent]) => ({ name, userAgent, phone: true })),
  { name: "Mac", userAgent: "Macintosh", modifier: "Meta" },
  { name: "Windows", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", modifier: "Control" },
  { name: "Ubuntu", userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", modifier: "Control" },
];

for (const { name, userAgent, phone, modifier } of layouts) test(`${name} opens hard-row file links from the tapped cell`, async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent, hasTouch: !!phone, isMobile: !!phone,
    viewport: phone ? { width: 500, height: 852 } : { width: 1060, height: 800 } });
  await page.addInitScript(phone => {
    window.moomuxDesktop = !phone;
    localStorage.setItem("host", "fixture.invalid");
    window.reads = [];
    window.previews = [];
    window.moomuxAndroidTerminalPreview = {
      postMessage(data) {
        const { id } = JSON.parse(data);
        queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
      },
    };
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      if (method === "watch") args.snapshots.onmessage({
        sessions: [{ id: "wrapped", project: "Fixture", name: "Links" }], views: { wrapped: { state: "working" } },
      });
      if (method === "take_pairing_links") return [];
      if (method === "attach") {
        window.cols = args.request.cols;
        window.writeRows = text => args.bytes.onmessage(new TextEncoder().encode(text).buffer);
        return new Promise(() => {});
      }
      if (method === "resize") window.cols = args.cols;
      if (method === "phone_terminal_link") previews.push(args.destination.file.name);
      if (args?.action?.method === "ReadFile") {
        reads.push([args.host, args.action.args]);
        return { path: "/fixture/" + args.action.args.path.split("/").at(-1), data: btoa("fixture") };
      }
    } } };
  }, !!phone);

  await page.goto(appUrl);
  const session = page.getByRole("button", { name: "Links: working" });
  if (phone) await session.tap();
  else await session.click();
  await page.waitForFunction(() => typeof writeRows === "function" && cols >= 48);
  await page.locator(".xterm").evaluate(terminal => {
    const screen = terminal.querySelector(".xterm-screen");
    const viewport = terminal.querySelector(".xterm-viewport");
    const style = getComputedStyle(terminal);
    const cellWidth = screen.getBoundingClientRect().width / cols;
    const scrollbar = viewport.offsetWidth - viewport.clientWidth;
    const padding = parseInt(style.paddingLeft) + parseInt(style.paddingRight);
    terminal.parentElement.style.width = `${Math.ceil(cellWidth * 48) + padding + scrollbar}px`;
  });
  await page.waitForFunction(() => cols === 48, undefined, { timeout: 1800 });

  const touch = phone && await touchscreen(page);
  const pointAt = (row, column) => row.evaluate((el, column) => {
      const { left, width } = el.closest(".xterm-screen").getBoundingClientRect();
      const { top, height } = el.getBoundingClientRect();
      return { x: left + width / cols * (column + 0.5), y: top + height / 2 };
  }, column);
  async function hit(row, column) {
    const point = await pointAt(row, column);
    if (phone) {
      await touch.send("touchStart", [point]);
      await touch.send("touchEnd");
    } else {
      await page.mouse.move(point.x, point.y);
      await page.keyboard.down(modifier);
      try { await page.mouse.click(point.x, point.y); }
      finally { await page.keyboard.up(modifier); }
    }
  }

  const rows = page.locator(".xterm-rows > div");
  const exactRow = text => rows.filter({ hasText: new RegExp(text) });
  async function print(text) {
    // Clear both the grid and xterm's wrap state between transcripts.
    await page.evaluate(text => writeRows("\x1bc" + text), text);
  }
  async function open(row, column, path) {
    const count = await page.evaluate(() => reads.length);
    const shown = await page.evaluate(() => previews.length);
    await hit(row, column);
    await page.waitForFunction(count => reads.length > count, count, { timeout: 1800 });
    assert.deepEqual(await page.evaluate(count => reads.slice(count), count),
      [["fixture.invalid", { id: "wrapped", path }]]);
    if (name === "iPhone" && /\.html?$/i.test(path)) {
      // The iPhone sends HTML to Quick Look. The other layouts use the shared reader.
      await page.waitForFunction(([shown, filename]) => previews.length > shown && previews.at(-1) === filename,
        [shown, path.split("/").at(-1)]);
    } else {
      const back = page.getByRole("button", { name: "Back to terminal", exact: true });
      if (phone) await back.tap();
      else await back.click();
      await back.waitFor({ state: "hidden" });
    }
  }

  await print([
    "   Prompt delivery     Ready for review",
    "   confirmation",
    "   (.build/claude-",
    "   chat/",
    "   confirmation.htm",
    "   l)",
    "  ──────────────────  ──────────────────────────",
    "   confirmation.htm",
  ].join("\r\n"));
  const duplicated = exactRow("^\\s*confirmation\\.htm\\s*$");
  await open(duplicated.first(), 5, ".build/claude-chat/confirmation.html");
  await open(exactRow("\\(\\.build/claude-"), 3, ".build/claude-chat/confirmation.html");
  await open(exactRow("^\\s*chat/"), 5, ".build/claude-chat/confirmation.html");
  await open(exactRow("^\\s*l\\)"), 3, ".build/claude-chat/confirmation.html");
  await open(duplicated.last(), 5, "confirmation.htm");

  const osc = (target, label) => `\x1b]8;;${target}\x07${label}\x1b]8;;\x07`;
  await print([
    "Delivery report",
    "(.build/reports/",
    "review.html)",
    "  Final report              Ready",
    "  (.build/table/            status/current.txt",
    "  review.html)              Ready for review",
    "Inline label (.build/inline/",
    "summary.html)",
    "  (.build/complete.html)",
    "  (literal.txt)",
    "  (.build/explicit/",
    "  " + osc("file:///fixture/explicit.txt", "explicit.html)"),
    "  (.build/ambiguous/",
    "   shifted.html)",
    "  ssh://fixture.invalid/no.txt",
  ].join("\r\n"));
  await open(exactRow("^\\(\\.build/reports/"), 3, ".build/reports/review.html");
  await open(exactRow("^review\\.html\\)"), 3, ".build/reports/review.html");
  await open(exactRow("review\\.html\\).*Ready"), 4, ".build/table/review.html");
  await open(exactRow("status/current"), 30, "status/current.txt");
  await open(exactRow("Inline label"), 15, ".build/inline/summary.html");
  await open(exactRow("summary\\.html"), 4, ".build/inline/summary.html");
  await open(exactRow("complete\\.html"), 4, "(.build/complete.html)");
  await open(exactRow("literal\\.txt"), 4, "(literal.txt)");
  await open(exactRow("explicit\\.html"), 4, "/fixture/explicit.txt");
  await open(exactRow("shifted\\.html"), 5, "shifted.html)");

  const before = await page.evaluate(() => reads.length);
  await hit(exactRow("ssh://fixture"), 5);
  await page.waitForTimeout(350);
  const cols = await page.evaluate(() => window.cols);
  // No CRLF at the split, so the same plausible fragments are soft-wrapped.
  await print(" ".repeat(cols - 9) + "(.build/a" + "review.html)");
  await hit(exactRow("^review\\.html\\)"), 3);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => reads.length), before);

  await print("(.build/reports/\r\nbefore.html)");
  const opener = exactRow("^\\(\\.build/reports/");
  const point = await pointAt(opener, 3);
  await page.mouse.move(point.x, point.y);
  await page.locator(".xterm-cursor-pointer").waitFor();
  await page.evaluate(() => writeRows("\x1b[2;1H\x1b[2Kupdated.html)"));
  await exactRow("^updated\\.html\\)").waitFor();
  await open(opener, 3, ".build/reports/updated.html");
});
