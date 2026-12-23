// Drive the built desktop app (src-tauri/target/release/teaktree-terminal.exe)
// through WebView2's DevTools port, to prove the window starts, shows live
// candles, and keeps drawings and settings as files that survive a restart.
//
// Run from apps/terminal after `npm run desktop:build`:
//   node .claude/skills/verify-terminal/scripts/desktop.mjs
// Uses the app's real data folder (%APPDATA%\com.andercompany.teaktree-terminal).
// It refuses to run when that folder already has files, and deletes it at the end.

import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(path.join(os.tmpdir(), "teaktree-verify", "driver", "x.js"));
const { chromium } = require("playwright-core");

const EXE = path.resolve("src-tauri/target/release/teaktree-terminal.exe");
const DATA = path.join(process.env.APPDATA, "com.andercompany.teaktree-terminal");
const PORT = 9333;
const OUT = path.join(os.tmpdir(), "teaktree-verify", "desktop");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

if (!fs.existsSync(EXE)) throw new Error(`Build the app first: ${EXE} is missing.`);
for (const sub of ["drawings", "ideas", "scripts"]) {
  if (files(path.join(DATA, sub)).length) throw new Error(`${DATA} already has files; not touching them.`);
}

async function start(label) {
  const app = spawn(EXE, [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
    stdio: "ignore",
  });
  let browser;
  for (let i = 0; i < 60 && !browser; i++) {
    await sleep(500);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => undefined);
  }
  if (!browser) throw new Error("The app's window never opened a DevTools port.");
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages())[0];
    if (!page) await sleep(250);
  }
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.waitForSelector(".chart canvas", { timeout: 20000 });
  await sleep(3000);
  await page.screenshot({ path: path.join(OUT, `${label}.png`) });
  return { app, browser, page, errors };
}

async function stop({ app, browser }) {
  await browser.close().catch(() => {});
  try {
    execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: "ignore" });
  } catch {}
  await sleep(1000);
}

try {
  // First run: empty data folder.
  let run = await start("1-first-run");
  const { page } = run;
  check("window shows the teaktree screen", (await page.title()).includes("teaktree"));
  check("desktop build talks to the Rust side", await page.evaluate(() => "__TAURI_INTERNALS__" in window));
  const source = await page.locator(".topbar").innerText().catch(() => "");
  check("live candles from Binance", /binance/i.test(source), source.replace(/\s+/g, " ").slice(0, 80));

  const box = await page.locator(".chart").first().boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.keyboard.press("h");
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
  await sleep(300);
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await sleep(1500);
  const saved = await page.locator(".statusbar .saved").innerText().catch(() => "");
  check("one drawing on the chart", /^1 drawing/.test(saved), saved);
  check("no console errors on the first run", run.errors.length === 0, run.errors.join(" | "));
  await stop(run);

  const drawingFiles = files(path.join(DATA, "drawings"));
  check("drawings saved as one file per pair", drawingFiles.length === 1 && drawingFiles[0].endsWith(".json"), drawingFiles.join(", "));
  const file = drawingFiles[0] ? JSON.parse(fs.readFileSync(path.join(DATA, "drawings", drawingFiles[0]), "utf8")) : {};
  check("drawings file is the shared format", file.format === "teaktree-drawings" && file.drawings?.length === 1);
  const settings = fs.existsSync(path.join(DATA, "settings.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "settings.json"), "utf8")) : {};
  check("settings saved as a file, volume profile on", settings.volumeProfile === true, JSON.stringify({ volumeProfile: settings.volumeProfile }));
  check("no half-written files left behind", !files(path.join(DATA, "drawings")).some((f) => f.endsWith(".tmp")));

  // Second run: the same files come back.
  run = await start("2-after-restart");
  const again = await run.page.locator(".statusbar .saved").innerText().catch(() => "");
  check("drawing is back after a restart", /^1 drawing/.test(again), again);
  // Real trades reach the app too (the window's content rules allow Binance's market-data hosts only).
  const box2 = await run.page.locator(".chart").first().boundingBox();
  await run.page.mouse.move(box2.x + box2.width * 0.4, box2.y + box2.height * 0.5);
  await run.page.keyboard.press("1");
  let vp = "";
  for (let i = 0; i < 120 && !vp.startsWith("Exact"); i++) {
    await sleep(250);
    vp = (await run.page.locator(".chart").first().getAttribute("data-volume-profile")) ?? "";
  }
  check("exact volume profile from real trades in the app", vp.startsWith("Exact"), vp);
  await run.page.screenshot({ path: path.join(OUT, "3-exact-profile.png") });
  check("no console errors after the restart", run.errors.length === 0, run.errors.join(" | "));
  await stop(run);
} finally {
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log(`\nScreenshots: ${OUT}`);
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} FAILED` : `All ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
