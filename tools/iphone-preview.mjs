import { context } from "esbuild";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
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
const preview = await context({
  entryPoints: ["ui/app.js"], bundle: true, outdir, loader: { ".svg": "dataurl", ".ttf": "file" },
  plugins: [{
    name: "preview-html",
    setup(build) {
      build.onLoad({ filter: /\/ui\/app\.js$/ }, async ({ path }) => {
        const html = await readFile("ui/index.html", "utf8");
        await writeFile(`${outdir}/index.html`, html.replace('<script src="app.js">',
          '<script src="fixture.js"></script><script src="app.js">'));
        return { contents: await readFile(path, "utf8"), watchFiles: ["ui/index.html"] };
      });
    },
  }],
});
await preview.watch();
const { port } = await preview.serve({ host: "127.0.0.1", servedir: outdir });
console.log(`${desktop ? "Mac" : "iPhone"} demo: http://127.0.0.1:${port} (refresh after edits)`);
