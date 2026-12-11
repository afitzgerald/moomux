import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

// A desktop keeps a visited session's terminal behind the one on screen. That pane must cost no
// drawing: xterm.js skips a terminal that is out of the render tree, and repaints it when shown.
// The phones close the pane on leaving a session, so they have none to keep.
for (const userAgent of ["Macintosh", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"]) {
  test(`${userAgent}: a terminal kept behind another session is not drawn until it is shown`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent, viewport: { width: 1200, height: 800 } });
    await installDemoBrowser(page, { desktop: true });
    await page.addInitScript(() => {
      window.streams = {};
      const core = window.__TAURI__.core, invoke = core.invoke.bind(core);
      core.invoke = (method, args) => {
        if (method === "attach") window.streams[args.request.id] = args.bytes;
        return invoke(method, args);
      };
    });
    await page.goto(appUrl);
    const write = (id, text) => page.evaluate(([id, text]) => window.streams[id].onmessage(new TextEncoder().encode(text).buffer), [id, text]);
    const kept = page.locator(".terminal-surface").first();

    await page.locator('.row[data-session-id="0"]').click();
    await page.waitForFunction(() => window.streams[0]);
    await write("0", "\r\nfirst-on-screen");
    await page.locator(".terminal-surface:not([inert])").getByText("first-on-screen").waitFor();

    await page.locator('.row[data-session-id="1"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".terminal-surface").length === 2);
    assert.equal(await kept.evaluate(el => getComputedStyle(el).display), "none", "the kept pane leaves the render tree");
    // xterm.js learns that it left from an IntersectionObserver, and draws on the next frame:
    // two frames let the first arrive, and two more would show the line in a terminal that still draws.
    const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await frames();
    // Enough lines to scroll: xterm.js 5.5 rebuilds every row on a scroll unless the pane holds it.
    await write("0", "\r\n".repeat(200) + "written-while-kept");
    await frames();
    assert.ok(!(await kept.textContent()).includes("written-while-kept"), "a kept pane draws nothing");

    // Shown again, it has parsed everything it was sent.
    await page.locator('.row[data-session-id="0"]').click();
    await page.locator(".terminal-surface:not([inert])").getByText("written-while-kept").waitFor();
    assert.equal(await kept.evaluate(el => getComputedStyle(el).display), "block");
    assert.equal(await page.locator(".terminal-surface").count(), 2, "both panes stay attached");
  });
}
