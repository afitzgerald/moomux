// Draws the README's pictures into docs/images from the app's own demo (ui/demo-core.js), so they
// show invented sessions and stay true to the UI. Run `npm run build` first, then this, whenever the
// UI or the tagline changes. social-preview.png (1280x640) is the picture GitHub shows when the
// repository is shared: upload it by hand under Settings > General > Social preview.
import { readFileSync } from "node:fs";
import { gotoStoredApp, launchBrowser } from "../tests/ui-browser.mjs";
import { tagline } from "../ui/brand.mjs";

const out = "docs/images";
const browser = await launchBrowser();
async function demo(options, desktop) {
  const page = await browser.newPage({ deviceScaleFactor: 2, ...options });
  await page.addInitScript(desktop => {
    window.moomuxDesktop = window.moomuxLocalSocket = desktop;
    localStorage.setItem("demo", "1");
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command) { if (command === "take_pairing_links") return []; } } };
  }, desktop);
  await gotoStoredApp(page);
  await page.getByRole("button", { name: /^Fix checkout total rounding/ }).waitFor();
  return page;
}

// Mac: the session list beside a chat, its work log open, and the inspector with the pull request.
const mac = await demo({ userAgent: "Macintosh", viewport: { width: 1280, height: 720 } }, true);
await mac.getByRole("button", { name: /^Fix checkout total rounding/ }).click();
await mac.locator(".xterm-rows").waitFor();
await mac.locator("#view-toggle").click();
await mac.getByText("Work log").first().click();
await mac.locator("#terminal-info").click();
await mac.getByText("PR status").waitFor();
// The footer's "Leave the demo" is for someone in the demo, not for a reader of the README.
await mac.addStyleTag({ content: "main > aside > footer { display: none !important }" });
await mac.screenshot({ path: `${out}/mac.png` });

const iphone = await demo({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true }, false);
await iphone.screenshot({ path: `${out}/iphone.png` });

const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
await card.setContent(`<body style="margin:0;height:640px;display:flex;align-items:center;gap:72px;padding:0 96px;
  box-sizing:border-box;background:#182522;color:#F5F3E9;font-family:-apple-system,system-ui,sans-serif">
  <div style="flex:none;width:300px;height:300px">${readFileSync("ui/marks/cow-plate.svg", "utf8")}</div>
  <div><div style="font-size:104px;font-weight:800;letter-spacing:-2px;line-height:1">Moomux</div>
  <div style="margin-top:28px;font-size:44px;font-weight:600;line-height:1.2">${tagline}</div>
  <div style="margin-top:28px;font-size:28px;color:#8EF0B5">Mac · iPhone · Android · Windows · Ubuntu</div></div></body>`);
await card.locator("svg").evaluate(svg => { svg.style.width = svg.style.height = "100%"; });
await card.screenshot({ path: `${out}/social-preview.png` });
await browser.close();
