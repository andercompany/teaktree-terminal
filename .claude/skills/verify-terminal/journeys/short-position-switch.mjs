// Position tools across a switch: a short drawn in a trade idea must not stay on
// screen after going back to the Chart tab or to another pair.
// Run: node .claude/skills/verify-terminal/scripts/verify.mjs drive .claude/skills/verify-terminal/journeys/short-position-switch.mjs

/** Reads the status-bar drawing count ("1 drawing · saved …"). */
const drawingCount = async (page) => {
  const t = await page.locator(".statusbar .saved").innerText().catch(() => "");
  const m = t.match(/(\d+) drawings?/);
  return m ? Number(m[1]) : -1;
};

export default async function ({ page, ready, shot, check, sleep }) {
  await ready();
  const chart = page.locator(".chart").first();
  const box = await chart.boundingBox();
  const mid = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.45 };

  // 1. Chart tab: start clean.
  check("Chart tab starts with no drawings", (await drawingCount(page)) === 0, await drawingCount(page));

  // 2. Save the chart as an idea (tab titled BTCUSDT), then draw a short inside it.
  await page.click('button[aria-label="Save this chart as a new idea"]');
  await sleep(500);
  const ideaTab = page.locator('.idea-tab button[role="tab"]').nth(1);
  check("idea tab opened and titled BTCUSDT", (await ideaTab.innerText()).includes("BTCUSDT"), await ideaTab.innerText());
  await page.mouse.move(mid.x, mid.y);
  await page.keyboard.press("s");
  await page.mouse.click(mid.x, mid.y);
  await sleep(400);
  await page.keyboard.press("Escape"); // deselect
  await sleep(300);
  check("short drawn in the idea", (await drawingCount(page)) === 1, await drawingCount(page));
  await shot("idea-with-short");

  // 3. Back to the Chart tab: the short belongs to the idea, so the chart must be empty.
  await page.click('.idea-tab button[role="tab"]:has-text("Chart")');
  await sleep(1500);
  check("Chart tab shows 0 drawings after the switch", (await drawingCount(page)) === 0, await drawingCount(page));
  await shot("chart-tab-after-switch");

  // 4. Back to the idea, then to another pair from the search box.
  await ideaTab.click();
  await sleep(1500);
  check("idea still has its short", (await drawingCount(page)) === 1, await drawingCount(page));
  await shot("idea-again");
  await page.keyboard.press("/");
  await page.keyboard.type("ETHUSDT");
  await sleep(800);
  await page.keyboard.press("Enter");
  await sleep(3000);
  const search = await page.locator('input[aria-label^="Search pairs"]').getAttribute("aria-label");
  check("pair switched to ETH/USDT", search.includes("ETH/USDT"), search);
  check("ETH chart shows 0 drawings", (await drawingCount(page)) === 0, await drawingCount(page));
  await shot("eth-after-switch");
}
