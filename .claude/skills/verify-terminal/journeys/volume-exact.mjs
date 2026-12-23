// Exact volume profile from real trades: on 1m the profile becomes exact; on
// 1h (days of trades on screen) it stays the estimate and says why; scrolling
// back to a range already loaded is exact again without waiting.
// Run: node .claude/skills/verify-terminal/scripts/verify.mjs drive .claude/skills/verify-terminal/journeys/volume-exact.mjs

const status = (page) => page.locator(".chart").first().getAttribute("data-volume-profile");

async function waitFor(page, sleep, test, ms) {
  const start = Date.now();
  let s = await status(page);
  while (!test(s ?? "") && Date.now() - start < ms) {
    await sleep(250);
    s = await status(page);
  }
  return { s: s ?? "", ms: Date.now() - start };
}

export default async function ({ page, ready, shot, check, sleep }) {
  await ready();
  const box = await page.locator(".chart").first().boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);

  await page.keyboard.press("1"); // 1m
  await sleep(1500);
  await page.keyboard.press("b");
  const first = await waitFor(page, sleep, (s) => s.startsWith("Exact"), 60_000);
  check("1m: the volume profile becomes exact", first.s.startsWith("Exact"), `${first.s} after ${first.ms} ms`);
  await shot("1m-exact");

  // A live chart keeps counting new trades.
  const count = (s) => Number(s.replace(/[^0-9]/g, ""));
  const before = count(first.s);
  const later = await waitFor(page, sleep, (s) => s.startsWith("Exact") && count(s) > before, 15_000);
  check("1m: new trades are added while it is live", count(later.s) > before, `${before} → ${count(later.s)}`);

  await page.keyboard.press("4"); // 1h: about a week on screen
  const hour = await waitFor(page, sleep, (s) => s.startsWith("Estimate ·") && /trades, exact up to/.test(s), 20_000);
  check("1h: too many trades, stays the estimate and says so", /trades, exact up to 300k/.test(hour.s), hour.s);
  await shot("1h-estimate");

  await page.keyboard.press("1"); // back to 1m: the pages are kept
  const back = await waitFor(page, sleep, (s) => s.startsWith("Exact"), 10_000);
  check("back on 1m: exact again", back.s.startsWith("Exact"), `${back.s} after ${back.ms} ms`);

  await page.keyboard.press("b");
  await sleep(300);
  check("B off: no status left on the chart", (await status(page)) === null);
}
