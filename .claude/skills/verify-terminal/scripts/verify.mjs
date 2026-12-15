#!/usr/bin/env node
// Verification harness for teaktree terminal. Run from apps/terminal:
//   node .claude/skills/verify-terminal/scripts/verify.mjs <launch|doctor|drive <journey.mjs>|stop>
// State (pid, log, browser driver) lives in %TEMP%/teaktree-verify; evidence in its artifacts/ folder.
import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const PORT = Number(process.env.VERIFY_PORT || 5180);
const URL = `http://localhost:${PORT}/`;
const HOME = join(tmpdir(), "teaktree-verify");
const STATE = join(HOME, `instance-${PORT}.json`);
const LOG = join(HOME, `vite-${PORT}.log`);
const ARTIFACTS = join(HOME, "artifacts");
const CHROME = process.env.VERIFY_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
mkdirSync(HOME, { recursive: true });

const readState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null);
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const portOwner = () => {
  try {
    const out = execSync(`netstat -ano`, { encoding: "utf8" });
    const line = out.split("\n").find((l) => l.includes(`:${PORT} `) && /LISTENING/.test(l));
    return line ? Number(line.trim().split(/\s+/).pop()) : null;
  } catch { return null; }
};

async function doctor({ quiet = false } = {}) {
  const st = readState();
  const problems = [];
  if (!st) problems.push(`no instance started by this harness on port ${PORT} (run launch)`);
  else if (!alive(st.pid)) problems.push(`recorded vite pid ${st.pid} is not running`);
  const owner = portOwner();
  if (owner === null) problems.push(`nothing is listening on port ${PORT}`);
  let html = "";
  try { html = await (await fetch(URL)).text(); } catch (e) { problems.push(`GET ${URL} failed: ${e.message}`); }
  if (html && !html.includes("<title>teaktree")) problems.push(`port ${PORT} answers but is not teaktree terminal`);
  if (st && st.cwd !== process.cwd()) problems.push(`instance was launched from ${st.cwd}, not this checkout`);
  if (!existsSync(CHROME)) problems.push(`Chrome not found at ${CHROME} (set VERIFY_CHROME)`);
  if (!quiet) {
    console.log(problems.length ? `DOCTOR FAIL\n- ${problems.join("\n- ")}` : `DOCTOR OK ${URL} pid ${st.pid} (port owner ${owner}) from ${st.cwd}`);
  }
  return problems.length === 0;
}

async function launch() {
  const st = readState();
  if (st && alive(st.pid)) {
    console.log(`already running: pid ${st.pid} on ${URL}`);
    return doctor();
  }
  if (portOwner() !== null) {
    console.error(`port ${PORT} is taken by a process this harness did not start; set VERIFY_PORT to another port`);
    process.exit(1);
  }
  if (!existsSync("node_modules")) execSync("npm install", { stdio: "inherit" });
  const out = openSync(LOG, "w");
  const vite = resolve("node_modules/vite/bin/vite.js");
  const child = spawn(process.execPath, [vite, "--port", String(PORT), "--strictPort", "--bypass-lock"], {
    detached: true, stdio: ["ignore", out, out], windowsHide: true,
  });
  child.unref();
  writeFileSync(STATE, JSON.stringify({ pid: child.pid, port: PORT, cwd: process.cwd(), started: new Date().toISOString() }));
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (!alive(child.pid)) break; // vite exited: print its log
    if (await doctor({ quiet: true })) {
      console.log(`READY ${URL} pid ${child.pid} (log ${LOG})`);
      return true;
    }
  }
  console.error(`vite did not become ready in 30 s; log:\n${readFileSync(LOG, "utf8")}`);
  await stop();
  process.exit(1);
}

async function stop() {
  const st = readState();
  if (!st) return console.log(`nothing to stop on port ${PORT}`);
  if (alive(st.pid)) {
    try { execSync(`taskkill /PID ${st.pid} /T /F`, { stdio: "ignore" }); } catch {}
  }
  rmSync(STATE, { force: true });
  const owner = portOwner();
  console.log(owner === null ? `STOPPED pid ${st.pid}; port ${PORT} free` : `WARNING port ${PORT} still owned by pid ${owner}`);
}

/** Loads playwright-core from a cache outside the repo, installing it once. */
function playwright() {
  const dir = join(HOME, "driver");
  if (!existsSync(join(dir, "node_modules", "playwright-core"))) {
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, "package.json"))) writeFileSync(join(dir, "package.json"), "{}");
    execSync("npm install --no-save --no-audit --no-fund playwright-core@1", { cwd: dir, stdio: "inherit" });
  }
  return createRequire(join(dir, "package.json"))("playwright-core");
}

async function drive(journeyPath) {
  if (!journeyPath) throw new Error("usage: drive <journey.mjs>");
  if (!(await doctor())) process.exit(2);
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${basename(journeyPath, ".mjs")}`;
  const dir = join(ARTIFACTS, runId);
  mkdirSync(dir, { recursive: true });
  const { chromium } = playwright();
  const browser = await chromium.launch({ executablePath: CHROME, headless: process.env.VERIFY_HEADED ? false : true });
  // A fresh context = empty localStorage = an empty data dir for the browser engine.
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const results = [];
  let n = 0;
  const api = {
    page, url: URL, dir,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    shot: async (name) => { const p = join(dir, `${String(++n).padStart(2, "0")}-${name}.png`); await page.screenshot({ path: p }); return p; },
    check: (name, ok, detail = "") => results.push({ name, ok: !!ok, detail: String(detail) }),
    storage: () => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]))),
    ready: async () => { await page.goto(URL); await page.waitForSelector(".chart canvas", { timeout: 20000 }); await page.waitForTimeout(2500); },
  };
  let crashed = null;
  try {
    const mod = await import(pathToFileURL(resolve(journeyPath)).href);
    await mod.default(api);
  } catch (e) {
    crashed = e;
    await api.shot("crash").catch(() => {});
  }
  writeFileSync(join(dir, "storage.json"), JSON.stringify(await api.storage().catch(() => ({})), null, 2));
  await browser.close();
  // Chrome logs a closed Binance stream on a pair or tab switch; that is the old feed going away, not an app error.
  const noise = (e) => /WebSocket connection to .wss:\/\/[^ ]*binance[^ ]*. failed/.test(e);
  const real = errors.filter((e) => !noise(e));
  results.push({ name: "no console errors", ok: real.length === 0, detail: [...real, ...(errors.length > real.length ? [`(${errors.length - real.length} closed-stream warnings ignored)`] : [])].join(" | ") });
  if (crashed) results.push({ name: "journey ran to the end", ok: false, detail: crashed.stack || String(crashed) });
  const report = results.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.name}${r.detail ? " — " + r.detail : ""}`).join("\n");
  writeFileSync(join(dir, "report.txt"), report + "\n");
  console.log(`${report}\nEVIDENCE ${dir}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

const [cmd, arg] = process.argv.slice(2);
const cmds = { launch, doctor: () => doctor().then((ok) => process.exit(ok ? 0 : 2)), stop, drive: () => drive(arg) };
if (!cmds[cmd]) {
  console.error("usage: node .claude/skills/verify-terminal/scripts/verify.mjs <launch|doctor|drive <journey.mjs>|stop>");
  process.exit(64);
}
await cmds[cmd]();
