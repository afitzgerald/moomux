import assert from "node:assert/strict";
import { test } from "node:test";
import { appUrl, engine, launchBrowser, textStyleSize } from "./ui-browser.mjs";
import { installDemoBrowser } from "./ui-demo-browser.mjs";

test("iPhone terminal controls reflow at large text without resizing the explicit grid font", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({userAgent:"iPhone",isMobile:true,hasTouch:true,viewport:{width:402,height:874}});
  await installDemoBrowser(page);
  await page.addInitScript(() => localStorage.setItem("terminalFontSize","16"));
  await page.goto(appUrl);
  await page.locator('.row[data-session-id="0"]').tap();
  await page.locator(".xterm-rows span").first().waitFor();
  const controls = "#detail > header button:visible, .terminal-keybar > button";
  async function checkLayout(selector) {
    const items = await page.locator(selector).evaluateAll(nodes => nodes.map(el => {
      const r = el.getBoundingClientRect();
      return {label:el.getAttribute("aria-label") || el.textContent.trim(), x:r.x,y:r.y,w:r.width,h:r.height,
        fits:el.scrollWidth <= el.clientWidth+1 && el.scrollHeight <= el.clientHeight+1,
        nativeSelect:el.localName==="select" && getComputedStyle(el).appearance!=="none"};
    }));
    for (const [i,item] of items.entries()) {
      // Playwright's WebKit draws a native select with the macOS menu theme, which locks its height (computed
      // min-height 18px). Chromium and iPhone WebKit keep the 44px min-height, so the size check skips it here.
      const target = item.nativeSelect && engine==="webkit" ? item.w>=44 : item.w>=44 && item.h>=44;
      assert.ok(target && item.fits, JSON.stringify(item));
      assert.ok(item.x>=0 && item.x+item.w<=page.viewportSize().width+1, JSON.stringify(item));
      for (const other of items.slice(i+1)) {
        assert.ok(item.x+item.w<=other.x+1 || other.x+other.w<=item.x+1 ||
          item.y+item.h<=other.y+1 || other.y+other.h<=item.y+1, `${item.label} overlaps ${other.label}`);
      }
    }
  }
  const font = selector => page.locator(selector).evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  // Chromium does not implement Apple's semantic font keywords. Exercise
  // the relative fallback with the default and AX5 body sizes instead.
  // WebKit takes the body style from the system Text Size, which a page cannot change (Playwright's WebKit
  // keeps the macOS size), so it checks each viewport at that size.
  const bodyStyle = await textStyleSize(page, "body", null);
  const steps = bodyStyle ? [[402,874,bodyStyle],[320,568,bodyStyle],[320,340,bodyStyle]]
    : [[402,874,17],[402,874,53],[320,568,53],[320,340,53]];
  for (const [width,height,size] of steps) {
    await page.setViewportSize({width,height});
    if (!bodyStyle) await page.evaluate(px => document.documentElement.style.fontSize=`${px}px`,size);
    assert.equal(await font("#manage"),size);
    // Engines round the computed size differently (Chromium 20.9455px, WebKit 20.945454px).
    assert.ok(Math.abs(await font(".xterm-rows")-20.9455)<.001);
    await checkLayout(controls);
    assert.ok((await page.locator("#terminal").boundingBox()).height>=44);
    if (process.env.DYNAMIC_TYPE_DIR) await page.screenshot({path:`${process.env.DYNAMIC_TYPE_DIR}/${width}-${height}-${size}.png`});
    await page.locator("#manage").tap();
    assert.equal(await font("#phone-size-label"),size);
    assert.equal(await page.locator("#phone-terminal-size").inputValue(),"16");
    await checkLayout("#manage-sheet button:visible:not(.drawer-close), #phone-terminal-size");
    // Hidden on touch (drag down closes the drawer); VoiceOver can still press it.
    await page.locator("#manage-sheet [data-close]").dispatchEvent("click");
  }
});
