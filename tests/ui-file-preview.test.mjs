import assert from "node:assert/strict";
import test from "node:test";
import { engine, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";

const files = {
  "release.MD": `<!-- Generated release notes -->
# Release notes

## What's changed

- Render **Markdown** right from the terminal.
- Read structured data without leaving the session.
- Follow [the changelog](https://example.invalid/changes).

Documentation: https://example.invalid/documentation/preview/formats

| Format | Preview |
| --- | ---: |
| Markdown | Formatted document |
| CSV and TSV | Table |
| JSON | Indented source |

> Use **View source** to see the original document.

~~~sh
moomux --help
~~~

<b>Raw HTML</b>
`,
  "config.json": '{"revision":9007199254740993,"revision":2,"options": { },"literal":"[1,2]"}',
  "report.csv": 'Name,Notes\r\n"Café, west","Line one\nLine ""two"""\r\nExtra,\r\n',
  "report.tsv": "Name\tNotes\nCafé\t<b>Plain cell</b>\n",
  "broken.json": '{"unfinished":',
  "broken.csv": 'One,Two\n"Missing close',
  "plain.txt": "# Plain text\n<b>Still plain</b>",
  "empty.md": "",
};
const platforms = [
  ["Mac", "Macintosh", "Meta"],
  ...phoneUserAgents,
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Control"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)", "Control"],
];

for (const [platform, userAgent, modifier] of platforms) {
  test(`${platform} terminal previews Markdown, JSON and delimited text`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const phone = !modifier;
    const page = await browser.newPage({
      userAgent, isMobile: phone, hasTouch: phone, colorScheme: "light",
      viewport: phone ? { width: 393, height: 852 } : { width: 1060, height: 850 },
    });
    const data = Object.fromEntries(Object.entries(files).map(([name, text]) =>
      [name, Buffer.from(text).toString("base64")]));
    await page.addInitScript(({ desktop, android, data }) => {
      window.moomuxDesktop = desktop;
      localStorage.setItem("host", "fixture.invalid");
      window.opened = [];
      if (android) window.moomuxAndroidTerminalPreview = {
        postMessage(message) {
          const { id, url } = JSON.parse(message);
          if (url) opened.push(url);
          queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id }) }));
        },
      };
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        if (method === "watch") {
          args.snapshots.onmessage({ sessions: [{ id: "7", name: "Links", project: "Fixture" }],
            views: { 7: { state: "working" } } });
        }
        if (method === "attach") {
          args.bytes.onmessage(new TextEncoder().encode(Object.keys(data).join("\r\n")).buffer);
          return new Promise(() => {});
        }
        if (method === "open_external_url") opened.push(args.url);
        if (args?.action?.method === "ReadFile") {
          const { path } = args.action.args;
          return { path: `/fixture/${path}`, data: data[path] };
        }
      } } };
    }, { desktop: !phone, android: platform === "Android", data });
    await gotoStoredApp(page, { csp: true });
    const press = locator => phone ? locator.tap() : locator.click();
    await press(page.getByRole("button", { name: "Links: working" }));
    const reader = page.locator("#file-sheet");
    const body = reader.getByRole("region", { name: "File contents" });
    const raw = body.locator("#file-content");
    const button = name => reader.getByRole("button", { name, exact: true });
    async function open(name) {
      const row = page.locator(".xterm-rows > div").filter({ hasText: name });
      const position = { x: 9, y: 5 };
      if (phone) await row.tap({ position, force: true });
      else {
        await row.hover({ position, force: true });
        await row.click({ position, modifiers: [modifier], force: true });
      }
      await reader.getByRole("heading", { name, exact: true }).waitFor();
    }
    async function close() {
      await press(button("Back to terminal"));
      await reader.waitFor({ state: "hidden" });
      await page.waitForFunction(() => !document.querySelector(".terminal-surface").inert);
    }

    await open("release.MD");
    await body.getByRole("heading", { name: "Release notes", level: 1 }).waitFor();
    assert.equal(await body.getByRole("listitem").count(), 3);
    assert.equal(await body.locator("strong").first().textContent(), "Markdown");
    assert.equal(await body.locator("pre code").textContent(), "moomux --help\n");
    // Only chat acts on a column's written alignment.
    assert.deepEqual(await body.locator("tbody tr").first().locator("td").evaluateAll(all => all.map(c => getComputedStyle(c).textAlign)), ["start", "start"]);
    assert.equal(await body.locator("b").count(), 0);
    assert.match(await body.textContent(), /<b>Raw HTML<\/b>/);
    assert.doesNotMatch(await body.textContent(), /Generated release notes/);
    assert.equal(await body.getByRole("link", { name: /documentation\/preview/ }).count(), 1);
    if (process.env.FILE_PREVIEW_SHOTS && platform === "Mac") {
      for (const mode of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: mode });
        await page.screenshot({ path: `${process.env.FILE_PREVIEW_SHOTS}/preview-${engine}-${mode}.png` });
      }
    }
    const before = page.url();
    await press(body.getByRole("link", { name: "the changelog" }));
    await page.waitForFunction(() => opened.length === 1);
    assert.deepEqual(await page.evaluate(() => opened), ["https://example.invalid/changes"]);
    assert.equal(page.url(), before);
    await press(button("View source"));
    assert.equal(await raw.textContent(), files["release.MD"]);
    await press(button("View preview"));
    await body.getByRole("heading", { name: "Release notes" }).waitFor();
    await press(button("View source"));
    await close();

    await open("config.json");
    assert.equal(await raw.textContent(),
      '{\n  "revision": 9007199254740993,\n  "revision": 2,\n  "options": {},\n  "literal": "[1,2]"\n}');
    await press(button("View source"));
    assert.equal(await raw.textContent(), files["config.json"]);
    await close();

    await open("report.csv");
    assert.deepEqual(await body.getByRole("columnheader").allTextContents(), ["Name", "Notes"]);
    assert.deepEqual(await body.getByRole("cell").allTextContents(), ["Café, west", 'Line one\nLine "two"', "Extra", ""]);
    await press(button("View source"));
    assert.equal(await raw.textContent(), files["report.csv"]);
    await close();

    await open("report.tsv");
    assert.deepEqual(await body.getByRole("cell").allTextContents(), ["Café", "<b>Plain cell</b>"]);
    assert.equal(await body.locator("b").count(), 0);
    await close();

    for (const name of ["broken.json", "broken.csv", "plain.txt", "empty.md"]) {
      await open(name);
      assert.equal(await raw.textContent(), files[name]);
      assert.equal(await button("View source").count(), 0);
      if (name === "empty.md") assert.equal(await body.getByRole("status").textContent(), "Empty file");
      await close();
    }
  });
}
