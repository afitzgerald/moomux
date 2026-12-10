// The site: docs/index.html, which GitHub Pages serves from the docs folder of main.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./ui-browser.mjs";

const site = new URL("../docs/index.html", import.meta.url).href;

async function open(t, width) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(site);
  // Pictures below the first screen load lazily. Load them all before measuring.
  await page.evaluate(() => Promise.all([...document.images].map(img => {
    img.loading = "eager";
    return img.decode().catch(() => {});
  })));
  return page;
}

for (const [name, width] of [["a desktop", 1280], ["a phone", 393]]) test(`the site fits ${name} and shows every picture`, async t => {
  const page = await open(t, width);
  assert.deepEqual(await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    broken: [...document.images].filter(img => !img.naturalWidth).map(img => img.getAttribute("src")),
    // A width and height that disagree with the file stretch the picture.
    stretched: [...document.images].filter(img =>
      Math.abs(img.getAttribute("width") / img.getAttribute("height") - img.naturalWidth / img.naturalHeight) > .01)
      .map(img => img.getAttribute("src")),
  })), { overflow: 0, broken: [], stretched: [] });
});

test("the site's links to its own files, its anchors and its own addresses are right", async t => {
  const page = await open(t, 1280);
  const { local, anchors, canonical, ogUrl, ogImage } = await page.evaluate(() => {
    const meta = name => document.querySelector(`meta[property="${name}"]`).content;
    return {
      local: [...document.querySelectorAll("a[href], link[href]")].map(el => el.href).filter(href => href.startsWith("file:")),
      anchors: [...document.querySelectorAll('a[href^="#"]')].map(a => a.hash).filter(hash => !document.querySelector(hash)),
      canonical: document.querySelector("link[rel=canonical]").href, ogUrl: meta("og:url"), ogImage: meta("og:image"),
    };
  });
  for (const href of local) assert.ok(existsSync(fileURLToPath(href.split("#")[0])), `${href} has no file`);
  assert.deepEqual(anchors, []);
  assert.equal(ogUrl, canonical);
  // A link preview needs the picture's full address, so it must be a file this folder publishes.
  assert.ok(ogImage.startsWith(canonical) && existsSync(new URL(ogImage.slice(canonical.length), site)), `${ogImage} is not in docs/`);
  // GitHub Pages serves a project at <owner>.github.io/<repository>/ and does not redirect after a
  // rename or a transfer. In CI the event names the repository. Once Pages is on there, the page's
  // addresses must follow that name. A fork keeps the addresses of the repository it came from.
  const [, owner, repo] = canonical.match(/^https:\/\/([^.]+)\.github\.io\/([^/]+)\/$/) ?? [];
  const repository = process.env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).repository;
  if (owner && repository?.has_pages && !repository.fork) {
    assert.equal(`${owner}/${repo}`, repository.full_name.toLowerCase(),
      "Pages serves this repository under its new name: change rel=canonical, og:url and og:image in docs/index.html");
    t.diagnostic(`the site's address matches ${repository.full_name}`);
  }
});
