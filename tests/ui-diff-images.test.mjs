import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { appUrl, gotoStoredApp, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

const base = "b".repeat(40);

// A solid-colour RGB PNG, as base64.
function png(width, height, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const before = png(160, 100, [200, 60, 60]);
const after = png(160, 100, [60, 160, 90]);
const added = png(120, 120, [60, 110, 200]);

const files = [
  { path: "docs/mac.png", status: "modified", binary: true, additions: 0, deletions: 0, patch: null },
  { path: "docs/new.png", status: "added", binary: true, additions: 0, deletions: 0, patch: null },
  { path: "docs/old.png", status: "removed", binary: true, additions: 0, deletions: 0, patch: null },
];
const patch = "diff --git a/docs/mac.png b/docs/mac.png\nBinary files a/docs/mac.png and b/docs/mac.png differ\n" +
  "diff --git a/docs/new.png b/docs/new.png\nnew file mode 100644\nBinary files /dev/null and b/docs/new.png differ\n" +
  "diff --git a/docs/old.png b/docs/old.png\ndeleted file mode 100644\nBinary files a/docs/old.png and /dev/null differ\n";

// Answers ReadFile from the working images and ReadBaseFile from the images at `base`.
function readImage(action, root, images) {
  const { method, args } = action;
  window.reads.push(action);
  if (method === "ReadFile") return { path: args.path, data: images.working[args.path.slice(root.length + 1)] };
  const data = images.base[args.path];
  return data ? { ok: true, commit: args.commit, data } : { ok: false };
}
const images = { working: { "docs/mac.png": after, "docs/new.png": added },
  base: { "docs/mac.png": before, "docs/old.png": png(80, 80, [120, 120, 120]) } };

async function shot(page, name) {
  if (!process.env.DIFF_IMAGE_SHOTS) return;
  await mkdir(process.env.DIFF_IMAGE_SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.DIFF_IMAGE_SHOTS}/${name}.png` });
}

test("phone Changes shows binary images inline and reads them only once the file is open", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const root = "/worktrees/parked";
  for (const [name, userAgent] of phoneUserAgents) {
    await t.test(name, async t => {
      const page = await browser.newPage({ userAgent, viewport: { width: 393, height: 852 }, hasTouch: true });
      t.after(() => page.close());
      await page.addInitScript({ content: `window.readImage = ${readImage}` });
      await page.addInitScript(({ root, result, images }) => {
        if (!localStorage.getItem("host")) localStorage.setItem("host", "fixture.example");
        window.reads = [];
        window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
          switch (command) {
            case "watch":
              args.snapshots.onmessage({ sessions: [{ id: "7", name: "Offline work", project: "Tools", worktree_path: root }],
                views: { 7: { state: "parked" } } });
              return new Promise(() => {});
            case "session_action": {
              const { method } = args.action;
              if (method === "Themes") return { themes: [] };
              if (method === "Config") return { cfg: { projects: { Tools: {} } } };
              if (method === "Changes") throw 'unknown method "Changes"';
              if (method === "Diff") return { ok: true, base: "main", ...result };
              if (["ReadFile", "ReadBaseFile"].includes(method)) return readImage(args.action, root, images);
              return { ok: false };
            }
            default: return [];
          }
        } } };
      }, { root, result: { patch, hunkwork_files: files, base_commit: base }, images });
      await page.goto(appUrl);
      page.setDefaultTimeout(5000);
      const button = label => page.getByRole("button", { name: label, exact: true });
      await button("Offline work: parked").tap();
      await button("Actions…").tap();
      await page.locator("#manage-sheet").getByRole("button", { name: "View Changes", exact: true }).tap();
      await page.locator("#diff-sheet[open]").waitFor();
      await page.locator("#diff-list [data-list-path]").first().waitFor();
      assert.deepEqual(await page.evaluate(() => reads), [], "the file list reads no images");
      await page.locator('#diff-list [data-list-path="docs/mac.png"] button[data-open-diff]').tap();
      const region = page.getByRole("region", { name: "Changes in docs/mac.png" });
      await region.locator('figure[data-side="after"] img').waitFor();
      assert.equal(await region.locator('figure[data-side="before"] img').getAttribute("src"), `data:image/png;base64,${before}`);
      assert.equal(await region.locator('figure[data-side="after"] img').getAttribute("src"), `data:image/png;base64,${after}`);
      assert.equal(await region.locator("figcaption").allTextContents().then(list => list.join()), "Before,After");
      await page.waitForFunction(() => document.querySelectorAll(".diff-image img").length &&
        [...document.querySelectorAll(".diff-image img")].every(image => image.complete && image.naturalWidth));
      await shot(page, name === "iPhone" ? "img-ios" : "img-android");
      const macReads = await page.evaluate(() => reads.filter(read => read.args.path.endsWith("docs/mac.png")));
      assert.deepEqual(macReads.sort((a, b) => a.method.localeCompare(b.method)), [
        { method: "ReadBaseFile", args: { id: "7", path: "docs/mac.png", commit: base } },
        { method: "ReadFile", args: { id: "7", path: `${root}/docs/mac.png` } },
      ]);
      // An added file has no old side to read.
      await button("Next file").tap();
      const fresh = page.getByRole("region", { name: "Changes in docs/new.png" });
      await fresh.locator('figure[data-side="after"] img').waitFor();
      assert.equal(await fresh.locator('figure[data-side="before"]').count(), 0);
      assert.equal(await page.evaluate(() => reads.filter(read => read.method === "ReadBaseFile" &&
        read.args.path === "docs/new.png").length), 0);
    });
  }
});

test("desktop Changes shows binary images inline and reads a collapsed file only once expanded", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const userAgent of ["Macintosh", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]) {
    await t.test(userAgent, async t => {
      const page = await browser.newPage({ userAgent, colorScheme: "dark", viewport: { width: 1260, height: 800 } });
      t.after(() => page.close());
      const fixture = demoBrowserFixture({ desktop: true });
      const root = fixture.sessions[0].worktree_path;
      await page.addInitScript({ content: `window.readImage = ${readImage}` });
      await page.addInitScript(({ fixture, root, result, images }) => {
        window.moomuxDesktop = window.moomuxLocalSocket = true;
        window.moomuxSandboxed = true;
        window.reads = [];
        window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
          if (method === "watch") args.snapshots.onmessage(fixture);
          if (["watch", "attach"].includes(method)) return new Promise(() => {});
          if (method === "take_pairing_links") return [];
          if (method === "session_action") {
            if (["ReadFile", "ReadBaseFile"].includes(args.action.method)) return readImage(args.action, root, images);
            return {};
          }
          if (method !== "local_changes") return;
          if (args.request.kind === "working") return result;
          return { commits: [], more: false };
        } } };
      }, { fixture, root, result: { ok: true, hunkwork_files: files, patch: null, base_commit: base }, images });
      await gotoStoredApp(page, { csp: true });
      page.setDefaultTimeout(5000);
      await page.locator('#sessions .row[data-session-id="0"]').click();
      await page.getByRole("button", { name: "Changes", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Changes", exact: true });
      await dialog.locator('figure[data-side="after"] img[alt="After: docs/mac.png"]').waitFor();
      await dialog.locator('img[alt="After: docs/new.png"]').waitFor();
      assert.equal(await dialog.locator('img[alt="Before: docs/mac.png"]').getAttribute("src"), `data:image/png;base64,${before}`);
      assert.equal(await dialog.locator('img[alt="After: docs/mac.png"]').getAttribute("src"), `data:image/png;base64,${after}`);
      assert.equal(await dialog.getByText("Binary file.", { exact: true }).count(), 0);
      // The deleted file starts collapsed, so its old image waits for Show diff.
      const oldReads = () => page.evaluate(() => reads.filter(read => read.args.path.endsWith("docs/old.png")).length);
      assert.equal(await oldReads(), 0);
      await page.waitForFunction(() => [...document.querySelectorAll(".diff-image img")].every(image => image.complete && image.naturalWidth));
      const os = userAgent.includes("Windows") ? "win" : userAgent.includes("Ubuntu") ? "ubuntu" : "mac";
      await shot(page, `img-${os}`);
      await dialog.getByRole("button", { name: "Show diff" }).click();
      await dialog.locator('img[alt="Before: docs/old.png"]').waitFor();
      assert.equal(await oldReads(), 1);
    });
  }
});
