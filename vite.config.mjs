// Builds the whole app into dist/. tools/build-about.mjs and tools/build-mermaid.mjs add their pages after.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const root = fileURLToPath(new URL("ui", import.meta.url));
const chromeBootFile = resolve(dirname(createRequire(import.meta.url).resolve("glass-controls")), "chrome-boot.js");

// chrome-boot.js must stay a classic script (the CSP allows only 'self'), so serve and emit it as a plain file.
const chromeBoot = {
  name: "chrome-boot",
  configureServer: server => { server.middlewares.use("/chrome-boot.js", (_req, res) => {
    res.setHeader("content-type", "text/javascript");
    res.end(readFileSync(chromeBootFile));
  }); },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "chrome-boot.js", source: readFileSync(chromeBootFile) });
  },
};

export default defineConfig({
  root,
  base: "./",
  define: { "import.meta.dev": "false" },
  // A linked local package must not bring its own copies.
  resolve: { dedupe: ["vue", "reka-ui"] },
  plugins: [vue(), chromeBoot, {
    // The UI tests open dist/index.html from a file: URL, where Chrome refuses module scripts.
    // Emit one classic script instead; `defer` keeps the run-after-parse order of a trailing script.
    name: "classic-script",
    enforce: "post",
    transformIndexHtml: html => html.replace(' type="module" crossorigin', " defer").replace(' crossorigin href', " href"),
  }],
  build: {
    outDir: fileURLToPath(new URL("dist", import.meta.url)),
    emptyOutDir: true,
    modulePreload: false,
    minify: true,
    // Lightning CSS rewrites light-dark() into variables that do not follow runtime color-scheme changes.
    cssMinify: "esbuild",
    // Inline SVG marks like esbuild's dataurl loader did; fonts stay files.
    assetsInlineLimit: file => file.endsWith(".svg"),
    cssCodeSplit: false,
    license: { fileName: "LICENSE.md" },
    rolldownOptions: {
      output: { format: "iife", codeSplitting: false, entryFileNames: "app.js", assetFileNames: file => file.names[0].endsWith(".css") ? "app.css" : "[name]-[hash][extname]" },
    },
  },
});
