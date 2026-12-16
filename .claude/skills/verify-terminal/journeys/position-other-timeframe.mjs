// A position placed on 1h stays where it was placed when the chart switches to 4h and 1W.
// Regression for 2026-12-16: the position's time falls between 4h bars, lightweight-charts
// put a between-bars index at x = 0, and the box vanished while its tags piled up on the left edge.
// Run: node .claude/skills/verify-terminal/scripts/verify.mjs drive .claude/skills/verify-terminal/journeys/position-other-timeframe.mjs

/** Near-white pixels in the price pane's left 8 px: the Short summary tag is white; nothing else there is. */
const leftEdgeTag = (page) =>
  page.evaluate(() => {
    const canvases = [...document.querySelectorAll(".chart canvas")];
    const area = (c) => c.width * c.height;
    const biggest = Math.max(...canvases.map(area));
    let n = 0;
    for (const c of canvases.filter((c) => area(c) === biggest)) {
      const { data, width } = c.getContext("2d").getImageData(0, 0, 8, c.height);
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] > 225 && data[i + 1] > 225 && data[i + 2] > 225) n++;
    }
    return n;
  });

export default async function ({ page, ready, shot, check, sleep }) {
  await ready();
  const box = await page.locator(".chart").first().boundingBox();
  const at = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.5 };
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press("4"); // 1h
  await sleep(2500);
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press("s");
  await page.mouse.click(at.x, at.y);
  await sleep(400);
  await page.keyboard.press("Escape");
  await shot("short-on-1h");
  check("1h: no tag on the left edge", (await leftEdgeTag(page)) === 0, "");

  for (const [key, name] of [["5", "4h"], ["7", "1W"]]) {
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.keyboard.press(key);
    await sleep(2500);
    await page.mouse.move(box.x + box.width - 80, box.y + 5);
    await sleep(300);
    const n = await leftEdgeTag(page);
    await shot(`short-on-${name}`);
    check(`${name}: the position is not pinned to the left edge`, n === 0, `${n} white pixels in the left 8 px`);
  }
}
