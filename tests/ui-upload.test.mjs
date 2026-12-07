import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appUrl, launchBrowser } from "./ui-browser.mjs";

let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function openCreate(t, failName, pageOptions = {}) {
  const page = await browser.newPage(pageOptions);
  t.after(() => page.close());
  await page.addInitScript(failName => {
    window.moomuxDesktop = navigator.userAgent === "Macintosh";
    localStorage.setItem("host", "fixture.example");
    window.uploadCalls = [];
    window.__TAURI__ = { core: { Channel: class {}, async invoke(command, args) {
      if (command === "watch") args.snapshots.onmessage({ sessions: [], views: {} });
      if (command !== "session_action") return;
      const { method, args: params } = args.action;
      if (method === "Config") return { cfg: { projects: { Demo: {} } } };
      if (method === "AgentOptions") return { agents: [] };
      if (method === "SaveFile") {
        window.uploadCalls.push([params.name, atob(params.data)]);
        if (params.name === failName) {
          failName = null;
          throw Error("fixture disk full");
        }
        if (window.pauseUpload) {
          window.pauseUpload = false;
          await new Promise(resolve => { window.finishUpload = resolve; });
        }
        return { path: `/uploads/${params.name}` };
      }
      if (method === "CreateSession") {
        window.submittedPrompt = params.req.Prompt;
        return { session: { name: "Demo" } };
      }
      throw Error(`Unexpected fixture method: ${method}`);
    } } };
  }, failName);
  await page.goto(appUrl);
  await page.locator("#new").click();
  const sheet = page.locator("#create-sheet");
  await sheet.getByLabel("Project", { exact: true }).selectOption("Demo");
  const prompt = sheet.getByLabel("First prompt", { exact: true });
  await prompt.fill("Keep this prompt.");
  return { page, sheet, prompt, picker: sheet.getByLabel("Attach Files") };
}

const file = name => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) });

test("Mac paperclip opens the multiple-file chooser in one click", async t => {
  const { page, sheet } = await openCreate(t, null, { userAgent: "Macintosh" });
  const attach = sheet.getByRole("button", { name: "Attach", exact: true });
  if (process.env.MAC_PICKER_SHOT) await sheet.screenshot({ path: process.env.MAC_PICKER_SHOT });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
  assert.equal(await chooser.element().getAttribute("id"), "files");
  assert.ok(chooser.isMultiple());
  assert.ok(await sheet.getByRole("button", { name: "Photos" }).isHidden());
  await chooser.setFiles(file("from finder.txt"));
  await sheet.getByRole("button", { name: "Create session" }).click();
  assert.equal(await page.evaluate(() => submittedPrompt), "Keep this prompt. /uploads/from finder.txt ");
});

test("iPhone picker cancellation sends nothing; prepared attachments keep real formats and spaced paths", async t => {
  const { page, sheet, prompt, picker } = await openCreate(t, null, {
    userAgent: "iPhone", viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
  });
  const attach = sheet.getByRole("button", { name: "Attach", exact: true });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.tap()]);
  assert.equal(await chooser.element().getAttribute("id"), "files");
  assert.equal(await chooser.element().getAttribute("accept"), null);
  assert.ok(chooser.isMultiple());
  assert.equal(await sheet.getByRole("button", { name: /^(Photos|Files)$/ }).count(), 0);
  if (process.env.ATTACHMENT_PICKER_SHOT) await page.screenshot({ path: process.env.ATTACHMENT_PICKER_SHOT });
  await chooser.setFiles([]);
  assert.ok(await sheet.isVisible());
  await picker.dispatchEvent("cancel");
  assert.deepEqual(await page.evaluate(() => uploadCalls), []);
  assert.equal(await prompt.inputValue(), "Keep this prompt.");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    return canvas.toDataURL().split(",")[1];
  });
  // 2x1 uncompressed 24-bit BMP, padded to an 8-byte scanline.
  const bmp = Buffer.from("424d3e0000000000000036000000280000000200000001000000010018000000000008000000000000000000000000000000000000000000ff00ff000000", "hex");
  const picked = [file("release notes.txt"),
    { name: "ready image.PNG", mimeType: "image/png", buffer: Buffer.from(png, "base64") },
    { name: "scan one.bmp", mimeType: "image/bmp", buffer: bmp },
    { name: "broken.HEIC", mimeType: "image/heic", buffer: Buffer.from("not a photo") }];
  await picker.setInputFiles(picked.slice(0, 2));
  await page.waitForFunction(() => uploadCalls.length === 2 && !document.querySelector("#files").disabled);
  await picker.setInputFiles(picked.slice(2));
  await sheet.getByRole("button", { name: "Create session" }).click();
  const calls = await page.evaluate(() => uploadCalls);
  assert.deepEqual(calls.map(([name]) => name), ["release notes.txt", "ready image.PNG", "scan one.png", "broken.HEIC"]);
  for (const i of [0, 1, 3]) assert.deepEqual(Buffer.from(calls[i][1], "latin1"), picked[i].buffer);
  const encoded = Buffer.from(calls[2][1], "latin1");
  assert.equal(encoded.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([encoded.readUInt32BE(16), encoded.readUInt32BE(20)], [2, 1]);
  assert.equal(await page.evaluate(() => submittedPrompt),
    "Keep this prompt. /uploads/release notes.txt  /uploads/ready image.PNG  /uploads/scan one.png  /uploads/broken.HEIC ");
});

