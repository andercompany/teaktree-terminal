// Order flow: Add CVD from the menu (values stay put after scroll-back), and
// the trade tape (Shift+T): fills, big-trade value, Big only, follows the pair,
// survives a reload, light mode.

const settings = async (storage) => JSON.parse((await storage())["teaktree.settings"] || "{}");
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
/** "12.8K" → 12800. */
const unCompact = (s) => parseFloat(s) * ({ K: 1e3, M: 1e6, B: 1e9 }[s.trim().slice(-1)] ?? 1);

export default async function ({ page, ready, shot, check, sleep, storage }) {
  let olderPages = 0;
  page.on("request", (r) => r.url().includes("/klines?") && r.url().includes("endTime") && olderPages++);
  await ready();
  const box = await page.locator(".chart").boundingBox();
  const y = box.y + 150;
  const xs = [0.3, 0.5, 0.7].map((f) => box.x + box.width * 0.8 * f);

  // ---- CVD: one menu action.
  await page.click('button[aria-label="Menu"]');
  await page.click('button[role="menuitem"]:has-text("Add CVD")');
  await page.waitForSelector('.legend-row:has-text("CVD")', { timeout: 10000 });
  await sleep(1500);
  await shot("cvd-added");
  const s1 = await settings(storage);
  check("Add CVD puts the CVD script on the chart and saves it", s1.chartIndicators?.some((u) => u.scriptId === "cvd") && !!(await storage())["teaktree.script.cvd"], JSON.stringify(s1.chartIndicators));
  await page.click('button[aria-label="Menu"]');
  await page.click('button[role="menuitem"]:has-text("Add CVD")');
  await sleep(500);
  check("Add CVD twice keeps one CVD", (await page.locator('.legend-row:has-text("CVD")').count()) === 1);

  // A double-click on the time axis puts the newest candle at a fixed place with
  // fixed spacing, so the same x is the same candle before and after scroll-back.
  const resetView = async () => {
    await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height - 12);
    await sleep(600);
  };
  const read = async () => {
    await resetView();
    const out = [];
    for (const x of xs) {
      await page.mouse.move(x, y);
      await sleep(150);
      out.push(await page.locator('.legend-values span[title="CVD"]').first().innerText());
    }
    return out;
  };
  const before = await read();
  check("CVD has values under the mouse", before.every((v) => v !== "—" && Number.isFinite(parseFloat(v))), before.join(" "));

  // Scroll back (drag right) until an older page of candles loads.
  let dragged = 0;
  for (let i = 0; i < 25 && olderPages === 0; i++) {
    await page.mouse.move(box.x + 100, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 100 + 700, y, { steps: 10 });
    await page.mouse.up();
    dragged += 700;
    await sleep(700);
  }
  await sleep(1500);
  await shot("cvd-scrolled-back");
  check("scrolling back loaded older candles", olderPages > 0, `older pages: ${olderPages}, dragged ${dragged}px`);
  const after = await read();
  await shot("cvd-back-in-place");
  check("CVD values under the mouse are the same after older candles loaded", after.join(" ") === before.join(" "), `before ${before.join(" ")} | after ${after.join(" ")}`);

  // ---- Tape: Shift+T.
  await page.mouse.move(box.x + box.width / 2, y);
  check("the bottom bar shows Shift+T Tape", (await page.locator(".statusbar").innerText()).includes("Shift+T"));
  await page.keyboard.press("Shift+T");
  await page.waitForSelector(".tape-row", { timeout: 15000 });
  await sleep(3000);
  await shot("tape-open");
  const rows = await page.locator(".tape-row").count();
  check("the tape fills on BTC/USDT", rows > 100 && (await page.locator(".tape-pair").innerText()) === "BTC/USDT", `${rows} rows`);
  check("Shift+T did not pick the trendline", (await page.locator('button[aria-label^="Trendline"][aria-pressed="true"]').count()) === 0);
  const times = await page.locator(".tape-row span:first-child").allTextContents();
  check("newest trade on top", times.every((t, i) => /^\d\d:\d\d:\d\d$/.test(t) && (i === 0 || t <= times[i - 1])), `${times[0]} … ${times.at(-1)}`);
  const buyColour = await page.locator(".tape-row.buy").first().evaluate((el) => getComputedStyle(el).color);
  const sellColour = await page.locator(".tape-row.sell").first().evaluate((el) => getComputedStyle(el).color);
  check("buys and sells in the chart's rising and falling colours (dark)", buyColour === rgb("#2ec76a") && sellColour === rgb("#f87171"), `${buyColour} / ${sellColour}`);

  await page.fill('input[aria-label="Big trade value in USDT"]', "1000");
  await sleep(2500);
  const big = await page.locator(".tape-row.big").count();
  check("rows worth 1000 USDT or more are highlighted", big > 0, `${big} big rows of ${await page.locator(".tape-row").count()}`);
  await page.click('.tape-bar button:has-text("Big only")');
  await sleep(1500);
  await shot("tape-big-only");
  const values = (await page.locator(".tape-row span:nth-child(4)").allTextContents()).map(unCompact);
  const allBig = (await page.locator(".tape-row:not(.big)").count()) === 0;
  check("Big only shows only trades of 1000 USDT or more", values.length > 0 && allBig && values.every((v) => v >= 1000), `${values.length} rows, smallest ${Math.min(...values)}`);
  const s2 = await settings(storage);
  check("big-trade value and Big only are saved", s2.tape?.big?.USDT === 1000 && s2.tape?.bigOnly === true, JSON.stringify(s2.tape));

  // ---- Follows the pair.
  const btcPrice = parseFloat(await page.locator(".tape-row span:nth-child(2)").first().innerText());
  await page.click('input[aria-label^="Search pairs"]');
  await page.keyboard.type("ETHUSDT");
  await sleep(400);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".tape-pair")?.textContent === "ETH/USDT", null, { timeout: 10000 });
  await page.waitForSelector(".tape-row", { timeout: 15000 });
  await sleep(2500);
  await shot("tape-eth");
  const ethPrices = (await page.locator(".tape-row span:nth-child(2)").allTextContents()).map(parseFloat);
  const spread = Math.max(...ethPrices) / Math.min(...ethPrices);
  check("the tape switches with the pair: only ETH/USDT prices", ethPrices.length > 0 && spread < 1.02 && Math.abs(ethPrices[0] / btcPrice - 1) > 0.2, `BTC ${btcPrice}, ETH ${ethPrices[0]} (${ethPrices.length} rows, max/min ${spread.toFixed(4)})`);

  // ---- Reload: layout and settings come back.
  await page.reload();
  await page.waitForSelector(".chart canvas");
  await page.waitForSelector(".tape-row", { timeout: 15000 });
  await sleep(2500);
  await shot("after-reload");
  const s3 = await settings(storage);
  check("the tape panel and its settings survive a reload", JSON.stringify(s3.layout ?? {}).includes('"component":"tape"') && (await page.locator('.tape-bar button[aria-pressed="true"]:has-text("Big only")').count()) === 1, JSON.stringify(s3.tape));
  check("CVD is still on the chart after a reload", (await page.locator('.legend-row:has-text("CVD")').count()) === 1);

  // ---- Light mode.
  await page.click('button[aria-label="Menu"]');
  await page.click('button[role="menuitem"]:has-text("Light mode")');
  await sleep(1500);
  await page.click('.tape-bar button:has-text("Big only")');
  await sleep(1500);
  await shot("light-mode");
  const lightBuy = await page.locator(".tape-row.buy").first().evaluate((el) => getComputedStyle(el).color);
  check("tape colours follow light mode", lightBuy === rgb("#17734a"), lightBuy);

  // ---- Shift+T closes it again.
  await page.mouse.move(box.x + box.width / 2, y);
  await page.keyboard.press("Shift+T");
  await sleep(500);
  check("Shift+T closes the tape", (await page.locator(".tape").count()) === 0);
}
