import assert from "node:assert/strict";
import test from "node:test";
import { appUrl, launchBrowser, touchscreen } from "./ui-browser.mjs";
import { demoBrowserFixture } from "./ui-demo-browser.mjs";

for (const width of [320, 402]) for (const colorScheme of ["light", "dark"]) {
  test(`live terminal → Details → terminal, ${width}px ${colorScheme}`, async t => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ userAgent: "iPhone", isMobile: true, hasTouch: true,
      viewport: { width, height: width === 320 ? 568 : 874 }, colorScheme });
    await page.addInitScript(({ sessions, views, git }) => {
      localStorage.setItem("host", "demo");
      sessions[0].prompt = "Compare the two terminal renderers.";
      views[0].quip = "Waiting for a review of the renderer.";
      window.calls = [];
      window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
        calls.push(args?.action || {method, instance:args?.instance, data:args?.data, request:args?.request});
        if (method === "watch") {
          window.publish = () => args.snapshots.onmessage(structuredClone({sessions, views}));
          window.publish();
          return new Promise(() => {});
        }
        if (method === "attach") {
          const rows = Array.from({length:120}, (_, i) => `Scrollback ${i}`);
          args.bytes.onmessage(new TextEncoder().encode(rows.join("\r\n")));
          return new Promise(() => {});
        }
        if (method === "session_action") {
          const {method: action, args: params} = args.action;
          if (action === "Config") return {cfg:{projects:{Moomux:{}}}};
          if (action === "Changes") throw 'unknown method "Changes"';
          if (action === "SetSessionProtected") {
            sessions.find(s => s.id === params.id).protected = params.on;
            window.publish();
          }
          if (action === "KillTmux") {
            views[params.id].state = "parked";
            window.publish();
          }
          return git[params?.id]?.[action] || {};
        }
        if (method === "take_pairing_links") return [];
      } } };
    }, demoBrowserFixture());
    await page.goto(appUrl);
    const button = name => page.getByRole("button", { name, exact:true });
    await button("Compare terminal renderers: needs-input").tap();
    await page.waitForFunction(() => document.querySelector(".xterm-rows")?.lastElementChild?.textContent.includes("Scrollback 119"));
    await page.locator(".xterm-helper-textarea").press("a");
    const screen = await page.locator(".xterm-screen").boundingBox();
    const touch = await touchscreen(page);
    const start = { x: screen.x + 20, y: screen.y + 20 };
    await touch.send("touchStart", [start]);
    for (let dy = 15; dy <= 105; dy += 15) await touch.send("touchMove", [{ x: start.x, y: start.y + dy }]);
    await touch.send("touchEnd", []);
    await page.waitForFunction(() => !document.querySelector(".xterm-rows")?.lastElementChild?.textContent.includes("Scrollback 119"));
    await page.waitForTimeout(250); // xterm's scroll can animate after the first row changes.
    const before = await page.evaluate(() => {
      window.receiver = document.querySelector(".xterm-helper-textarea");
      window.surface = document.querySelector(".terminal-surface");
      return document.querySelector(".xterm-rows").innerText;
    });
    const enter = async () => { await button("More").tap(); await button("Details").tap(); };
    await enter();
    await page.getByText("2 files changed, 2 commits unpushed", {exact:true}).waitFor();
    const details = page.locator("#placeholder");
    // Details takes Apple's body and headline styles where the engine has them: 17px on iPhone at the standard
    // Text Size, but the macOS sizes (13px) in Playwright's WebKit, which a page cannot change. Stand in for the
    // iPhone sizes so the wrap checks below see iPhone metrics.
    await page.evaluate(() => {
      if (!CSS.supports("font", "-apple-system-body")) return;
      for (const id of ["placeholder", "title"]) document.getElementById(id).style.fontSize = "17px";
    });
    assert.ok(await details.locator("#detail-change-status .context-row").evaluate(el => {
      const [label, value] = el.children;
      const first = label.getBoundingClientRect(), second = value.getBoundingClientRect();
      return second.top >= first.bottom && Math.abs(second.left - first.left) < 1 &&
        getComputedStyle(value).textAlign === "start";
    }), "a long Changes summary stacks below its label");
    assert.match(await details.innerText(), /Branch\s+terminal\/render-trial/);
    assert.ok(await details.getByRole("heading", {name:"First prompt"}).isVisible());
    assert.ok(await details.getByRole("link", {name:"Pull Request"}).isVisible());
    for (const label of ["View Changes", "Review in tmux", "Protect from Deletion", "Edit Session…", "Tags…", "Kill tmux", "Delete Session…"]) {
      assert.ok(await details.getByRole("button", {name:label, exact:true}).isEnabled(), label);
    }
    assert.ok(await page.locator("#terminal").isHidden());
    assert.ok(await details.evaluate(el => el.scrollWidth <= el.clientWidth));
    const doing = details.locator("#description .context-row").filter({ hasText: "Doing" });
    const lines = locator => locator.evaluate(el => {
      const text = new Range();
      text.selectNodeContents(el);
      return text.getClientRects().length;
    });
    assert.equal(await lines(doing.locator("span")), 1, "Doing stays on one line with a long value");
    if (width === 320) {
      assert.ok(await lines(doing.locator("b")) > 1, "the value wraps at narrow phone width");
      assert.ok(await page.locator("#title").evaluate(el => {
        const text = new Range();
        text.selectNodeContents(el);
        const title = el.getBoundingClientRect();
        const rows = Array.from(text.getClientRects());
        // WebKit's glyph boxes overhang the 1.15 line box by a fraction of a pixel; a clipped line would miss by a whole line.
        return rows.length === 2 && rows.every(row =>
          row.left >= title.left && row.right <= title.right && row.bottom <= title.bottom + 1);
      }), "the full Details title wraps without clipping");
    }
    const divider = await details.getByRole("button", { name: "View Changes", exact: true }).evaluate(el => {
      const button = getComputedStyle(el);
      const icon = getComputedStyle(el, "::before");
      const separator = getComputedStyle(el.nextElementSibling, "::after");
      return {
        buttonBorder: button.borderBottomColor,
        titleStart: parseFloat(button.paddingInlineStart) + parseFloat(icon.width) + parseFloat(icon.marginInlineEnd),
        dividerStart: parseFloat(separator.insetInlineStart),
        dividerEnd: separator.insetInlineEnd,
        dividerStyle: separator.borderBlockStartStyle,
      };
    });
    assert.equal(divider.buttonBorder, "rgba(0, 0, 0, 0)");
    assert.ok(Math.abs(divider.dividerStart - divider.titleStart) < 1, "the divider starts at the title column");
    assert.equal(divider.dividerEnd, "16px");
    assert.equal(divider.dividerStyle, "solid");
    const dir = process.env.PHONE_PANE_DETAILS_CAPTURE;
    if (dir) await page.screenshot({path:`${dir}/${width}-${colorScheme}.png`});
    await button("View Changes").tap();
    await page.locator("#diff-sheet[open] [data-close]").dispatchEvent("click"); // hidden on touch
    await button("Delete Session…").scrollIntoViewIfNeeded();
    if (dir) await page.screenshot({path:`${dir}/${width}-${colorScheme}-actions.png`});
    await button("Protect from Deletion").tap();
    assert.ok(await button("Delete Session…").isDisabled());
    await button("Unprotect").tap();
    assert.ok(await button("Delete Session…").isEnabled());
    await button("Back to terminal").tap();
    const returned = () => page.waitForFunction(() => document.activeElement === receiver && surface === document.querySelector(".terminal-surface"));
    await returned();
    assert.equal(await page.locator(".xterm-rows").innerText(), before);
    assert.match(await page.locator(".xterm-rows").innerText(), /Scrollback 10/);
    await page.goForward();
    await button("Attach terminal").tap();
    await returned();
    await enter();
    await button("Review in tmux").tap();
    await returned();
    await enter();
    await page.goBack();
    await returned();
    await page.keyboard.press("b");
    await page.waitForFunction(() => calls.some(c => c.method === "keys" && c.data.includes(98)));
    const traffic = await page.evaluate(() => calls.filter(c => ["attach", "detach", "keys", "Review"].includes(c.method)));
    assert.deepEqual(traffic.map(c => c.method), ["attach", "keys", "Review", "keys"]);
    assert.equal(traffic[1].instance, traffic[0].request.instance);
    assert.equal(traffic[3].instance, traffic[0].request.instance);
    await enter();
    await button("Kill tmux").tap();
    await page.locator("#action-confirmation [data-pilot-confirm-accept]").tap();
    // The killed session's terminal screen closes back to the list.
    await button("Compare terminal renderers: parked").waitFor();
    assert.deepEqual(await page.evaluate(() => calls.filter(c => ["detach", "attach"].includes(c.method)).map(c => c.method)), ["attach", "detach"]);
  });
}
