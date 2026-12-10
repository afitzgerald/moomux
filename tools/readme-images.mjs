// Draws the pictures of the README and the site (docs/index.html) into docs/images from the app's
// own demo (ui/demo-core.js), so they show invented sessions and stay true to the UI. Run
// `npm run build` first, then this, whenever the UI or the tagline changes. social-preview.png
// (1280x640) is the picture GitHub shows when the repository is shared: upload it by hand under
// Settings > General > Social preview.
import { readFileSync } from "node:fs";
import { gotoStoredApp, launchBrowser } from "../tests/ui-browser.mjs";
import { tagline } from "../ui/brand.mjs";

const out = "docs/images";
const plate = readFileSync("ui/marks/cow-plate.svg", "utf8");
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

// The site's "Review" picture: Changes alone, in a shorter window so the diff fills it. The site's
// frame rounds the corners, so the dialog's own are squared off.
await mac.setViewportSize({ width: 1280, height: 570 });
await mac.locator("#desktop-changes-open").click();
await mac.locator("#desktop-changes").getByText("roundCents").first().waitFor();
await mac.addStyleTag({ content: "#desktop-changes { border-radius: 0 !important }" });
await mac.locator("#desktop-changes").screenshot({ path: `${out}/changes.png` });

const iphone = await demo({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true }, false);
await iphone.screenshot({ path: `${out}/iphone.png` });

// The site's "Start" picture: the New Session form, filled in.
await iphone.locator("#new").tap();
await iphone.locator("#create-sheet select").first().selectOption("shop-web");
await iphone.locator("#create-sheet textarea").fill("Show estimated delivery dates on the product page.");
await iphone.screenshot({ path: `${out}/iphone-new-session.png` });

// The site's "Steer" picture: a chat on the phone, its work log open.
const chat = await demo({ userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true }, false);
await chat.getByRole("button", { name: /^Fix checkout total rounding/ }).tap();
await chat.locator(".xterm-rows").waitFor();
await chat.locator("#view-toggle").tap();
await chat.getByText("Work log").first().tap();
await chat.getByText("npm test").first().waitFor();
await chat.screenshot({ path: `${out}/iphone-chat.png` });

const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
await card.setContent(`<body style="margin:0;height:640px;display:flex;align-items:center;gap:72px;padding:0 96px;
  box-sizing:border-box;background:#182522;color:#F5F3E9;font-family:-apple-system,system-ui,sans-serif">
  <div style="flex:none;width:300px;height:300px">${plate}</div>
  <div><div style="font-size:104px;font-weight:800;letter-spacing:-2px;line-height:1">Moomux</div>
  <div style="margin-top:28px;font-size:44px;font-weight:600;line-height:1.2">${tagline}</div>
  <div style="margin-top:28px;font-size:28px;color:#8EF0B5">Mac · iPhone · Android · Windows · Ubuntu</div></div></body>`);
await card.locator("svg").evaluate(svg => { svg.style.width = svg.style.height = "100%"; });
await card.screenshot({ path: `${out}/social-preview.png` });

// The site's icon, also its favicon.
await card.setContent(`<body style="margin:0;width:256px;height:256px">${plate}</body>`);
await card.locator("svg").evaluate(svg => { svg.style.width = svg.style.height = "100%"; });
await card.locator("svg").screenshot({ path: `${out}/icon.png`, omitBackground: true });
await browser.close();
