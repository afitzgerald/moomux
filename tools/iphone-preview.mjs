import { build, mergeConfig, preview } from "vite";
import { resolve } from "node:path";
import config from "../vite.config.mjs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { installDemoBrowser } from "../tests/ui-demo-browser.mjs";

// Serve only the throwaway preview, never the worktree or its native captures.
const desktop = process.argv.includes("--mac");
const outdir = desktop ? ".build/mac-web" : ".build/iphone-web";
await mkdir(outdir, { recursive: true });
await cp("dist", outdir, { recursive: true });
await installDemoBrowser({
  async addInitScript(install, data) {
    await writeFile(`${outdir}/fixture.js`, `
      Object.defineProperty(navigator, "userAgent", { value: ${JSON.stringify(desktop ? "Macintosh" : "iPhone")} });
      localStorage.setItem("computer-name:127.0.0.1:52661", "Demo Mac");
      (${install})(${JSON.stringify(data)});
    `);
  },
}, { desktop });
// Rebuild the app into the preview folder with the fixture script ahead of it; rerun after edits.
await build(mergeConfig(config, {
  configFile: false,
  logLevel: "warn",
  build: { outDir: resolve(outdir), emptyOutDir: false },
  plugins: [{ name: "preview-fixture", transformIndexHtml: () => [{ tag: "script", attrs: { src: "fixture.js" }, injectTo: "head-prepend" }] }],
}));
const server = await preview({ configFile: false, build: { outDir: resolve(outdir) }, preview: { host: "127.0.0.1" } });
console.log(`${desktop ? "Mac" : "iPhone"} demo: ${server.resolvedUrls.local[0]}`);
