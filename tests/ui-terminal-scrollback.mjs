import assert from "node:assert/strict";

// Both phone fixtures feed numbered lines through the real terminal connection.
export async function checkTerminalScrollback(page, send, start) {
  await page.evaluate(() => {
    const lines = Array.from({ length: 130 }, (_, i) => `line ${i}\r\n`).join("");
    writeTerminal(lines + "End of output");
  });
  await page.waitForFunction(() => document.querySelector(".xterm-viewport").scrollTop > 100 &&
    document.querySelector(".xterm-rows").lastElementChild.textContent.trim() === "End of output");
  // xterm ignores the scroll event from positioning the buffer. Let the browser
  // deliver it before a fast swipe can be coalesced into that same event.
  const bottom = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    return document.querySelector(".xterm-viewport").scrollTop;
  });
  assert.ok(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".terminal-surface"), start));
  await send("touchStart", [start]);
  for (let dy = 15; dy <= 105; dy += 15) {
    await send("touchMove", [{ x: start.x, y: start.y + dy }]);
    // A slow drag can span a redraw before the finger has moved a full row.
    if (dy === 15) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
  }
  await send("touchEnd", []);
  // A moved scrollbar alone doesn't mean the reader can see earlier lines.
  await page.waitForFunction(bottom => document.querySelector(".xterm-viewport").scrollTop < bottom &&
    document.querySelector(".xterm-rows").lastElementChild.textContent.startsWith("line "), bottom);
}
