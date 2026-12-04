import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

// Desktop xterm.js takes the core's Ghostty colors, its extras, and the light or dark half of a theme pair,
// in every open terminal, including one kept behind another session.
test("Mac xterm.js follows the Ghostty config and Appearance", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ userAgent: "Macintosh", colorScheme: "dark", viewport: { width: 1200, height: 800 } });
  await installDemoBrowser(page, { desktop: true });
  await page.addInitScript(() => {
    localStorage.setItem("xtermWebgl", "false"); // DOM rows, so the test can read colors.
    const config = ["theme = light:Catppuccin Latte,dark:Dracula", "minimum-contrast = 4.5", "bold-color = bright",
      "background-opacity = 0.5", "foreground = #abc", "palette = 1=yellow", "palette = 9=#00ff00", "palette = 4=#2a2c38"].join("\n");
    const core = window.__TAURI__.core, invoke = core.invoke.bind(core);
    core.invoke = async (method, args) => {
      if (args?.action?.method === "GhosttyConfig") return { ghostty: { files: [], text: config } };
      // The demo's attach stays pending, as a live stream does, so write the output first.
      if (method === "attach") setTimeout(() => args.bytes.onmessage(new TextEncoder()
        .encode("plain \x1b[31mnamed\x1b[0m \x1b[1;31mbold\x1b[0m \x1b[34mfaint\x1b[0m\r\n").buffer), 100);
      return invoke(method, args);
    };
  });
  await page.goto(appUrl);
  const colorOf = label => page.waitForFunction(label => {
    const span = [...document.querySelectorAll(".xterm-rows span")].find(el => el.textContent.trim().endsWith(label) && el.checkVisibility());
    return span && getComputedStyle(span).color;
  }, label).then(h => h.jsonValue());
  const backgrounds = () => page.evaluate(() => [...document.querySelectorAll(".xterm-viewport")]
    .map(el => getComputedStyle(el).backgroundColor));

  await page.locator('.row[data-session-id="0"]').click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".xterm-viewport")).backgroundColor
    .startsWith("rgba(40, 42, 54, 0.5"));
  assert.equal(await colorOf("plain"), "rgb(170, 187, 204)", "#rgb foreground");
  assert.equal(await colorOf("named"), "rgb(255, 255, 0)", "X11 name in palette");
  assert.equal(await colorOf("bold"), "rgb(0, 255, 0)", "bold-color = bright draws bold red as bright red");
  assert.notEqual(await colorOf("faint"), "rgb(42, 44, 56)", "minimum-contrast lifts a color that matches the background");

  // A second session keeps the first pane behind it. Both repaint with the light half.
  await page.locator('.row[data-session-id="1"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".xterm-viewport").length === 2);
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => [...document.querySelectorAll(".xterm-viewport")]
    .every(el => getComputedStyle(el).backgroundColor.startsWith("rgba(239, 241, 245, 0.5")));
  // The Appearance setting overrides the system for the terminals too.
  await page.locator("#mac-workspace-options").click();
  await page.getByRole("button", { name: "Settings…", exact: true }).click();
  await page.locator("#settings-categories").getByRole("button", { name: "Appearance" }).click();
  await page.locator("#app-appearance").selectOption("dark");
  await page.waitForFunction(() => [...document.querySelectorAll(".xterm-viewport")]
    .every(el => getComputedStyle(el).backgroundColor.startsWith("rgba(40, 42, 54, 0.5")));
  assert.equal((await backgrounds()).length, 2);
});