test("a rejected upload leaves the selected prompt intact and the same file can be retried", async t => {
  const { page, sheet, prompt, picker } = await openCreate(t, "one.txt");
  await prompt.evaluate(el => el.setSelectionRange(5, 9));
  await picker.setInputFiles(file("one.txt"));
  await sheet.getByText(/fixture disk full/).waitFor();
  assert.equal(await prompt.inputValue(), "Keep this prompt.");
  assert.equal(await page.evaluate(() => localStorage.getItem("prompt:fixture.example")), "Keep this prompt.");
  await sheet.getByRole("button", { name: "Retry upload" }).click();
  await sheet.getByRole("button", { name: "Create session" }).click();
  const submitted = await page.evaluate(() => window.submittedPrompt);
  assert.equal(submitted, "Keep  /uploads/one.txt this prompt.");
  assert.deepEqual(await page.evaluate(() => window.uploadCalls), [["one.txt", "one.txt"], ["one.txt", "one.txt"]]);
});

test("a partial failure can retry the failed and unattempted files without reselecting or duplicating uploads", async t => {
  const { page, sheet, prompt, picker } = await openCreate(t, "two.txt");
  await picker.setInputFiles(["one.txt", "two.txt", "three.txt"].map(file));
  await sheet.getByText(/fixture disk full/).waitFor();
  await sheet.getByText("Still to attach: two.txt, three.txt").waitFor();
  assert.ok(await sheet.getByRole("button", { name: "Create session" }).isDisabled());
  assert.equal((await prompt.inputValue()).trim(), "Keep this prompt. /uploads/one.txt");
  assert.deepEqual(await page.evaluate(() => window.uploadCalls.map(([name]) => name)), ["one.txt", "two.txt"]);
  const retry = sheet.getByRole("button", { name: /retry/i });
  assert.ok(await retry.isVisible(), "No retry for the failed two.txt and unattempted three.txt");
  await retry.click();
  await sheet.getByRole("button", { name: "Create session" }).click();
  assert.deepEqual(await page.evaluate(() => window.uploadCalls.map(([name]) => name)),
    ["one.txt", "two.txt", "two.txt", "three.txt"]);
  assert.equal(await page.evaluate(() => window.submittedPrompt.trim().replace(/\s+/g, " ")),
    "Keep this prompt. /uploads/one.txt /uploads/two.txt /uploads/three.txt");
});

test("a cancelled partial batch leaves only successful paths in the reopened draft", async t => {
  const { page, sheet, prompt, picker } = await openCreate(t, "two.txt");
  await picker.setInputFiles(["one.txt", "two.txt"].map(file));
  await sheet.getByText(/fixture disk full/).waitFor();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await page.locator("#new").click();
  assert.ok(await sheet.getByRole("button", { name: "Retry upload" }).isHidden());
  assert.equal((await prompt.inputValue()).trim(), "Keep this prompt. /uploads/one.txt");
  assert.ok(await picker.isEnabled());
  assert.ok(await sheet.getByRole("button", { name: "Create session" }).isEnabled());
});

test("skipping the remaining files submits only the successfully uploaded path", async t => {
  const { page, sheet, picker } = await openCreate(t, "two.txt");
  await picker.setInputFiles(["one.txt", "two.txt", "three.txt"].map(file));
  await sheet.getByRole("button", { name: "Skip remaining files" }).click();
  await sheet.getByRole("button", { name: "Create session" }).click();
  assert.equal(await page.evaluate(() => window.submittedPrompt.trim()), "Keep this prompt. /uploads/one.txt");
  assert.deepEqual(await page.evaluate(() => window.uploadCalls.map(([name]) => name)), ["one.txt", "two.txt"]);
});

test("files dropped during an upload join the batch; Escape and submit wait", async t => {
  const { page, sheet, picker } = await openCreate(t, null);
  await page.evaluate(() => { window.pauseUpload = true; });
  await picker.setInputFiles(file("one.txt"));
  await page.waitForFunction(() => Boolean(window.finishUpload));
  assert.equal(await sheet.locator("#upload-progress").textContent(), "Uploading one.txt…");
  assert.ok(await sheet.locator("#upload-progress").isVisible());
  await page.keyboard.press("Escape");
  assert.ok(await sheet.isVisible());
  assert.ok(await sheet.getByRole("button", { name: "Cancel" }).isDisabled());
  await sheet.locator("form").evaluate(form => {
    form.requestSubmit();
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["two.txt"], "two.txt"));
    form.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await page.evaluate(() => window.uploadCalls), [["one.txt", "one.txt"]]);
  assert.equal(await page.evaluate(() => window.submittedPrompt), undefined);
  await page.evaluate(() => window.finishUpload());
  await sheet.locator("#upload-progress").waitFor({ state: "hidden" });
  await sheet.getByRole("button", { name: "Create session" }).click();
  assert.deepEqual(await page.evaluate(() => window.uploadCalls), [["one.txt", "one.txt"], ["two.txt", "two.txt"]]);
  assert.equal(await page.evaluate(() => window.submittedPrompt.trim().replace(/\s+/g, " ")),
    "Keep this prompt. /uploads/one.txt /uploads/two.txt");
});
