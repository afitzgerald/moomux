// Use the same short trailing swipe as the phone list. A full swipe archives.
export async function revealPhoneRowActions(page, name) {
  const row = page.locator("#sessions .row").filter({ has: page.getByText(name, { exact: true }) });
  await row.scrollIntoViewIfNeeded();
  const bounds = await row.boundingBox();
  const x = bounds.x + bounds.width * 0.75;
  const y = bounds.y + bounds.height / 2;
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
  return page.getByRole("group", { name: `Actions for ${name}`, exact: true });
}

export async function openPhoneRowDetails(page, name) {
  const actions = await revealPhoneRowActions(page, name);
  await actions.getByRole("button", { name: "Details", exact: true }).click();
}
