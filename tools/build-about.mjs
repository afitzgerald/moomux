import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { tagline } from "../ui/brand.mjs";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const section = (name, text) => `<details><summary>${escape(name)}</summary><pre>${escape(text)}</pre></details>`;
const license = read("LICENSE");
// Vite lists every bundled package in dist/LICENSE.md; keep the ones the loop below did not already cover.
const rowMenuNotices = () => read("dist/LICENSE.md").split(/^(?=## )/m)
  .filter(block => !listed.has(block.match(/^## (\S+)/)?.[1] ?? "")).join("");
const config = json("src-tauri/tauri.conf.json");
// LICENSE is the plain MIT text, so GitHub can name it. The palette notice sits beside the palettes.
const sections = [section("Moomux and terminal palettes", `${license}\n${read("ui/ghostty-palettes-NOTICE.txt")}`)];
const listed = new Set();
for (const [path, entry] of Object.entries(json("package-lock.json").packages)) {
  // The Mermaid build tool also copies this dev dependency's renderer into dist.
  // A link entry points at another entry in this lockfile, which carries the details.
  if (!path || entry.link || (entry.dev && path !== "node_modules/@mermaid-js/tiny")) continue;
  const pkg = json(`${path}/package.json`);
  const files = readdirSync(path).filter(name => /^(licen[cs]e|copying|notice|third_party_notices)([.-]|$)/i.test(name));
  let text = files.map(file => read(`${path}/${file}`)).join("\n\n");
  if (pkg.name === "qrcode-generator" && !text) {
    // The distribution carries its copyright, trademark and MIT grant in the source header.
    const header = read(`${path}/dist/qrcode.mjs`).match(/^\/\/-+\r?\n([\s\S]*?)^\/\/-+$/m);
    if (!header || !header[1].includes("Licensed under the MIT license")) throw Error("Review QR generator notice");
    text = header[1].replace(/^\/\/ ?/gm, "").trim()
      + "\n\n" + license.slice(license.indexOf("Permission is hereby granted"));
  }
  if (!text) throw Error(`Missing notices for ${basename(path)}`);
  listed.add(pkg.name);
  sections.push(section(`${pkg.name} ${entry.version} · ${pkg.license}`, text));
}
sections.push(section("Symbols Nerd Font Mono (Nerd Fonts 3.4.0) · MIT", read("ui/fonts/SymbolsNerdFont-LICENSE.txt")));
sections.push(section("Apple native components", read("ui/apple-native-notices.txt")));
sections.push(section("Bundled web dependencies", rowMenuNotices()));
if (process.env.MOOMUX_BUNDLE_GHOSTTY === "1") {
  const directory = "native/ghostty";
  sections.push(
    section("Ghostty terminal renderer", read(`${directory}/NOTICE`)),
    section("libghostty-spm", read(`${directory}/.build/checkouts/libghostty-spm/LICENSE`)),
    section("DisplayLink", read(`${directory}/.build/checkouts/DisplayLink/LICENSE`)),
    section("GNU gettext license (LGPL-2.1)", read(`${directory}/LICENSE-LGPL-2.1`)),
    section("Embedded terminal fonts (OFL 1.1)", read(`${directory}/LICENSE-OFL-1.1`)),
    section("Ghostty themes (iTerm2-Color-Schemes) · MIT", read(`${directory}/themes-LICENSE.txt`)),
  );
}
writeFileSync("dist/about.html", `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Acknowledgements</title>
<style>:root{color-scheme:light dark;font:14px system-ui;--edge:color-mix(in srgb,CanvasText 12%,transparent)}
body{margin:0}p{margin:4px 0 0}.tagline{color:color-mix(in srgb,CanvasText 60%,transparent)}
h2{margin:18px 0 6px;font-size:13px;font-weight:600;color:color-mix(in srgb,CanvasText 60%,transparent)}
.licenses{border-radius:12px;overflow:clip;background:light-dark(#fff,#ffffff12);box-shadow:inset 0 0 0 1px var(--edge)}
details+details{border-top:1px solid var(--edge)}
summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"";flex:none;width:7px;height:7px;margin-inline-end:3px;border:solid GrayText;border-width:0 2px 2px 0;transform:rotate(-45deg)}
details[open]>summary::after{transform:rotate(45deg)}
pre{margin:0;padding:0 12px 12px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,monospace}</style>
<p>${escape(config.productName)} · Version ${escape(config.version)}</p><p class="tagline">${escape(tagline)}</p><h2>Acknowledgements</h2>
<div class="licenses">${sections.join("\n")}</div></html>`);
