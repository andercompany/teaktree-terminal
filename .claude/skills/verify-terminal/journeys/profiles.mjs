// Volume profile (B) and market profile (M): keys, menu, saved switches, reload,
// timeframes, pair switch, light mode, and keys that must not fire.
// Run: node .claude/skills/verify-terminal/scripts/verify.mjs drive .claude/skills/verify-terminal/journeys/profiles.mjs

const settings = async (storage) => JSON.parse((await storage())["teaktree.settings"] || "{}");

/**
 * Painted pixels on the price pane, read from the chart's canvases (paint is not in the DOM).
 * With the default line colour nothing else on the pane is blue:
 * - volume: blue in the right quarter (the volume bars);
 * - market: blue in the left 70% (each day's initial-balance bar).
 */
const paint = (page) =>
  page.evaluate(() => {
    const canvases = [...document.querySelectorAll(".chart canvas")];
    const area = (c) => c.width * c.height;
    const biggest = Math.max(...canvases.map(area));
    const out = { volume: 0, market: 0 };
    for (const c of canvases.filter((c) => area(c) === biggest)) {
      const { data, width } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        if (a === 0 || !(b > g + 20 && b > r + 40)) continue;
        const x = (i / 4) % width;
        if (x > width * 0.75) out.volume++;
        else if (x < width * 0.7) out.market++;
      }
    }
    return out;
  });

// Measured: off, both counts are 0 (the start, and market on 4h); on, market is 100-200 and volume 18,000-34,000.
const ON = { volume: 1500, market: 20 };

export default async function ({ page, ready, shot, check, sleep, storage }) {
  await ready();
  const box = await page.locator(".chart").first().boundingBox();
  const hover = () => page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await hover();
  let p = await paint(page);
  check("nothing profile-coloured before B or M", p.volume < 200 && p.market < 20, JSON.stringify(p));
  await shot("before");

  // M on its own: the market profile, 1h.
  await page.keyboard.press("m");
  await sleep(1500);
  p = await paint(page);
  check("M saves the market profile on", (await settings(storage)).marketProfile === true);
  check("M draws the market profile on 1h", p.market > ON.market && p.volume < ON.volume, JSON.stringify(p));
  await shot("market-1h");

  // B: the volume profile.
  await page.keyboard.press("b");
  await sleep(800);
  p = await paint(page);
  check("B saves the volume profile on", (await settings(storage)).volumeProfile === true);
  check("B draws the volume profile", p.volume > ON.volume, JSON.stringify(p));
  await shot("both-1h");

  // Reload: both come back.
  await page.reload();
  await page.waitForSelector(".chart canvas");
  await sleep(3500);
  p = await paint(page);
  const s = await settings(storage);
  check("both survive a reload", s.volumeProfile === true && s.marketProfile === true && p.volume > ON.volume && p.market > ON.market, JSON.stringify(p));
  await shot("after-reload");

  // 4h: no market profile; the status bar says why, inside the bar.
  await hover();
  await page.keyboard.press("5");
  await sleep(3000);
  const note = page.locator(".statusbar .profile-note");
  const inBar = await page.evaluate(() => {
    const bar = document.querySelector(".statusbar")?.getBoundingClientRect();
    const n = document.querySelector(".statusbar .profile-note")?.getBoundingClientRect();
    return !!bar && !!n && n.right <= bar.right && n.bottom <= bar.bottom;
  });
  check("on 4h the status bar says the market profile needs 1h or lower", (await note.count()) === 1 && inBar && (await note.innerText()).includes("1h or lower"));
  p = await paint(page);
  check("on 4h the volume profile stays", p.volume > ON.volume, JSON.stringify(p));
  await shot("4h-note");

  // 15m: letters, and the note is gone.
  await page.keyboard.press("3");
  await sleep(3500);
  p = await paint(page);
  check("on 15m the note is gone and both draw", (await note.count()) === 0 && p.volume > ON.volume && p.market > ON.market, JSON.stringify(p));
  await shot("15m-both");

  // 1m: today's letters start at the left edge.
  await page.keyboard.press("1");
  await sleep(3500);
  await shot("1m-both");

  // Another pair from the search box.
  await page.keyboard.press("/");
  await page.keyboard.type("ETHUSDT");
  await sleep(800);
  await page.keyboard.press("Enter");
  await sleep(1000);
  await hover();
  await page.keyboard.press("4"); // 1h
  await sleep(3500);
  const search = await page.locator('input[aria-label^="Search pairs"]').getAttribute("aria-label");
  p = await paint(page);
  check("ETH/USDT 1h draws both", search.includes("ETH/USDT") && p.volume > ON.volume && p.market > ON.market, `${search} ${JSON.stringify(p)}`);
  await shot("eth-1h");

  // Light mode.
  await page.click('button[aria-label="Menu"]');
  await page.click('.menu button:has-text("Light mode")');
  await sleep(800);
  p = await paint(page);
  check("light mode draws both", p.volume > ON.volume && p.market > ON.market, JSON.stringify(p));
  await shot("light");

  // Keys that must not fire: typing in the search box.
  const before = await settings(storage);
  const same = async () => {
    const now = await settings(storage);
    const ok = now.volumeProfile === before.volumeProfile && now.marketProfile === before.marketProfile;
    return [ok, `before ${before.volumeProfile}/${before.marketProfile}, now ${now.volumeProfile}/${now.marketProfile}`];
  };
  await page.keyboard.press("/");
  await page.keyboard.type("bm");
  await sleep(300);
  check("typing b and m in the search box changes nothing", ...(await same()));
  await page.keyboard.press("Escape");
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);

  // ... in the drawing properties window. A key it doesn't use closes it (like E or C), so one key per opening.
  await hover();
  await page.keyboard.press("h");
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
  await sleep(300);
  for (const key of ["b", "m"]) {
    await page.keyboard.press("p");
    await page.waitForSelector(".props");
    await page.keyboard.press(key);
    await sleep(300);
    check(`${key.toUpperCase()} in the properties window changes nothing`, ...(await same()));
  }
  await page.keyboard.press("Escape");

  // ... in an indicator's line colours window.
  await page.keyboard.press("e");
  await page.waitForSelector(".scripts-panel");
  await page.click('.scripts-header button:has-text("New")');
  await page.click('.scripts-new-menu button:has-text("Moving average (EMA)")');
  await page.waitForSelector(".scripts-inputs input[type=number]", { timeout: 10000 });
  await page.click(".scripts-run");
  await sleep(1500);
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.keyboard.press("e");
  await sleep(300);
  await page.locator(".legend-row").first().hover();
  await page.locator('.legend-row button[title="Settings"]').first().click();
  await page.waitForSelector(".ind-style");
  await page.keyboard.press("b");
  await page.keyboard.press("m");
  await sleep(300);
  check("B and M in the line colours window change nothing", ...(await same()));
  await shot("line-window");
  await page.keyboard.press("Escape");

  // The menu switches them too, and shows which are on.
  await page.click('button[aria-label="Menu"]');
  const item = page.locator('.menu [role="menuitemcheckbox"]:has-text("Volume profile")');
  check("the menu shows the volume profile as on", (await item.getAttribute("aria-checked")) === "true");
  await item.click();
  await sleep(800);
  p = await paint(page);
  check("the menu switches the volume profile off", (await settings(storage)).volumeProfile === false && p.volume < ON.volume, JSON.stringify(p));
  await shot("menu-volume-off");
}
