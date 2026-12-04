import { createHash } from "node:crypto";
import { readFile, writeFile, copyFile } from "node:fs/promises";

// A separate opaque frame loads this local asset only for a Mermaid fence.
// Bundle inline and pin both trusted scripts by hash: no script origin or
// unsafe-inline script allowance is needed, including under file://.
const vendor = "node_modules/@mermaid-js/tiny";
const scripts = await Promise.all([`${vendor}/dist/mermaid.tiny.js`, "ui/mermaid-raster.js"].map(async path =>
  (await readFile(path, "utf8")).replace(/\r\n?/g, "\n").replace(/<\/script/gi, "<\\/script")));
const hashes = scripts.map(js => `'sha256-${createHash("sha256").update(js).digest("base64")}'`).join(" ");
const csp = `default-src 'none'; script-src ${hashes}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`;
await writeFile("dist/mermaid-frame.html", `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><body>${scripts.map(js => `<script>${js}</script>`).join("")}</body>`);
for (const name of ["LICENSE", "THIRD_PARTY_NOTICES"]) await copyFile(`${vendor}/${name}`, `dist/mermaid-${name}.txt`);
