// Script editor (E): setting ↔ code sync; then the legend gear's line window for that indicator.
const uses = async (storage) => JSON.parse((await storage())["teaktree.settings"] || "{}").chartIndicators ?? [];

export default async function ({ page, ready, shot, check, sleep, storage }) {
  await ready();
  // Setting → code.
  await page.keyboard.press("e");
  await page.waitForSelector(".scripts-panel");
  await page.click('.scripts-header button:has-text("New")');
  await page.click('.scripts-new-menu button:has-text("Moving average (EMA)")');
  await page.waitForSelector(".scripts-inputs input[type=number]", { timeout: 10000 });
  await page.click(".scripts-run");
  await sleep(1200);
  await page.locator(".scripts-inputs input[type=number]").first().fill("50");
  await sleep(150);
  const code = await page.locator(".cm-content").innerText();
  check("a setting rewrites the code default", code.includes('input.number("length", 50,'), code.split("\n").find((l) => l.includes("length")));
  check("the rewritten value is highlighted", (await page.locator(".cm-synced").count()) > 0);
  await shot("setting-to-code");
  await sleep(1300);

  // Code → setting.
  await page.click(".cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(code.replace('input.number("length", 50,', 'input.number("length", 30,'));
  await page.keyboard.press("Control+Enter");
  await sleep(2000);
  const field = await page.locator(".scripts-inputs input[type=number]").first().inputValue();
  check("a code change moves the setting", field === "30", `field ${field}`);
  check("the chart uses the code's value", (await uses(storage))[0]?.inputs?.length === 30, JSON.stringify((await uses(storage))[0]?.inputs));
  await shot("code-to-setting");
  await page.keyboard.press("Escape");
  await page.click(".chart", { position: { x: 600, y: 200 } });
  await page.keyboard.press("e");
  await sleep(300);

  // Legend gear → line window.
  await page.locator(".legend-row").first().hover();
  await page.locator('.legend-row button[title="Settings"]').first().click();
  await page.waitForSelector(".ind-style");
  const tfBefore = await page.locator(".timeframes .chip.on").first().innerText();
  await page.keyboard.press("4");
  await page.keyboard.press("w");
  await page.keyboard.press("d");
  await sleep(300);
  await shot("line-window");
  check("1–6 inside the window don't change the timeframe", tfBefore === (await page.locator(".timeframes .chip.on").first().innerText()));
  const st = (await uses(storage))[0]?.styles?.plot0;
  check("colour red, width 3 and dashed are saved", st?.color === "red" && st?.width === 3 && st?.dashed === true, JSON.stringify(st));
  await page.keyboard.press("Escape");
  await sleep(200);
  check("Esc closes the line window", (await page.locator(".ind-style").count()) === 0);
}
