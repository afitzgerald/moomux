import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { appUrl, engine, launchBrowser, phoneUserAgents } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

for (const [platform, userAgent] of [
  ...phoneUserAgents,
  ["Mac", "Macintosh"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["Ubuntu", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64)"],
]) {
  test(`${platform}: sends Shift+Arrow to the terminal`, async t => {
    const phone = phoneUserAgents.some(([name]) => name === platform);
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      userAgent, hasTouch: phone, isMobile: phone,
      viewport: phone ? { width: 393, height: 852 } : { width: 1050, height: 680 },
    });
    await installDemoBrowser(page, { desktop: !phone });
    await page.goto(appUrl);
    const session = page.locator('.row[data-session-id="0"]');
    if (phone) await session.tap();
    else await session.click();
    await page.locator(".xterm-rows").getByText("Moomux terminal trial").waitFor();

    let expected = "";
    async function sent(text) {
      expected += text;
      const bytes = await page.evaluate(() => calls.filter(call => call.method === "keys").flatMap(call => call.data));
      assert.deepEqual(bytes, [...Buffer.from(expected)]);
    }

    await page.keyboard.press("Shift+ArrowLeft");
    await sent("\x1b[1;2D");
    if (!phone) return;

    const button = name => page.getByRole("button", { name, exact: true });
    const shift = button("Shift");
    await shift.tap();
    await button("Arrow Pad").tap();
    assert.equal(await shift.getAttribute("data-state"), "armed");
    if (platform === "iPhone" && process.env.SHIFT_ARROW_SHOTS) {
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: join(process.env.SHIFT_ARROW_SHOTS, `shift-${engine}-${colorScheme}.png`) });
      }
    }
    await page.keyboard.type("x");
    await button("Left Arrow").tap();
    assert.equal(await shift.getAttribute("aria-pressed"), "false");
    await button("Left Arrow").tap();
    await sent("x\x1b[1;2D\x1b[D");

    // Freeze the clock so the two taps land inside the lock window under load.
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await shift.tap();
    await shift.tap();
    assert.equal(await shift.getAttribute("data-state"), "locked");
    await page.clock.resume();
    await button("Up Arrow").tap();
    await button("Down Arrow").tap();
    await button("Ctrl").tap();
    await button("Right Arrow").tap();
    assert.equal(await shift.getAttribute("data-state"), "locked");
    await page.keyboard.press("Alt+ArrowLeft");
    await sent("\x1b[1;2A\x1b[1;2B\x1b[1;6C\x1b[1;4D");
    await shift.tap();
    await button("Right Arrow").tap();
    await sent("\x1b[C");
  });
}
