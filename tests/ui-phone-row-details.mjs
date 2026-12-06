export async function swipePhoneRow(row, distance) {
  await row.scrollIntoViewIfNeeded();
  const bounds = await row.boundingBox();
  const x = bounds.x + (distance < 0 ? bounds.width * 0.75 : 12);
  const y = bounds.y + bounds.height / 2;
  const page = row.page();
  const cdp = await page.context().newCDPSession(page);
  try {
    // Send the whole swipe to Chrome. A pause between separate CDP commands
    // can turn a short swipe into the 375 ms hold that starts a row reorder.
    await cdp.send("Input.synthesizeScrollGesture", {
      gestureSourceType: "touch", x, y, xDistance: distance, speed: 800,
    });
  } finally {
    await cdp.detach();
  }
}

// Send a gesture's touch events in one burst, as Playwright's own tap does. Awaiting each one
// lets a busy runner stretch the gesture past the list's 375 ms hold, which lifts the row to reorder.
export function sendTouches(cdp, events) {
  return Promise.all(events.map(([type, touchPoints = []]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints })));
}

// Use the same short trailing swipe as the phone list. A full swipe archives.
export async function revealPhoneRowActions(page, name) {
  const row = page.locator("#sessions .row").filter({ has: page.getByText(name, { exact: true }) });
  await swipePhoneRow(row, -80);
  return page.getByRole("group", { name: `Actions for ${name}`, exact: true });
}

export async function openPhoneRowDetails(page, name) {
  const actions = await revealPhoneRowActions(page, name);
  await actions.getByRole("button", { name: "Details", exact: true }).click();
}
