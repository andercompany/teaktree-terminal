// Settings dialog (top-bar gear): candle colour, grid, light mode, reset.
const look = async (storage) => JSON.parse((await storage())["teaktree.settings"] || "{}");

export default async function ({ page, ready, shot, check, sleep, storage }) {
  await ready();
  await page.click('button[aria-label="Settings"]');
  await page.waitForSelector(".chart-settings");
  await shot("settings-open");
  await page.click('button[aria-label="Rising candles: #26a69a"]');
  await page.click('.chart-settings .settings-row:has-text("Grid lines") button:has-text("Hide")');
  await page.click('.chart-settings button:has-text("Light")');
  await sleep(300);
  await shot("settings-changed");
  await page.click('.chart-settings button:has-text("Done")');
  await sleep(300);
  let s = await look(storage);
  const theme = JSON.parse((await storage())["teaktree.theme"] || "null");
  check("rising colour, hidden grid and light mode are saved", s.look?.up === "#26a69a" && s.look?.grid === false && theme === "light", JSON.stringify({ look: s.look, theme }));
  await page.reload();
  await page.waitForSelector(".chart canvas");
  await sleep(2000);
  await shot("after-reload");
  s = await look(storage);
  check("settings survive a reload", s.look?.up === "#26a69a" && s.look?.grid === false, JSON.stringify(s.look));
  await page.click('button[aria-label="Settings"]');
  await page.click('.chart-settings button:has-text("Reset colours")');
  await page.keyboard.press("Escape");
  await sleep(300);
  check("Esc closes Settings", (await page.locator(".chart-settings").count()) === 0);
  s = await look(storage);
  check("Reset colours puts the theme colours back", s.look?.up == null && s.look?.down == null, JSON.stringify(s.look));
}
