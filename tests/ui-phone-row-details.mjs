// Use the same short trailing swipe as the phone list. A full swipe archives.
// CI sometimes misses a swipe that never fails locally. Retry it, and log what the list saw.
export async function revealPhoneRowActions(page, name) {
  const actions = page.getByRole("group", { name: `Actions for ${name}`, exact: true });
  const row = page.locator("#sessions .row").filter({ has: page.getByText(name, { exact: true }) });
  await page.evaluate(() => {
    if (window.swipeTrace) return;
    window.swipeTrace = [];
    const list = document.getElementById("sessions");
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel", "scroll"]) {
      list.addEventListener(type, e => swipeTrace.push(`${e.type}${e.type === "scroll" ? `:${list.scrollLeft},${list.scrollTop}` : ""}`),
        { capture: true, passive: true });
    }
  });
  for (let attempt = 1; ; attempt++) {
    await row.scrollIntoViewIfNeeded();
    const bounds = await row.boundingBox();
    const x = bounds.x + bounds.width * 0.75;
    const y = bounds.y + bounds.height / 2;
    await page.evaluate(() => { swipeTrace.length = 0; });
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (const distance of [20, 50, 80]) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - distance, y }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach();
    }
    try {
      await actions.waitFor({ timeout: 3000 });
      return actions;
    } catch (error) {
      const trace = await page.evaluate(() => swipeTrace.join(" "));
      console.error(`revealPhoneRowActions: swipe ${attempt} on "${name}" opened nothing; the list saw: ${trace}`);
      if (attempt === 3) throw error;
    }
  }
}

export async function openPhoneRowDetails(page, name) {
  const actions = await revealPhoneRowActions(page, name);
  await actions.getByRole("button", { name: "Details", exact: true }).click();
}
